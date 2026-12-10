import { generateOtp, createOtpDigest, verifyOtpDigest, getOtpLength } from './otp.js'
import { generateSecureToken, hashToken, isExpired, truncateExpiryToWholeSeconds } from './secureTokens.js'
import { buildAdminTwoFactorEmail } from './adminTwoFactorEmail.js'
import { withTransaction } from '../db/transaction.js'

const DEFAULT_CHALLENGE_TTL_MS = 10 * 60 * 1000
const DEFAULT_MAX_ATTEMPTS = 5
const DEFAULT_RESEND_COOLDOWN_MS = 60 * 1000
const ADMIN_ROLES = new Set(['admin', 'super_admin'])
const MAX_EMAIL_LENGTH = 254

function validDate(value) {
  return value instanceof Date && Number.isFinite(value.getTime())
}

function toDate(value) {
  if (value === null || value === undefined) return null
  const date = value instanceof Date ? value : new Date(value)
  return validDate(date) ? date : null
}

function normalizeEmail(value) {
  if (typeof value !== 'string' || value.length > MAX_EMAIL_LENGTH || /[\r\n\0]/.test(value)) return null
  const email = value.replace(/^ +| +$/g, '').toLowerCase()
  return /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(email) ? email : null
}

export class AdminTwoFactorDeliveryError extends Error {
  constructor() {
    super('Carepoint could not send the verification code. Please try again later.')
    this.name = 'AdminTwoFactorDeliveryError'
    this.status = 503
  }
}

/**
 * Issue, verify, and resend the mandatory administrator email OTP.
 *
 * The raw challenge is returned to the browser and only its SHA-256 digest is
 * stored. The OTP itself is generated with node:crypto, stored only as the
 * keyed HMAC digest prescribed by migration 0003, delivered only by email, and
 * never returned to the caller or written to a log.
 */
