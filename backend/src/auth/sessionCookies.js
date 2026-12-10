const DEFAULT_COOKIE_NAME = 'carepoint_session'
const DEFAULT_COOKIE_PATH = '/api'

function validateCookieName(name) {
  if (typeof name !== 'string' || !/^[A-Za-z0-9_-]{1,64}$/.test(name)) {
    throw new TypeError('Session cookie name is invalid.')
  }
  return name
}

function baseOptions({ production = false, path = DEFAULT_COOKIE_PATH, sameSite = 'lax' } = {}) {
  if (typeof production !== 'boolean') throw new TypeError('Production flag must be boolean.')
  if (typeof path !== 'string' || !path.startsWith('/') || /[;\r\n\0]/.test(path)) {
    throw new TypeError('Cookie path must be a valid absolute path.')
  }
  if (!['strict', 'lax', 'none'].includes(sameSite)) throw new TypeError('SameSite option is invalid.')
  if (sameSite === 'none' && !production) {
    throw new TypeError('SameSite=None cookies require production Secure cookies.')
  }
  return { path, sameSite, secure: production }
}

export function getSessionCookieOptions({
  production = process.env.NODE_ENV === 'production',
  path = DEFAULT_COOKIE_PATH,
  sameSite = 'lax',
  rememberMe = false,
  expiresAt,
} = {}) {
  if (typeof rememberMe !== 'boolean') throw new TypeError('Remember me flag must be boolean.')
  const options = {
    ...baseOptions({ production, path, sameSite }),
    httpOnly: true,
  }
  if (rememberMe) {
    if (!(expiresAt instanceof Date) || !Number.isFinite(expiresAt.getTime())) {
      throw new TypeError('Persistent cookie expiry must be a valid Date.')
    }
    options.expires = expiresAt
  }
  return options
}

// The session cookie is scoped to the API so browsers upload it automatically
// for every /api request. The CSRF cookie must stay at the site root: browsers
// only expose a cookie to document.cookie when its path matches the current
// page URL, and every app page lives outside /api. Handing the token to
// JavaScript there is intentional — it is echoed in the X-CSRF-Token header on
// state-changing requests. A stale CSRF cookie from an older path-scoped build
// becomes invisible to scripts and inert to the server, which only reads the
// echoed header.
const CSRF_COOKIE_PATH = '/'

export function setSessionCookies(response, {
  sessionToken,
  csrfToken,
}, {
  cookieName = DEFAULT_COOKIE_NAME,
  production = process.env.NODE_ENV === 'production',
  path = DEFAULT_COOKIE_PATH,
  sameSite = 'lax',
  rememberMe = false,
  expiresAt,
} = {}) {
  if (!response || typeof response.cookie !== 'function') {
    throw new TypeError('An HTTP response with cookie() is required.')
  }
  if (typeof sessionToken !== 'string' || !sessionToken) throw new TypeError('Session token is required.')
  if (typeof csrfToken !== 'string' || !csrfToken) throw new TypeError('CSRF token is required.')
  const validName = validateCookieName(cookieName)
  const options = getSessionCookieOptions({ production, path, sameSite, rememberMe, expiresAt })

  response.cookie(validName, sessionToken, options)
  response.cookie(`${validName}_csrf`, csrfToken, { ...options, path: CSRF_COOKIE_PATH, httpOnly: false })
}

export function clearSessionCookies(response, {
  cookieName = DEFAULT_COOKIE_NAME,
  production = process.env.NODE_ENV === 'production',
  path = DEFAULT_COOKIE_PATH,
  sameSite = 'lax',
} = {}) {
  if (!response || typeof response.clearCookie !== 'function') {
    throw new TypeError('An HTTP response with clearCookie() is required.')
  }
  const validName = validateCookieName(cookieName)
  const options = baseOptions({ production, path, sameSite })
  response.clearCookie(validName, { ...options, httpOnly: true })
  response.clearCookie(`${validName}_csrf`, { ...options, path: CSRF_COOKIE_PATH, httpOnly: false })
}
