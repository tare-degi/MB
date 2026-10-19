import { createContext, useContext, useState, useEffect, useCallback } from 'react'

const AUTH_STORAGE_KEY = 'carepoint-auth-user'
const INTENDED_DESTINATION_KEY = 'carepoint-intended-destination'

// Set true while a logout is navigating to the public homepage. The protected
// route guards read this so they do not race the logout navigation and send the
// visitor to /login instead of /. The full-page navigation reloads the app, so
// this flag never needs to be reset.
let logoutRedirectPending = false

// Demo session profiles. Authentication here is intentionally demo-only:
// any non-empty email and password signs the visitor in with the selected
// role. There is no server, password check, or real session token. These
// profiles only supply the display details used by the dashboards.
const demoProfiles = {
  PATIENT: {
    id: 'patient-alex',
    email: 'patient@example.com',
    role: 'PATIENT',
    name: 'Alex Morgan',
    initials: 'AM',
  },
  DOCTOR: {
    id: 'doctor-sarah',
    email: 'doctor@example.com',
    role: 'DOCTOR',
    name: 'Dr. Sarah Ahmed',
    initials: 'SA',
    specialty: 'Cardiology',
  },
  ADMIN: {
    id: 'admin-user',
    email: 'admin@example.com',
    role: 'ADMIN',
    name: 'Admin User',
    initials: 'AU',
  },
}

const roleDashboards = {
  PATIENT: '/patient/dashboard',
  DOCTOR: '/doctor/dashboard',
  ADMIN: '/admin/dashboard',
}

// Destinations that may be restored after sign-in for each role. This keeps
// one role from being redirected into another role's protected pages.
const roleDestinationPrefixes = {
  PATIENT: ['/patient/', '/doctors'],
  DOCTOR: ['/doctor/'],
  ADMIN: ['/admin'],
}

const isKnownRole = role => Object.prototype.hasOwnProperty.call(roleDashboards, role)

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
  return roleDestinationPrefixes[role].some(prefix => destination === prefix || destination.startsWith(prefix))
    ? destination
    : fallback
}

function validateStoredUser(storedUser) {
  if (!storedUser || typeof storedUser !== 'object') return false
  // sessionStorage is user-editable. This is a demo shape check only, not a
  // security boundary; real authentication must be verified by a server.
  return Boolean(
    typeof storedUser.id === 'string' &&
    typeof storedUser.email === 'string' &&
    storedUser.email.trim() &&
    typeof storedUser.name === 'string' &&
    isKnownRole(storedUser.role),
  )
}

function getInitialUser() {
  try {
    const stored = window.sessionStorage.getItem(AUTH_STORAGE_KEY)
    if (stored) {
      const parsed = JSON.parse(stored)
      if (validateStoredUser(parsed)) {
        return parsed
      }
      window.sessionStorage.removeItem(AUTH_STORAGE_KEY)
    }
  } catch {
    window.sessionStorage.removeItem(AUTH_STORAGE_KEY)
  }
  return null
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
  const [user, setUser] = useState(() => getInitialUser())
  const [loading] = useState(false)
  const [error, setError] = useState('')

  const login = useCallback(async (email, password, role) => {
    setError('')
    const trimmedEmail = typeof email === 'string' ? email.trim() : ''
    const trimmedPassword = typeof password === 'string' ? password.trim() : ''

    if (!isKnownRole(role)) {
      setError('Select an account type to continue.')
      return { success: false }
    }

    if (!trimmedEmail) {
      setError('Enter your email address.')
      return { success: false }
    }

    if (!trimmedPassword) {
      setError('Enter your password.')
      return { success: false }
    }

    // Demo-only delay so the button's loading state is visible.
    await new Promise(resolve => setTimeout(resolve, 450))

    // No credentials are compared or sent anywhere in demo mode. The selected
    // account type decides which demo dashboard the visitor enters.
    const userData = { ...demoProfiles[role], email: trimmedEmail }

    setUser(userData)
    try {
      window.sessionStorage.setItem(AUTH_STORAGE_KEY, JSON.stringify(userData))
    } catch {
      // sessionStorage unavailable, continue with in-memory state
    }

    return { success: true, user: userData }
  }, [])

  const logout = useCallback(() => {
    // Clearing the demo session and sending the visitor home is the shared
    // logout behavior for every role (patient, doctor, and admin).
    logoutRedirectPending = true
    setUser(null)
    try {
      window.sessionStorage.removeItem(AUTH_STORAGE_KEY)
    } catch {
      // Ignore
    }
    if (typeof window !== 'undefined') {
      window.location.replace('/')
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

  const isAuthenticated = Boolean(user)
  const isPatient = user?.role === 'PATIENT'
  const isDoctor = user?.role === 'DOCTOR'
  const isAdmin = user?.role === 'ADMIN'

  const value = {
    user,
    loading,
    error,
    setError,
    login,
    logout,
    isAuthenticated,
    isPatient,
    isDoctor,
    isAdmin,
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
      if (!logoutRedirectPending) window.location.replace('/login')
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
      if (!logoutRedirectPending) window.location.replace('/login')
    } else if (!isAdmin) {
      window.location.replace(roleDashboards[user?.role] || '/login')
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