export function createAdminTwoFactorService({
  pool,
  repository,
  emailSender,
  auditService,
  otpKeyring,
  otpLength = getOtpLength(),
  challengeTtlMs = DEFAULT_CHALLENGE_TTL_MS,
  maxAttempts = DEFAULT_MAX_ATTEMPTS,
  resendCooldownMs = DEFAULT_RESEND_COOLDOWN_MS,
  now = () => new Date(),
} = {}) {
  if (!pool || typeof pool.connect !== 'function') {
    throw new TypeError('A PostgreSQL pool with connect() is required.')
  }
  if (!repository
    || typeof repository.consumeAdminTwoFactorChallenges !== 'function'
    || typeof repository.insertVerificationCode !== 'function'
    || typeof repository.findAdminTwoFactorChallenge !== 'function'
    || typeof repository.incrementVerificationCodeAttempts !== 'function'
    || typeof repository.consumeVerificationCode !== 'function') {
    throw new TypeError('An authentication repository with admin 2FA methods is required.')
  }
  if (!emailSender || typeof emailSender.sendEmail !== 'function') {
    throw new TypeError('An email sender with sendEmail() is required.')
  }
  if (!auditService || typeof auditService.record !== 'function') {
    throw new TypeError('An audit service with record() is required.')
  }
  if (!otpKeyring || typeof otpKeyring !== 'object') {
    throw new TypeError('An OTP keyring is required.')
  }
  if (!Number.isInteger(otpLength) || otpLength < 6 || otpLength > 10) {
    throw new RangeError('OTP length must be between 6 and 10 digits.')
  }
  if (!Number.isSafeInteger(challengeTtlMs) || challengeTtlMs < 1) {
    throw new RangeError('Admin 2FA challenge expiry must be a positive duration.')
  }
  if (!Number.isSafeInteger(maxAttempts) || maxAttempts < 1) {
    throw new RangeError('Admin 2FA maximum attempts must be a positive integer.')
  }
  if (!Number.isSafeInteger(resendCooldownMs) || resendCooldownMs < 0) {
    throw new RangeError('Admin 2FA resend cooldown must be a non-negative duration.')
  }
  if (typeof now !== 'function') throw new TypeError('A clock function is required.')

  async function recordFailure(userId, ip, { queryable, reason } = {}) {
    try {
      await auditService.record({
        eventType: 'admin_2fa_failed',
        userId: userId ?? null,
        success: false,
        ip: ip ?? null,
        metadata: reason ? { reason } : undefined,
      }, { queryable })
    } catch {
      // An audit failure must not hide the authentication result or leave a
      // consumed challenge behind a rolled-back transaction.
    }
  }

  function challengeEmail(user, code) {
    return buildAdminTwoFactorEmail({
      firstName: user.first_name,
      code,
      expiresInMinutes: Math.max(1, Math.ceil(challengeTtlMs / 60_000)),
    })
  }

  async function issueChallenge({ user, ip = null } = {}) {
    if (!user
      || typeof user.id !== 'string' && typeof user.id !== 'number' && typeof user.id !== 'bigint'
      || !ADMIN_ROLES.has(user.role)
      || user.status !== 'active') {
      throw new TypeError('An active administrator account is required to issue a 2FA challenge.')
    }
    const email = normalizeEmail(user.email)
    if (!email) throw new TypeError('An administrator email address is required to issue a 2FA challenge.')

    const timestamp = now()
    if (!validDate(timestamp)) throw new TypeError('The admin 2FA clock returned an invalid time.')

    const challenge = generateSecureToken()
    const challengeHash = hashToken(challenge)
    const expiresAt = truncateExpiryToWholeSeconds(new Date(timestamp.getTime() + challengeTtlMs))
    const code = generateOtp({ digits: otpLength })
    const codeHmac = createOtpDigest({
      keyVersion: otpKeyring.currentVersion,
      userId: user.id,
      purpose: 'admin_login_2fa',
      channel: 'email',
      destination: email,
      expiresAt,
      otp: code,
    }, otpKeyring, { otpLength })

    const inserted = await withTransaction(pool, async (client) => {
      // A new sign-in attempt invalidates every older outstanding challenge for
      // this account, so only the newest email code can ever be used.
      await repository.consumeAdminTwoFactorChallenges(user.id, timestamp, { queryable: client })
      return repository.insertVerificationCode({
        userId: user.id,
        purpose: 'admin_login_2fa',
        channel: 'email',
        destination: email,
        codeHmac,
        hmacKeyVersion: otpKeyring.currentVersion,
        challengeHash,
        expiresAt,
      }, { queryable: client })
    })

    try {
      await emailSender.sendEmail({
        to: email,
        ...challengeEmail({ first_name: user.first_name }, code),
      })
    } catch {
      // The code was never delivered. Consume the unused row so it cannot be
      // retried from a leaked challenge, then report a generic delivery failure.
      try {
        const cleanupAt = now()
        if (validDate(cleanupAt)) {
          await repository.consumeVerificationCode(inserted.id, cleanupAt)
        }
      } catch {
        // The row still expires on its own; never expose delivery internals.
      }
      throw new AdminTwoFactorDeliveryError()
    }

    return Object.freeze({
      challenge,
      expiresAt,
      codeLength: otpLength,
    })
  }

  async function verifyChallenge({ challenge, code, ip = null, onVerified } = {}) {
    if (onVerified !== undefined && typeof onVerified !== 'function') {
      throw new TypeError('Admin OTP success callback must be a function.')
    }
    let challengeHash
    try {
      challengeHash = hashToken(challenge)
    } catch {
      return Object.freeze({ status: 'invalid' })
    }
    if (typeof code !== 'string' || !new RegExp(`^\\d{${otpLength}}$`).test(code)) {
      return Object.freeze({ status: 'invalid' })
    }

    const timestamp = now()
    if (!validDate(timestamp)) throw new TypeError('The admin 2FA clock returned an invalid time.')

    return withTransaction(pool, async (client) => {
      const record = await repository.findAdminTwoFactorChallenge(challengeHash, {
        queryable: client,
        forUpdate: true,
      })

      if (!record) {
        await recordFailure(null, ip, { queryable: client })
        return Object.freeze({ status: 'invalid' })
      }

      const userId = record.user_id
      const basicFailure = record.purpose !== 'admin_login_2fa'
        || record.channel !== 'email'
        || record.consumed_at !== null && record.consumed_at !== undefined
        || !ADMIN_ROLES.has(record.role)
        || record.status !== 'active'
      if (basicFailure) {
        if ((record.consumed_at === null || record.consumed_at === undefined)
          && record.purpose === 'admin_login_2fa'
          && record.channel === 'email') {
          await repository.consumeVerificationCode(record.id, timestamp, { queryable: client })
        }
        await recordFailure(userId, ip, { queryable: client })
        return Object.freeze({ status: 'invalid' })
      }

      const attempts = Number.isInteger(record.attempts) && record.attempts >= 0
        ? record.attempts
        : maxAttempts
      if (attempts >= maxAttempts) {
        await repository.consumeVerificationCode(record.id, timestamp, { queryable: client })
        await recordFailure(userId, ip, { queryable: client })
        return Object.freeze({ status: 'attempt_limit' })
      }

      const expiresAt = toDate(record.expires_at)
      if (!expiresAt || isExpired(expiresAt, timestamp)) {
        await repository.consumeVerificationCode(record.id, timestamp, { queryable: client })
        await recordFailure(userId, ip, { queryable: client, reason: 'expired' })
        return Object.freeze({ status: 'expired' })
      }

      let matches = false
      try {
        matches = verifyOtpDigest({
          keyVersion: record.hmac_key_version,
          userId,
          purpose: 'admin_login_2fa',
          channel: 'email',
          destination: record.destination,
          expiresAt: truncateExpiryToWholeSeconds(expiresAt),
          otp: code,
        }, record.code_hmac, otpKeyring, { otpLength })
      } catch {
        matches = false
      }

      if (!matches) {
        const incremented = await repository.incrementVerificationCodeAttempts(record.id, { queryable: client })
        const nextAttempts = Number.isInteger(incremented?.attempts) ? incremented.attempts : attempts + 1
        if (nextAttempts >= maxAttempts) {
          await repository.consumeVerificationCode(record.id, timestamp, { queryable: client })
          await recordFailure(userId, ip, { queryable: client })
          return Object.freeze({ status: 'attempt_limit' })
        }
        await recordFailure(userId, ip, { queryable: client })
        return Object.freeze({
          status: 'invalid',
          attemptsRemaining: Math.max(0, maxAttempts - nextAttempts),
        })
      }

      const consumed = await repository.consumeVerificationCode(record.id, timestamp, { queryable: client })
      if (!consumed) {
        await recordFailure(userId, ip, { queryable: client })
        return Object.freeze({ status: 'invalid' })
      }

      await auditService.record({
        eventType: 'admin_2fa_succeeded',
        userId,
        success: true,
        ip: ip ?? null,
        metadata: { role: record.role, authMethod: 'email_otp', channel: 'email' },
      }, { queryable: client })

      const verifiedUser = {
        id: String(userId),
        email: record.email,
        first_name: record.first_name,
        last_name: record.last_name,
        role: record.role,
        status: record.status,
        email_verified_at: record.email_verified_at ?? null,
      }
      if (onVerified) {
        await onVerified(verifiedUser, timestamp, { queryable: client })
      }

      return Object.freeze({
        status: 'verified',
        twoFactorAt: timestamp,
        user: Object.freeze(verifiedUser),
      })
    })
  }

  async function resendChallenge({ challenge, ip = null } = {}) {
    let challengeHash
    try {
      challengeHash = hashToken(challenge)
    } catch {
      return Object.freeze({ status: 'invalid' })
    }

    const timestamp = now()
    if (!validDate(timestamp)) throw new TypeError('The admin 2FA clock returned an invalid time.')

    const record = await repository.findAdminTwoFactorChallenge(challengeHash)
    const expiresAt = toDate(record?.expires_at)
    const createdAt = toDate(record?.created_at)
    const attempts = Number.isInteger(record?.attempts) && record.attempts >= 0
      ? record.attempts
      : maxAttempts
    if (!record
      || record.purpose !== 'admin_login_2fa'
      || record.channel !== 'email'
      || record.consumed_at !== null && record.consumed_at !== undefined
      || !ADMIN_ROLES.has(record.role)
      || record.status !== 'active'
      || !expiresAt
      || isExpired(expiresAt, timestamp)
      || attempts >= maxAttempts) {
      return Object.freeze({ status: 'invalid' })
    }
    if (createdAt) {
      const retryAfterMs = resendCooldownMs - (timestamp.getTime() - createdAt.getTime())
      if (retryAfterMs > 0) {
        return Object.freeze({
          status: 'cooldown',
          retryAfterSeconds: Math.max(1, Math.ceil(retryAfterMs / 1000)),
        })
      }
    }

    const issued = await issueChallenge({
      user: {
        id: record.user_id,
        email: record.email,
        first_name: record.first_name,
        role: record.role,
        status: record.status,
      },
      ip,
    })

    return Object.freeze({
      status: 'sent',
      challenge: issued.challenge,
      expiresAt: issued.expiresAt,
      codeLength: issued.codeLength,
    })
  }

  return Object.freeze({
    issueChallenge,
    verifyChallenge,
    resendChallenge,
  })
}

export default createAdminTwoFactorService
