import { hashPassword, validatePassword, PasswordPolicyError } from './password.js'
import { generateSecureToken, hashToken, verifyToken, isExpired } from './secureTokens.js'
import { withTransaction } from '../db/transaction.js'
import { buildPasswordResetEmail } from './passwordResetEmail.js'

const DEFAULT_RESET_TTL_MS = 30 * 60 * 1000
const MAX_EMAIL_LENGTH = 254
const GENERIC_RESPONSE = Object.freeze({
  message: 'If an eligible Carepoint account exists for that address, password-reset instructions will be sent.',
})

// Roles that may use the password-reset flow. Supports Patient, Doctor,
// Admin, and Super Admin accounts. Resetting a password revokes active
// sessions; subsequent logins require the normal role authentication flow,
// including mandatory 2FA OTP for administrators.
const ALLOWED_ROLES = new Set(['patient', 'doctor', 'admin', 'super_admin'])

export class PasswordResetInputError extends Error {
  constructor(message) {
    super(message)
    this.name = 'PasswordResetInputError'
    this.status = 400
  }
}

function normalizeEmail(value) {
  if (typeof value !== 'string' || value.length > MAX_EMAIL_LENGTH || /[\r\n\0]/.test(value)) {
    throw new PasswordResetInputError('Enter a valid email address.')
  }
  const email = value.replace(/^ +| +$/g, '').toLowerCase()
  if (!/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(email)) {
    throw new PasswordResetInputError('Enter a valid email address.')
  }
  return email
}

function safeDate(value) {
  const date = value instanceof Date ? value : new Date(value)
  return Number.isFinite(date.getTime()) ? date : null
}

function buildResetUrl(frontendOrigin, token) {
  const url = new URL('/reset-password', frontendOrigin)
  // Fragments are not sent in HTTP requests or Referer headers.
  url.hash = `token=${encodeURIComponent(token)}`
  return url.toString()
}

