import { useState } from 'react'
import { LOGOUT_FAILED_MESSAGE, useAuth } from '../../context/AuthContext.jsx'

// Shared sign-out control for the public top navigation and the doctor and
// admin dashboard headers. It posts /api/auth/logout through the shared auth
// context: client state is only cleared after the server confirms, and a
// failure keeps the button usable and reports a truthful inline error.
export function LogoutButton() {
  const { logout } = useAuth()
  const [signingOut, setSigningOut] = useState(false)
  const [logoutError, setLogoutError] = useState('')

  async function handleClick() {
    if (signingOut) return // one request at a time; the context guards too
    setSigningOut(true)
    setLogoutError('')
    const signedOut = await logout()
    if (!signedOut) {
      setLogoutError(LOGOUT_FAILED_MESSAGE)
      setSigningOut(false)
    }
  }

  return <span className="logout-anchor">
    <button className="nav-logout" type="button" onClick={handleClick} disabled={signingOut}>
      {signingOut ? 'Signing out…' : 'Logout'}
    </button>
    {logoutError && <div className="nav-logout-feedback" role="alert">{logoutError}</div>}
  </span>
}
