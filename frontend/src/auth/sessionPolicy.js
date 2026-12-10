const ADMIN_ROLES = new Set(['ADMIN', 'SUPER_ADMIN'])
const MAX_DATABASE_ID = 9_223_372_036_854_775_807n

/** A protected patient route is available only for a verified patient session from the API. */
export function isVerifiedPatientSession(user) {
  return Boolean(user && user.role === 'PATIENT' && user.emailVerifiedAt)
}

function isValidUserId(id) {
  if (typeof id === 'number') return Number.isSafeInteger(id) && id > 0
  if (typeof id !== 'string' || id.length > 19 || !/^[1-9]\d*$/.test(id)) return false
  const parsed = BigInt(id)
  return parsed <= MAX_DATABASE_ID
}

function isValidEmail(email) {
  return typeof email === 'string'
    && email.length <= 254
    && /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(email)
}

function isVerifiedAt(value) {
  if (value instanceof Date) return Number.isFinite(value.getTime())
  return typeof value === 'string' && value.length > 0 && Number.isFinite(Date.parse(value))
}

/** A Doctor session must have a valid identity and verified email; profile approval is separate. */
export function isVerifiedDoctorSession(user) {
  return Boolean(user
    && user.role === 'DOCTOR'
    && isValidUserId(user.id)
    && isValidEmail(user.email)
    && isVerifiedAt(user.emailVerifiedAt))
}

/**
 * An administrator session is available only when the API has confirmed both
 * the account role and the completed email 2FA step. A role alone is never
 * enough, because the backend refuses to hydrate an admin session without
 * database-backed 2FA evidence.
 */
export function isVerifiedAdminSession(user) {
  return Boolean(user && ADMIN_ROLES.has(user.role) && user.twoFactorVerified === true)
}

/** Any role the signed-in shell is allowed to hydrate from the API. */
export function isSessionUser(user) {
  return isVerifiedPatientSession(user)
    || isVerifiedDoctorSession(user)
    || isVerifiedAdminSession(user)
}

export function isAdminRole(role) {
  return ADMIN_ROLES.has(role)
}

export function isSuperAdminSession(user) {
  return Boolean(user && user.role === 'SUPER_ADMIN' && user.twoFactorVerified === true)
}
