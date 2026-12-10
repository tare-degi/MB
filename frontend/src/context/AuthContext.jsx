import { createContext, useContext, useState, useEffect, useCallback } from 'react'
import { apiGet, apiPost, ApiRequestError } from '../api/client.js'
import { isAdminRole, isSessionUser, isSuperAdminSession, isVerifiedAdminSession, isVerifiedPatientSession } from '../auth/sessionPolicy.js'

const INTENDED_DESTINATION_KEY = 'carepoint-intended-destination'

// Set true while a logout is navigating to the public homepage. The protected
// route guards read this so they do not race the logout navigation and send the
// visitor to /login instead of /. The full-page navigation reloads the app, so
// this flag never needs to be reset.
let logoutRedirectPending = false

// Set while a logout request is in flight so repeated clicks on any logout
// button fire one request instead of several parallel posts.
let logoutRequestInFlight = false

let sessionRestoreRequest = null

function restoreSessionOnce() {
  if (!sessionRestoreRequest) {
    const request = apiGet('/api/auth/session').then(
      user => {
        sessionRestoreRequest = null
        return user
      },
      error => {
        sessionRestoreRequest = null
        throw error
      },
    )
    sessionRestoreRequest = request
  }
  return sessionRestoreRequest
}

// Shared truthful failure text shown by every logout control when the server
// could not confirm the sign-out.
export const LOGOUT_FAILED_MESSAGE = 'Carepoint could not sign you out. Please try again.'

const roleDashboards = {
  PATIENT: '/patient/dashboard',
  DOCTOR: '/doctor/dashboard',
  ADMIN: '/admin/dashboard',
  SUPER_ADMIN: '/admin/dashboard',
}

// Destinations that may be restored after sign-in for each role. This keeps
// one role from being redirected into another role's protected pages.
const roleDestinationPrefixes = {
  PATIENT: ['/patient/', '/doctors'],
  DOCTOR: ['/doctor', '/doctor/'],
  ADMIN: ['/admin'],
  SUPER_ADMIN: ['/admin'],
}

const isKnownRole = role => Object.prototype.hasOwnProperty.call(roleDashboards, role)