export function createPasswordResetService({
  pool,
  repository,
  emailSender,
  auditService,
  frontendOrigin,
  resetTtlMs = DEFAULT_RESET_TTL_MS,
  passwordHasher = hashPassword,
  now = () => new Date(),
} = {}) {
  if (!pool || typeof pool.connect !== 'function') throw new TypeError('An injected PostgreSQL pool is required.')
  const methods = [
    'findUserByEmail', 'consumeActivePasswordResets', 'insertPasswordReset',
    'findPasswordResetByTokenHash', 'consumePasswordReset', 'updatePasswordHash', 'revokeUserSessions',
  ]
  if (!repository || methods.some(method => typeof repository[method] !== 'function')) {
    throw new TypeError('A password-reset authentication repository is required.')
  }
  if (!emailSender || typeof emailSender.sendEmail !== 'function') throw new TypeError('An email sender is required.')
  if (!auditService || typeof auditService.record !== 'function') throw new TypeError('An audit service is required.')
  let parsedOrigin
  try { parsedOrigin = new URL(frontendOrigin) } catch { throw new TypeError('A trusted Carepoint frontend origin is required.') }
  if (!['http:', 'https:'].includes(parsedOrigin.protocol) || parsedOrigin.username || parsedOrigin.password
      || parsedOrigin.pathname !== '/' || parsedOrigin.search || parsedOrigin.hash) {
    throw new TypeError('A trusted Carepoint frontend origin is required.')
  }
  if (!Number.isSafeInteger(resetTtlMs) || resetTtlMs < 60_000 || resetTtlMs > 24 * 60 * 60 * 1000) {
    throw new TypeError('Password-reset lifetime must be between one minute and 24 hours.')
  }
  if (typeof passwordHasher !== 'function' || typeof now !== 'function') {
    throw new TypeError('Password hasher and clock must be functions.')
  }

  async function record(event, queryable) {
    return auditService.record(event, { queryable })
  }

  return Object.freeze({
    async requestReset({ email: rawEmail, ip = null } = {}) {
      const email = normalizeEmail(rawEmail)
      const timestamp = now()
      if (!(timestamp instanceof Date) || !Number.isFinite(timestamp.getTime())) throw new TypeError('Password-reset clock returned an invalid date.')
      const token = generateSecureToken()
      const tokenHash = hashToken(token)

      const issued = await withTransaction(pool, async client => {
        const user = await repository.findUserByEmail(email, { queryable: client, forUpdate: true })
        if (!user || !ALLOWED_ROLES.has(user.role) || user.status !== 'active'
            || (!user.email_verified_at && !['admin', 'super_admin'].includes(user.role))) {
          await record({ eventType: 'password_reset_requested', userId: null, success: true, ip }, client)
          return null
        }
        await repository.consumeActivePasswordResets(user.id, timestamp, { queryable: client })
        const expiresAt = new Date(timestamp.getTime() + resetTtlMs)
        await repository.insertPasswordReset({ userId: user.id, tokenHash, expiresAt }, { queryable: client })
        await record({ eventType: 'password_reset_requested', userId: user.id, success: true, ip }, client)
        return { email: user.email, firstName: user.first_name }
      })

      if (!issued) {
        // Static event only: never the recipient or any account detail. The
        // HTTP response stays generic; this log reflects that no send was
        // attempted because the request did not match an eligible account.
        console.error('password_reset_no_eligible_account', {
          event: 'password_reset_no_eligible_account',
        })
      }

      if (issued) {
        try {
          await emailSender.sendEmail({
            to: issued.email,
            ...buildPasswordResetEmail({
              firstName: issued.firstName,
              resetUrl: buildResetUrl(parsedOrigin.origin, token),
              expiresInMinutes: Math.ceil(resetTtlMs / 60_000),
            }),
          })
          console.log('password_reset_email_delivery_ok', {
            event: 'password_reset_email_delivery_ok',
          })
        } catch {
          // Keep both account existence and provider failures private. A later request
          // replaces this active record; no token or transport details are returned.
          // Structured, non-sensitive event only: never log the recipient, token,
          // token URL, SMTP credentials, or the raw provider response.
          console.error('password_reset_email_delivery_failed', {
            event: 'password_reset_email_delivery_failed',
          })
        }
      }
      return GENERIC_RESPONSE
    },

    async resetPassword({ token, password, ip = null } = {}) {
      if (typeof token !== 'string' || typeof password !== 'string') {
        throw new PasswordResetInputError('The reset link is invalid or has expired. Request a new one.')
      }
      let tokenHash
      try { tokenHash = hashToken(token) } catch {
        throw new PasswordResetInputError('The reset link is invalid or has expired. Request a new one.')
      }
      const passwordErrors = validatePassword(password)
      if (passwordErrors.length) throw new PasswordPolicyError(passwordErrors)
      const timestamp = now()
      if (!(timestamp instanceof Date) || !Number.isFinite(timestamp.getTime())) throw new TypeError('Password-reset clock returned an invalid date.')

      return withTransaction(pool, async client => {
        const reset = await repository.findPasswordResetByTokenHash(tokenHash, { queryable: client, forUpdate: true })
        if (!reset || !ALLOWED_ROLES.has(reset.role) || reset.status !== 'active'
            || (!reset.email_verified_at && !['admin', 'super_admin'].includes(reset.role)) || reset.consumed_at !== null) {
          await record({ eventType: 'password_reset_failed', userId: reset?.user_id ?? null, success: false, ip }, client)
          return Object.freeze({ status: 'invalid' })
        }
        const expiresAt = safeDate(reset.expires_at)
        if (!expiresAt || isExpired(expiresAt, timestamp)) {
          await record({ eventType: 'password_reset_failed', userId: reset.user_id, success: false, ip, metadata: { reason: 'expired' } }, client)
          return Object.freeze({ status: 'expired' })
        }
        if (!verifyToken(token, reset.token_hash)) {
          await record({ eventType: 'password_reset_failed', userId: reset.user_id, success: false, ip }, client)
          return Object.freeze({ status: 'invalid' })
        }

        const passwordHash = await passwordHasher(password)
        const consumed = await repository.consumePasswordReset(reset.id, timestamp, { queryable: client })
        if (!consumed) return Object.freeze({ status: 'invalid' })
        const updated = await repository.updatePasswordHash(reset.user_id, passwordHash, { queryable: client })
        if (!updated) throw new Error('Password-reset account update failed.')
        await repository.revokeUserSessions(reset.user_id, timestamp, { queryable: client })
        await record({ eventType: 'password_reset_succeeded', userId: reset.user_id, success: true, ip }, client)
        return Object.freeze({ status: 'reset' })
      })
    },
  })
}

export default createPasswordResetService
