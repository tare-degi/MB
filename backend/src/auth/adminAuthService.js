import { randomBytes } from 'node:crypto'
import { hashPassword, verifyPassword } from './password.js'

const MAX_EMAIL_LENGTH = 254
const GENERIC_LOGIN_ERROR = 'Email or password is incorrect.'
const DUMMY_PASSWORD_HASH = hashPassword(`Xy9!${randomBytes(48).toString('base64')}`)
const ADMIN_ROLES = new Set(['admin', 'super_admin'])

function normalizeEmail(value) {
  if (typeof value !== 'string' || value.length > MAX_EMAIL_LENGTH || /[\r\n\0]/.test(value)) return null
  const email = value.replace(/^ +| +$/g, '').toLowerCase()
  return /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(email) ? email : null
}

function publicAdminUser(user, { twoFactorVerified = false } = {}) {
  return Object.freeze({
    id: String(user.id),
    email: user.email,
    name: `${user.first_name} ${user.last_name}`.trim(),
    role: user.role === 'super_admin' ? 'SUPER_ADMIN' : 'ADMIN',
    emailVerifiedAt: user.email_verified_at ?? null,
    ...(twoFactorVerified ? { twoFactorVerified: true } : {}),
  })
}

export class AdminLoginError extends Error {
  constructor() {
    super(GENERIC_LOGIN_ERROR)
    this.name = 'AdminLoginError'
    this.status = 401
  }
}

/**
 * Administrator password login. A correct password only issues a 2FA challenge;
 * it never creates a session. The only path to an administrator session is
 * verifyTwoFactor(), which delegates OTP verification to the protected email
 * 2FA service and then creates a session carrying the completion timestamp.
 */
export function createAdminAuthService({
  repository,
  sessionService,
  auditService,
  twoFactorService,
  passwordVerifier = verifyPassword,
  dummyPasswordHash = DUMMY_PASSWORD_HASH,
} = {}) {
  if (!repository
    || typeof repository.findUserByEmail !== 'function'
    || typeof repository.findUserById !== 'function') {
    throw new TypeError('An authentication repository with user lookup methods is required.')
  }
  if (!sessionService || typeof sessionService.createAdminSessionInTransaction !== 'function') {
    throw new TypeError('A session service with createAdminSessionInTransaction() is required.')
  }
  if (!auditService || typeof auditService.record !== 'function') {
    throw new TypeError('An audit service with record() is required.')
  }
  if (!twoFactorService
    || typeof twoFactorService.issueChallenge !== 'function'
    || typeof twoFactorService.verifyChallenge !== 'function'
    || typeof twoFactorService.resendChallenge !== 'function') {
    throw new TypeError('An admin two-factor service is required.')
  }
  const validDummyHash = (typeof dummyPasswordHash === 'string' && dummyPasswordHash.length > 0)
    || (dummyPasswordHash && typeof dummyPasswordHash.then === 'function')
  if (typeof passwordVerifier !== 'function' || !validDummyHash) {
    throw new TypeError('Password verifier and dummy password hash are required.')
  }

  async function recordLoginFailure(user, reason, ip) {
    await auditService.record({
      eventType: 'login_failed',
      userId: user?.id ?? null,
      success: false,
      ip: ip ?? null,
      metadata: { reason },
    })
  }

  return Object.freeze({
    async login({ email: rawEmail, password, ip = null } = {}) {
      const email = normalizeEmail(rawEmail)
      const user = email ? await repository.findUserByEmail(email) : null
      const storedHash = typeof user?.password_hash === 'string'
        ? user.password_hash
        : await dummyPasswordHash
      const passwordMatches = await passwordVerifier(typeof password === 'string' ? password : '', storedHash)

      const validIdentity = Boolean(user && passwordMatches && ADMIN_ROLES.has(user.role))
      let failureReason = 'invalid_credentials'
      if (validIdentity && user.status !== 'active') {
        failureReason = user.status === 'suspended' ? 'account_suspended'
          : user.status === 'deleted' ? 'account_deleted'
            : 'account_inactive'
      }

      if (!validIdentity || user.status !== 'active' || typeof password !== 'string') {
        await recordLoginFailure(user, failureReason, ip)
        throw new AdminLoginError()
      }

      const challenge = await twoFactorService.issueChallenge({ user, ip })
      return Object.freeze({
        challenge: challenge.challenge,
        expiresAt: challenge.expiresAt,
        email: user.email,
        role: user.role === 'super_admin' ? 'SUPER_ADMIN' : 'ADMIN',
        codeLength: challenge.codeLength,
        message: 'Enter the verification code sent to your email.',
      })
    },

    async verifyTwoFactor({ challenge, code, rememberMe = false, response, ip = null } = {}) {
      let commitSessionCookies
      const result = await twoFactorService.verifyChallenge({
        challenge,
        code,
        ip,
        onVerified: async (user, twoFactorAt, { queryable } = {}) => {
          if (!user.email_verified_at && typeof repository.setEmailVerifiedAt === 'function') {
            await repository.setEmailVerifiedAt(user.id, twoFactorAt, { queryable })
            user.email_verified_at = twoFactorAt
          }
          commitSessionCookies = await sessionService.createAdminSessionInTransaction({
            userId: user.id,
            role: user.role,
            rememberMe: rememberMe === true,
            twoFactorAt,
            queryable,
          })
        },
      })
      if (result.status !== 'verified') return result
      if (typeof commitSessionCookies !== 'function') {
        throw new Error('Admin OTP verification did not create its session transactionally.')
      }

      await commitSessionCookies(response)
      await auditService.record({
        eventType: 'login_succeeded',
        userId: result.user.id,
        success: true,
        ip: ip ?? null,
        metadata: { role: result.user.role, authMethod: 'email_otp' },
      })

      return Object.freeze({
        status: 'verified',
        user: publicAdminUser(result.user, { twoFactorVerified: true }),
      })
    },

    async resendTwoFactor({ challenge, ip = null } = {}) {
      return twoFactorService.resendChallenge({ challenge, ip })
    },

    async getSessionUser(userId, { twoFactorVerified = false } = {}) {
      const user = await repository.findUserById(userId)
      if (!user || !ADMIN_ROLES.has(user.role) || user.status !== 'active') return null
      if (!twoFactorVerified && !user.email_verified_at) return null
      return publicAdminUser(user, { twoFactorVerified })
    },
  })
}

export default createAdminAuthService
