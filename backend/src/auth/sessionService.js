import { generateSecureToken, hashToken, verifyToken } from './secureTokens.js'
import { clearSessionCookies, setSessionCookies } from './sessionCookies.js'

const DAY_MS = 24 * 60 * 60 * 1000
const PATIENT_DOCTOR_SESSION_MS = DAY_MS
const REMEMBERED_SESSION_MS = 30 * DAY_MS
const ALLOWED_ROLES = new Set(['patient', 'doctor', 'admin', 'super_admin'])
const ALLOWED_STATUSES = new Set(['active', 'inactive', 'suspended', 'pending', 'deleted'])

function validDate(value) {
  return value instanceof Date && Number.isFinite(value.getTime())
}

function toDate(value) {
  if (value === null || value === undefined) return null
  const date = value instanceof Date ? value : new Date(value)
  return validDate(date) ? date : null
}

function publicSession(record) {
  return Object.freeze({
    id: String(record.id),
    userId: String(record.user_id),
    role: record.role,
    status: record.status,
    emailVerifiedAt: record.email_verified_at ?? null,
    twoFactorAt: record.two_factor_at ?? null,
    expiresAt: toDate(record.expires_at),
    createdAt: toDate(record.created_at),
  })
}

export function createSessionService({
  repository,
  config = {},
  writeCookies = setSessionCookies,
  clearCookies = clearSessionCookies,
} = {}) {
  if (!repository
    || typeof repository.insertSession !== 'function'
    || typeof repository.findSessionByTokenHash !== 'function'
    || typeof repository.revokeSession !== 'function') {
    throw new TypeError('A session repository with insert, lookup, and revoke methods is required.')
  }
  if (typeof writeCookies !== 'function') throw new TypeError('A session cookie writer is required.')
  if (typeof clearCookies !== 'function') throw new TypeError('A session cookie clearer is required.')

  const {
    production = process.env.NODE_ENV === 'production',
    cookieName = 'carepoint_session',
    cookiePath = '/api',
    sameSite = 'lax',
  } = config

  async function findRecord(token) {
    if (typeof token !== 'string') return null
    let tokenHash
    try {
      tokenHash = hashToken(token)
    } catch {
      return null
    }
    return repository.findSessionByTokenHash(tokenHash)
  }

  function isUsable(record, now) {
    if (!record || record.revoked_at !== null && record.revoked_at !== undefined) return false
    const expiresAt = toDate(record.expires_at)
    if (!expiresAt || expiresAt.getTime() <= now.getTime()) return false
    if (!ALLOWED_ROLES.has(record.role) || !ALLOWED_STATUSES.has(record.status)) return false
    if (record.role === 'admin' || record.role === 'super_admin') {
      const twoFactorAt = toDate(record.two_factor_at)
      if (!twoFactorAt || twoFactorAt.getTime() > now.getTime()) return false
    }
    return true
  }

  async function revokeToken(sessionToken) {
    const record = await findRecord(sessionToken)
    if (!record || record.revoked_at !== null && record.revoked_at !== undefined) return false
    const revoked = await repository.revokeSession(record.id)
    return Boolean(revoked)
  }

  function cookieConfiguration() {
    return { cookieName, production, path: cookiePath, sameSite }
  }

  async function insertSessionRecord({
    userId,
    role,
    rememberMe,
    twoFactorAt,
    response,
    now,
    queryable,
    deferCookieWrite = false,
  }) {
    const lifetime = rememberMe ? REMEMBERED_SESSION_MS : PATIENT_DOCTOR_SESSION_MS
    const expiresAt = new Date(now.getTime() + lifetime)
    const sessionToken = generateSecureToken()
    const csrfToken = generateSecureToken()
    const inserted = await repository.insertSession({
      userId,
      tokenHash: hashToken(sessionToken),
      csrfTokenHash: hashToken(csrfToken),
      twoFactorAt,
      expiresAt,
    }, { queryable })

    async function commitCookies(targetResponse) {
      try {
        writeCookies(targetResponse, { sessionToken, csrfToken }, {
          cookieName,
          production,
          path: cookiePath,
          sameSite,
          rememberMe,
          expiresAt: rememberMe ? expiresAt : undefined,
        })
      } catch (error) {
        try {
          await repository.revokeSession(inserted.id)
        } catch {
          // Preserve cookie-writing failure; the original error is actionable.
        }
        throw error
      }
    }

    const session = Object.freeze({
      id: String(inserted.id),
      userId: String(inserted.user_id),
      role,
      expiresAt,
      twoFactorAt,
      rememberMe,
    })
    if (!deferCookieWrite) await commitCookies(response)
    return Object.freeze({ session, commitCookies })
  }

  return Object.freeze({
    async createSession({
      userId,
      role,
      rememberMe = false,
      twoFactorAt = null,
      response,
      now = new Date(),
    } = {}) {
      if (!ALLOWED_ROLES.has(role)) throw new TypeError('Session role is invalid.')
      if (!validDate(now)) throw new TypeError('Session creation time must be a valid Date.')
      if (typeof rememberMe !== 'boolean') throw new TypeError('Remember me flag must be boolean.')

      const isAdmin = role === 'admin' || role === 'super_admin'
      if (isAdmin) {
        throw new TypeError('Admin sessions require the protected email 2FA workflow.')
      }
      if (twoFactorAt !== null && !validDate(twoFactorAt)) {
        throw new TypeError('Two-factor time must be a valid Date or null.')
      }

      const created = await insertSessionRecord({ userId, role, rememberMe, twoFactorAt, response, now })
      return created.session
    },

    async createAdminSession({
      userId,
      role,
      rememberMe = false,
      twoFactorAt,
      response,
      now = new Date(),
    } = {}) {
      if (role !== 'admin' && role !== 'super_admin') {
        throw new TypeError('Admin session role is invalid.')
      }
      if (!validDate(now)) throw new TypeError('Session creation time must be a valid Date.')
      if (typeof rememberMe !== 'boolean') throw new TypeError('Remember me flag must be boolean.')
      if (!validDate(twoFactorAt)) {
        throw new TypeError('Admin sessions require a valid 2FA completion time.')
      }
      if (twoFactorAt.getTime() > now.getTime()) {
        throw new TypeError('Admin 2FA completion time cannot be in the future.')
      }

      const created = await insertSessionRecord({ userId, role, rememberMe, twoFactorAt, response, now })
      return created.session
    },

    async createAdminSessionInTransaction({
      userId,
      role,
      rememberMe = false,
      twoFactorAt,
      queryable,
      now = new Date(),
    } = {}) {
      if (role !== 'admin' && role !== 'super_admin') {
        throw new TypeError('Admin session role is invalid.')
      }
      if (!queryable || typeof queryable.query !== 'function') {
        throw new TypeError('Admin session transaction client is required.')
      }
      if (!validDate(now)) throw new TypeError('Session creation time must be a valid Date.')
      if (typeof rememberMe !== 'boolean') throw new TypeError('Remember me flag must be boolean.')
      if (!validDate(twoFactorAt)) {
        throw new TypeError('Admin sessions require a valid 2FA completion time.')
      }
      if (twoFactorAt.getTime() > now.getTime()) {
        throw new TypeError('Admin 2FA completion time cannot be in the future.')
      }

      const created = await insertSessionRecord({
        userId,
        role,
        rememberMe,
        twoFactorAt,
        now,
        queryable,
        deferCookieWrite: true,
      })
      return async response => {
        await created.commitCookies(response)
        return created.session
      }
    },

    async getSession(sessionToken, { now = new Date() } = {}) {
      if (!validDate(now)) throw new TypeError('Session lookup time must be a valid Date.')
      const record = await findRecord(sessionToken)
      if (!isUsable(record, now)) return null
      return publicSession(record)
    },

    async revokeSession(sessionToken) {
      return revokeToken(sessionToken)
    },

    async logout(sessionToken, { response } = {}) {
      try {
        return await revokeToken(sessionToken)
      } finally {
        clearCookies(response, cookieConfiguration())
      }
    },

    async validateCsrfToken(sessionToken, csrfToken, { now = new Date() } = {}) {
      if (!validDate(now) || typeof csrfToken !== 'string') return false
      const record = await findRecord(sessionToken)
      if (!isUsable(record, now) || typeof record.csrf_token_hash !== 'string') return false
      return verifyToken(csrfToken, record.csrf_token_hash)
    },
  })
}