// The Doctor login page is public. It must never be accepted as a post-login
// destination, even if an older session left it in storage.
function isDoctorLoginDestination(destination) {
  return /^\/doctor\/login(?:[/?#]|$)/.test(destination)
}

function readStoredDestination() {
  try {
    return window.sessionStorage.getItem(INTENDED_DESTINATION_KEY)
  } catch {
    return null
  }
}

function clearStoredDestination() {
  try {
    window.sessionStorage.removeItem(INTENDED_DESTINATION_KEY)
  } catch {
    // Ignore
  }
}

function getPostLoginDestination(role) {
  const destination = readStoredDestination()
  clearStoredDestination()
  const fallback = roleDashboards[role] || '/login'
  if (!destination || !isKnownRole(role)) return fallback
  if (role === 'DOCTOR' && isDoctorLoginDestination(destination)) return fallback
  return roleDestinationPrefixes[role].some(prefix => destination === prefix || destination.startsWith(prefix))
    ? destination
    : fallback
}

const AuthContext = createContext(null)

// eslint-disable-next-line react-refresh/only-export-components
export function useAuth() {
  const context = useContext(AuthContext)
  if (!context) {
    throw new Error('useAuth must be used within an AuthProvider')
  }
  return context
}

export function AuthProvider({ children }) {
  const [user, setUser] = useState(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')

  useEffect(() => {
    let active = true
    restoreSessionOnce()
      .then(({ user: sessionUser }) => {
        if (active) setUser(isSessionUser(sessionUser) ? sessionUser : null)
      })
      .catch((requestError) => {
        if (!active) return
        setUser(null)
        if (!(requestError instanceof ApiRequestError && requestError.status === 401)) {
          setError('Your sign-in session could not be checked. Please try again.')
        }
      })
      .finally(() => {
        if (active) setLoading(false)
      })
    return () => { active = false }
  }, [])

  const login = useCallback(async (email, password, rememberMe) => {
    setError('')
    const trimmedEmail = typeof email === 'string' ? email.trim() : ''
    const rawPassword = typeof password === 'string' ? password : ''

    if (!trimmedEmail) {
      setError('Enter your email address.')
      return { success: false }
    }

    if (!rawPassword) {
      setError('Enter your password.')
      return { success: false }
    }

    try {
      const { user: authenticatedUser } = await apiPost('/api/auth/login', {
        email: trimmedEmail,
        password: rawPassword,
        rememberMe: rememberMe === true,
      })
      if (!isVerifiedPatientSession(authenticatedUser)) {
        setError('Email or password is incorrect.')
        return { success: false }
      }
      setUser(authenticatedUser)
      return { success: true, user: authenticatedUser }
    } catch (requestError) {
      if (requestError instanceof ApiRequestError && requestError.status === 429) {
        setError(`Too many sign-in attempts. Try again${requestError.retryAfterSeconds ? ` in ${requestError.retryAfterSeconds} seconds` : ' later'}.`)
      } else if (requestError instanceof ApiRequestError && requestError.status === 401) {
        setError('Email or password is incorrect. Verify your email before signing in.')
      } else if (requestError instanceof ApiRequestError && requestError.status === 400) {
        setError(requestError.message)
      } else {
        setError('Carepoint could not sign you in right now. Please try again later.')
      }
      return { success: false }
    }
  }, [])

  const adminLogin = useCallback(async (email, password) => {
    setError('')
    const trimmedEmail = typeof email === 'string' ? email.trim() : ''
    const rawPassword = typeof password === 'string' ? password : ''

    if (!trimmedEmail) {
      setError('Enter your administrator email address.')
      return { success: false }
    }
    if (!rawPassword) {
      setError('Enter your password.')
      return { success: false }
    }

    try {
      const result = await apiPost('/api/admin/auth/login', {
        email: trimmedEmail,
        password: rawPassword,
      })
      if (!result || typeof result.challenge !== 'string' || !result.challenge) {
        setError('Carepoint could not start administrator verification. Please try again later.')
        return { success: false }
      }
      return { success: true, ...result }
    } catch (requestError) {
      if (requestError instanceof ApiRequestError && requestError.status === 429) {
        setError(`Too many sign-in attempts. Try again${requestError.retryAfterSeconds ? ` in ${requestError.retryAfterSeconds} seconds` : ' later'}.`)
      } else if (requestError instanceof ApiRequestError && requestError.status === 401) {
        setError('Email or password is incorrect.')
      } else if (requestError instanceof ApiRequestError && requestError.status === 503) {
        setError(requestError.message || 'Carepoint could not send the verification code. Please try again later.')
      } else if (requestError instanceof ApiRequestError && requestError.status === 400) {
        setError(requestError.message)
      } else {
        setError('Carepoint could not sign you in right now. Please try again later.')
      }
      return { success: false }
    }
  }, [])

  const adminVerifyTwoFactor = useCallback(async ({ challenge, code, rememberMe }) => {
    setError('')
    if (typeof challenge !== 'string' || !challenge) {
      setError('Start administrator sign-in again to request a new code.')
      return { success: false }
    }
    if (typeof code !== 'string' || !/^\d{6,10}$/.test(code)) {
      setError('Enter the complete verification code.')
      return { success: false }
    }

    try {
      const { user: authenticatedUser } = await apiPost('/api/admin/auth/verify-2fa', {
        challenge,
        code,
        rememberMe: rememberMe === true,
      })
      if (!isVerifiedAdminSession(authenticatedUser)) {
        setError('Carepoint could not verify administrator access. Please start again.')
        return { success: false }
      }
      setUser(authenticatedUser)
      return { success: true, user: authenticatedUser }
    } catch (requestError) {
      if (requestError instanceof ApiRequestError && requestError.status === 429) {
        setError(`Too many verification attempts. Try again${requestError.retryAfterSeconds ? ` in ${requestError.retryAfterSeconds} seconds` : ' later'}.`)
      } else if (requestError instanceof ApiRequestError && requestError.status === 400) {
        const code = requestError.payload?.code
        if (code === 'admin_2fa_expired') {
          setError('This verification code has expired. Request a new code or start sign-in again.')
        } else if (code === 'admin_2fa_attempt_limit') {
          setError('The maximum number of attempts was reached. Request a new code or start sign-in again.')
        } else {
          setError(requestError.message || 'This verification code is invalid or no longer usable.')
        }
      } else if (requestError instanceof ApiRequestError && requestError.status === 503) {
        setError(requestError.message || 'Carepoint could not complete verification. Please try again later.')
      } else {
        setError('Carepoint could not verify administrator access right now. Please try again later.')
      }
      return { success: false }
    }
  }, [])

  const adminResendTwoFactor = useCallback(async (challenge) => {
    setError('')
    if (typeof challenge !== 'string' || !challenge) {
      setError('Start administrator sign-in again to request a new code.')
      return { success: false }
    }

    try {
      const result = await apiPost('/api/admin/auth/resend-2fa', { challenge })
      if (!result || typeof result.challenge !== 'string' || !result.challenge) {
        setError('Carepoint could not send a new verification code. Please try again later.')
        return { success: false }
      }
      return { success: true, ...result }
    } catch (requestError) {
      if (requestError instanceof ApiRequestError && requestError.status === 429) {
        const retryAfterSeconds = requestError.retryAfterSeconds ?? 60
        setError(`Please wait ${retryAfterSeconds} seconds before requesting another code.`)
        return { success: false, retryAfterSeconds }
      }
      if (requestError instanceof ApiRequestError && requestError.status === 503) {
        setError(requestError.message || 'Carepoint could not send a new verification code. Please try again later.')
      } else if (requestError instanceof ApiRequestError && requestError.status === 400) {
        setError(requestError.message || 'Start administrator sign-in again to request a new code.')
      } else {
        setError('Carepoint could not send a new verification code right now. Please try again later.')
      }
      return { success: false }
    }
  }, [])


  const logout = useCallback(async () => {
    if (logoutRequestInFlight) return true // a sign-out is already underway; no duplicate request
    logoutRequestInFlight = true
    setError('')
    try {
      await apiPost('/api/auth/logout', {})
      logoutRedirectPending = true
      setUser(null)
      if (typeof window !== 'undefined') window.location.replace('/')
      return true
    } catch {
      setError(LOGOUT_FAILED_MESSAGE)
      return false
    } finally {
      logoutRequestInFlight = false
    }
  }, [])

  const getPostLoginDestinationCallback = useCallback(role => getPostLoginDestination(role), [])

  const setIntendedDestination = useCallback((path) => {
    try {
      window.sessionStorage.setItem(INTENDED_DESTINATION_KEY, path)
    } catch {
      // Ignore
    }
  }, [])

  const isAuthenticated = isSessionUser(user)
  const isPatient = user?.role === 'PATIENT'
  const isDoctor = user?.role === 'DOCTOR'
  const isAdmin = isAdminRole(user?.role)
  const isSuperAdmin = user?.role === 'SUPER_ADMIN'

  const value = {
    user,
    loading,
    error,
    setError,
    login,
    adminLogin,
    adminVerifyTwoFactor,
    adminResendTwoFactor,
    logout,
    isAuthenticated,
    isPatient,
    isDoctor,
    isAdmin,
    isSuperAdmin,
    getPostLoginDestination: getPostLoginDestinationCallback,
    setIntendedDestination,
  }

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>
}

// Role-based route protection components
export function RequireAuth({ children, fallback = null }) {
  const { isAuthenticated, loading } = useAuth()

  useEffect(() => {
    if (!loading && !isAuthenticated && !logoutRedirectPending && typeof window !== 'undefined') {
      window.location.replace('/login')
    }
  }, [isAuthenticated, loading])

  if (loading) {
    return <div className="auth-loading" aria-hidden="true"><span className="auth-spinner" /></div>
  }

  if (!isAuthenticated) {
    return fallback
  }

  return children
}

export function RequirePatient({ children, fallback = null }) {
  const { isAuthenticated, isPatient, loading, user } = useAuth()

  useEffect(() => {
    if (loading || typeof window === 'undefined') return
    if (!isAuthenticated) {
      if (!logoutRedirectPending) window.location.replace('/login')
    } else if (!isPatient) {
      // Signed in with another role: send them to their own dashboard instead
      // of ever rendering this role's protected content.
      window.location.replace(roleDashboards[user?.role] || '/login')
    }
  }, [isAuthenticated, isPatient, loading, user])

  if (loading) {
    return <div className="auth-loading" aria-hidden="true"><span className="auth-spinner" /></div>
  }

  if (!isAuthenticated || !isPatient) {
    return fallback
  }

  return children
}

export function RequireDoctor({ children, fallback = null }) {
  const { isAuthenticated, isDoctor, loading, user } = useAuth()

  useEffect(() => {
    if (loading || typeof window === 'undefined') return
    if (!isAuthenticated) {
      if (!logoutRedirectPending) window.location.replace('/doctor/login')
    } else if (!isDoctor) {
      window.location.replace(roleDashboards[user?.role] || '/login')
    }
  }, [isAuthenticated, isDoctor, loading, user])

  if (loading) {
    return <div className="auth-loading" aria-hidden="true"><span className="auth-spinner" /></div>
  }

  if (!isAuthenticated || !isDoctor) {
    return fallback
  }

  return children
}

export function RequireAdmin({ children, fallback = null }) {
  const { isAuthenticated, isAdmin, loading, user } = useAuth()

  useEffect(() => {
    if (loading || typeof window === 'undefined') return
    if (!isAuthenticated) {
      if (!logoutRedirectPending) window.location.replace('/admin/login')
    } else if (!isAdmin) {
      window.location.replace(roleDashboards[user?.role] || '/admin/login')
    }
  }, [isAuthenticated, isAdmin, loading, user])

  if (loading) {
    return <div className="auth-loading" aria-hidden="true"><span className="auth-spinner" /></div>
  }

  if (!isAuthenticated || !isAdmin) {
    return fallback
  }

  return children
}

export function RequireSuperAdmin({ children, fallback = null }) {
  const { isAuthenticated, loading, user } = useAuth()
  const isSuperAdmin = isSuperAdminSession(user)

  useEffect(() => {
    if (loading || typeof window === 'undefined') return
    if (!isAuthenticated) {
      if (!logoutRedirectPending) window.location.replace('/admin/login')
    } else if (!isSuperAdmin) {
      window.location.replace(roleDashboards[user?.role] || '/admin/login')
    }
  }, [isAuthenticated, isSuperAdmin, loading, user])

  if (loading) {
    return <div className="auth-loading" aria-hidden="true"><span className="auth-spinner" /></div>
  }
  if (!isAuthenticated || !isSuperAdmin) return fallback
  return children
}

// Redirect components for role-based access
export function RedirectIfAuthenticated({ children }) {
  const { isAuthenticated, loading, user, getPostLoginDestination } = useAuth()

  useEffect(() => {
    if (!loading && isAuthenticated && typeof window !== 'undefined') {
      window.location.replace(getPostLoginDestination(user?.role))
    }
  }, [getPostLoginDestination, isAuthenticated, loading, user])

  if (loading) {
    return <div className="auth-loading" aria-hidden="true"><span className="auth-spinner" /></div>
  }

  if (isAuthenticated) {
    return null
  }

  return children
}

export function RedirectPatient({ children, redirectTo = '/patient/dashboard' }) {
  const { isAuthenticated, isPatient, loading } = useAuth()

  useEffect(() => {
    if (!loading && isAuthenticated && isPatient && typeof window !== 'undefined') {
      window.location.replace(redirectTo)
    }
  }, [isAuthenticated, isPatient, loading, redirectTo])

  if (loading) {
    return <div className="auth-loading" aria-hidden="true"><span className="auth-spinner" /></div>
  }

  if (isAuthenticated && isPatient) {
    return null
  }

  return children
}

export function RedirectDoctor({ children, redirectTo = '/doctor/dashboard' }) {
  const { isAuthenticated, isDoctor, loading } = useAuth()

  useEffect(() => {
    if (!loading && isAuthenticated && isDoctor && typeof window !== 'undefined') {
      window.location.replace(redirectTo)
    }
  }, [isAuthenticated, isDoctor, loading, redirectTo])

  if (loading) {
    return <div className="auth-loading" aria-hidden="true"><span className="auth-spinner" /></div>
  }

  if (isAuthenticated && isDoctor) {
    return null
  }

  return children
}

export function RedirectAdmin({ children, redirectTo = '/admin/dashboard' }) {
  const { isAuthenticated, isAdmin, loading } = useAuth()

  useEffect(() => {
    if (!loading && isAuthenticated && isAdmin && typeof window !== 'undefined') {
      window.location.replace(redirectTo)
    }
  }, [isAuthenticated, isAdmin, loading, redirectTo])

  if (loading) {
    return <div className="auth-loading" aria-hidden="true"><span className="auth-spinner" /></div>
  }

  if (isAuthenticated && isAdmin) {
    return null
  }

  return children
}

// Export context for components that need direct access
// eslint-disable-next-line react-refresh/only-export-components
export { AuthContext }
