const ALLOWED_ROLES = new Set(['patient', 'doctor', 'admin', 'super_admin'])
const SAFE_METHODS = new Set(['GET', 'HEAD', 'OPTIONS'])
const COOKIE_NAME_PATTERN = /^[A-Za-z0-9_-]{1,64}$/

export function readRequestCookie(req, cookieName) {
  const header = req.headers?.cookie
  if (typeof header !== 'string') return null
  const matches = []
  for (const part of header.split(';')) {
    const separator = part.indexOf('=')
    if (separator < 0) continue
    if (part.slice(0, separator).trim() === cookieName) {
      matches.push(part.slice(separator + 1).trim())
    }
  }
  if (matches.length !== 1 || !matches[0]) return null
  return matches[0]
}

function reject(res, status, message) {
  return res.status(status).json({ error: message })
}

export function createAuthMiddleware({ sessionService, cookieName = 'carepoint_session' } = {}) {
  if (!sessionService || typeof sessionService.getSession !== 'function'
    || typeof sessionService.validateCsrfToken !== 'function') {
    throw new TypeError('A session service with lookup and CSRF validation methods is required.')
  }
  if (typeof cookieName !== 'string' || !COOKIE_NAME_PATTERN.test(cookieName)) {
    throw new TypeError('Session cookie name is invalid.')
  }

  async function authenticate(req, res, next) {
    const token = readRequestCookie(req, cookieName)
    if (!token) return reject(res, 401, 'Authentication required.')

    let session
    try {
      session = await sessionService.getSession(token)
      if (!session
        || session.status !== 'active'
        || !ALLOWED_ROLES.has(session.role)
        || ((session.role === 'patient' || session.role === 'doctor') && !session.emailVerifiedAt)
        || ((session.role === 'admin' || session.role === 'super_admin') && !session.twoFactorAt)) {
        return reject(res, 401, 'Authentication required.')
      }

      const method = typeof req.method === 'string' ? req.method.toUpperCase() : ''
      if (!SAFE_METHODS.has(method)) {
        const csrfToken = req.get?.('x-csrf-token') ?? req.headers?.['x-csrf-token']
        const csrfValid = await sessionService.validateCsrfToken(token, csrfToken)
        if (!csrfValid) return reject(res, 403, 'Request could not be authorized.')
      }
    } catch {
      return reject(res, 401, 'Authentication required.')
    }

    req.auth = Object.freeze({
      sessionId: session.id,
      userId: session.userId,
      role: session.role,
      status: session.status,
    })
    return next()
  }

  function requireRole(...roles) {
    if (roles.length === 1 && Array.isArray(roles[0])) roles = roles[0]
    if (!roles.length || roles.some((role) => !ALLOWED_ROLES.has(role))) {
      throw new TypeError('At least one supported role is required.')
    }
    const accepted = new Set(roles)
    return function roleAuthorization(req, res, next) {
      if (!req.auth) return reject(res, 401, 'Authentication required.')
      if (!accepted.has(req.auth.role)) return reject(res, 403, 'Access denied.')
      return next()
    }
  }

  return Object.freeze({ authenticate, requireRole })
}
