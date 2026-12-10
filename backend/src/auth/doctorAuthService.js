import { randomBytes } from 'node:crypto'
import { hashPassword, verifyPassword } from './password.js'

const MAX_EMAIL_LENGTH = 254
const GENERIC_LOGIN_ERROR = 'Email or password is incorrect.'
const DUMMY_PASSWORD_HASH = hashPassword(`Xy9!${randomBytes(48).toString('base64')}`)

function normalizeEmail(value) {
  if (typeof value !== 'string' || value.length > MAX_EMAIL_LENGTH || /[\r\n\0]/.test(value)) return null
  const email = value.replace(/^ +| +$/g, '').toLowerCase()
  return /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(email) ? email : null
}

function publicDoctorUser(user) {
  return Object.freeze({
    id: String(user.id),
    email: user.email,
    name: `${user.first_name} ${user.last_name}`.trim(),
    role: 'DOCTOR',
    emailVerifiedAt: user.email_verified_at,
  })
}

export class DoctorLoginError extends Error {
  constructor() {
    super(GENERIC_LOGIN_ERROR)
    this.name = 'DoctorLoginError'
    this.status = 401
  }
}

/** Doctor password login and server-session identity. */
export function createDoctorAuthService({
  repository,
  sessionService,
  auditService,
  passwordVerifier = verifyPassword,
  dummyPasswordHash = DUMMY_PASSWORD_HASH,
} = {}) {
  if (!repository
    || typeof repository.findUserByEmail !== 'function'
    || typeof repository.findUserById !== 'function') {
    throw new TypeError('An authentication repository with user lookup methods is required.')
  }
  if (!sessionService || typeof sessionService.createSession !== 'function') {
    throw new TypeError('A session service with createSession() is required.')
  }
  if (!auditService || typeof auditService.record !== 'function') {
    throw new TypeError('An audit service with record() is required.')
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
    async login({ email: rawEmail, password, rememberMe = false, response, ip = null } = {}) {
      const email = normalizeEmail(rawEmail)
      const user = email ? await repository.findUserByEmail(email) : null
      const storedHash = typeof user?.password_hash === 'string'
        ? user.password_hash
        : await dummyPasswordHash
      const passwordMatches = await passwordVerifier(typeof password === 'string' ? password : '', storedHash)

      const validIdentity = Boolean(user && passwordMatches && user.role === 'doctor')
      let failureReason = 'invalid_credentials'
      if (validIdentity && !user.email_verified_at) failureReason = 'email_unverified'
      else if (validIdentity && user.status !== 'active') {
        failureReason = user.status === 'suspended' ? 'account_suspended'
          : user.status === 'deleted' ? 'account_deleted'
            : 'account_inactive'
      }

      if (!validIdentity || !user.email_verified_at || user.status !== 'active' || typeof password !== 'string') {
        await recordLoginFailure(user, failureReason, ip)
        throw new DoctorLoginError()
      }

      await sessionService.createSession({
        userId: user.id,
        role: 'doctor',
        rememberMe: rememberMe === true,
        response,
      })
      await auditService.record({
        eventType: 'login_succeeded',
        userId: user.id,
        success: true,
        ip,
        metadata: { role: 'doctor', authMethod: 'password' },
      })

      return Object.freeze({ user: publicDoctorUser(user) })
    },

    async getSessionUser(userId) {
      const user = await repository.findUserById(userId)
      if (!user || user.role !== 'doctor' || user.status !== 'active' || !user.email_verified_at) return null
      return publicDoctorUser(user)
    },
  })
}

export default createDoctorAuthService
