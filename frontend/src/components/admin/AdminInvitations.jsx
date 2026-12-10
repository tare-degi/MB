import { useCallback, useEffect, useRef, useState } from 'react'
import { AdminHeader, AdminIcon, AdminSidebar } from './AdminLayout.jsx'
import {
  acceptAdminInvitation,
  createAdminInvitation,
  readInvitationToken,
  revokeAdminInvitation,
  validateAdminInvitation,
  validateAdminInvitationFields,
  validateInvitationRegistration,
} from '../../api/adminInvitations.js'
import { ApiRequestError } from '../../api/client.js'
import './AdminInvitations.css'

function formatExpiry(value) {
  const date = new Date(value)
  return Number.isFinite(date.getTime())
    ? new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' }).format(date)
    : 'Not available'
}

function requestErrorMessage(error, fallback) {
  if (error instanceof ApiRequestError && error.status === 429) {
    return 'Too many requests. Please wait a little while and try again.'
  }
  if (error instanceof ApiRequestError && error.status >= 400 && error.status < 500) {
    return error.message || fallback
  }
  return fallback
}

export function AdminInvitationsPage() {
  const [fullName, setFullName] = useState('')
  const [email, setEmail] = useState('')
  const [fieldError, setFieldError] = useState('')
  const [feedback, setFeedback] = useState(null)
  const [createdInvitation, setCreatedInvitation] = useState(null)
  const [creating, setCreating] = useState(false)
  const [revoking, setRevoking] = useState(false)
  const submitting = useRef(false)

  async function submit(event) {
    event.preventDefault()
    if (submitting.current) return
    const validationError = validateAdminInvitationFields({ fullName, email })
    setFieldError(validationError)
    setFeedback(null)
    if (validationError) return

    submitting.current = true
    setCreating(true)
    setCreatedInvitation(null)
    try {
      const result = await createAdminInvitation({
        fullName: fullName.trim(),
        email: email.trim(),
      })
      if (result?.message !== 'Admin invitation email sent.'
        || result.invitation?.id === undefined
        || typeof result.invitation.expiresAt !== 'string'
        || !Number.isFinite(new Date(result.invitation.expiresAt).getTime())) {
        setFeedback({ type: 'error', text: 'Carepoint returned an unexpected invitation response.' })
        return
      }
      setCreatedInvitation({
        id: String(result.invitation.id),
        expiresAt: result.invitation.expiresAt,
      })
      setFeedback({ type: 'success', text: result.message })
      setFullName('')
      setEmail('')
    } catch (error) {
      setFeedback({
        type: 'error',
        text: requestErrorMessage(error, 'Carepoint could not send the invitation. Please try again.'),
      })
    } finally {
      submitting.current = false
      setCreating(false)
    }
  }

  async function revoke() {
    if (!createdInvitation || revoking) return
    if (!window.confirm('Revoke this invitation? The recipient will no longer be able to use its link.')) return

    setRevoking(true)
    setFeedback(null)
    try {
      await revokeAdminInvitation(createdInvitation.id)
      setCreatedInvitation(current => current
        ? { ...current, revoked: true }
        : current)
      setFeedback({ type: 'success', text: 'Admin invitation revoked.' })
    } catch (error) {
      setFeedback({
        type: 'error',
        text: requestErrorMessage(error, 'Carepoint could not revoke the invitation. Please try again.'),
      })
    } finally {
      setRevoking(false)
    }
  }

  return <div className="patient-dashboard admin-dashboard admin-invitations-dashboard">
    <AdminHeader />
    <div className="patient-dashboard-shell">
      <AdminSidebar activeSection="invitations" />
      <main className="patient-dashboard-main">
        <div className="patient-dashboard-heading">
          <div>
            <span className="patient-overline">SUPER ADMINISTRATION</span>
            <h1>Admin invitations</h1>
            <p>Invite a new administrator to create an account. Public Admin registration is not available.</p>
          </div>
        </div>
        <section className="admin-invitation-card" aria-labelledby="create-invitation-heading">
          <div className="admin-invitation-card-heading">
            <span className="admin-invitation-icon"><AdminIcon name="users" /></span>
            <div>
              <h2 id="create-invitation-heading">Invite an administrator</h2>
              <p>The invitee must use the emailed link to create an account.</p>
            </div>
          </div>
          <form className="admin-invitation-form" onSubmit={submit} noValidate>
            <div className="admin-invitation-field">
              <label htmlFor="admin-invite-full-name">Full name</label>
              <input
                id="admin-invite-full-name"
                name="fullName"
                autoComplete="name"
                maxLength={200}
                value={fullName}
                onChange={event => {
                  setFullName(event.target.value)
                  setFieldError('')
                }}
                aria-invalid={Boolean(fieldError && !fieldError.includes('email'))}
                aria-describedby={fieldError && !fieldError.includes('email') ? 'admin-invitation-field-error' : undefined}
                required
              />
            </div>
            <div className="admin-invitation-field">
              <label htmlFor="admin-invite-email">Email address</label>
              <input
                id="admin-invite-email"
                name="email"
                type="email"
                inputMode="email"
                autoComplete="email"
                maxLength={254}
                value={email}
                onChange={event => {
                  setEmail(event.target.value)
                  setFieldError('')
                }}
                aria-invalid={Boolean(fieldError && fieldError.includes('email'))}
                aria-describedby={fieldError && fieldError.includes('email') ? 'admin-invitation-field-error' : undefined}
                required
              />
            </div>
            {fieldError && <p className="auth-error admin-invitation-field-error" id="admin-invitation-field-error" role="alert">{fieldError}</p>}
            {feedback && <p className={`auth-submit-${feedback.type === 'success' ? 'notice' : 'error'}`} role={feedback.type === 'error' ? 'alert' : 'status'}>{feedback.text}</p>}
            <button className="admin-invitation-button" type="submit" disabled={creating} aria-busy={creating}>
              {creating ? 'Sending invitation…' : 'Send invitation'}
            </button>
          </form>
        </section>

        {createdInvitation && <section className="admin-invitation-result" aria-labelledby="invitation-result-heading">
          <div>
            <span className="patient-overline">LATEST INVITATION RESULT</span>
            <h2 id="invitation-result-heading">Invitation email sent</h2>
            <p>Invitation ID: <strong>{createdInvitation.id}</strong></p>
            <p>Expires: <strong>{formatExpiry(createdInvitation.expiresAt)}</strong></p>
          </div>
          {createdInvitation.revoked
            ? <span className="admin-invitation-revoked">Revoked</span>
            : <button className="admin-invitation-revoke" type="button" onClick={revoke} disabled={revoking} aria-busy={revoking}>
              {revoking ? 'Revoking…' : 'Revoke invitation'}
            </button>}
        </section>}
        <p className="admin-invitation-list-note">Invitation history is not available here. This page shows only the invitation returned by your latest successful request.</p>
      </main>
    </div>
  </div>
}

function InvitationField({ id, label, value, onChange, autoComplete, error, hint }) {
  return <div className="auth-field-wrap">
    <label className="auth-label" htmlFor={id}>{label}</label>
    <div className={`auth-input-shell${error ? ' has-error' : ''}`}>
      <input
        id={id}
        name={id}
        type="password"
        autoComplete={autoComplete}
        value={value}
        onChange={onChange}
        aria-invalid={Boolean(error)}
        aria-describedby={error ? `${id}-error` : hint ? `${id}-hint` : undefined}
        required
      />
    </div>
    {error && <span className="auth-error" id={`${id}-error`} role="alert">{error}</span>}
    {hint && !error && <span className="auth-hint" id={`${id}-hint`}>{hint}</span>}
  </div>
}

export function AdminInvitationAcceptancePage() {
  const [token, setToken] = useState(() => readInvitationToken(window.location).token)
  const [invitation, setInvitation] = useState(null)
  const [status, setStatus] = useState(() => readInvitationToken(window.location).token ? 'loading' : 'invalid')
  const [password, setPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [passwordError, setPasswordError] = useState('')
  const [submitError, setSubmitError] = useState('')
  const [accepting, setAccepting] = useState(false)
  const [success, setSuccess] = useState(false)
  const submitting = useRef(false)

  const checkInvitation = useCallback(async (currentToken, isActive = () => true) => {
    try {
      const result = await validateAdminInvitation(currentToken)
      if (!isActive()) return
      if (result?.valid === true
        && result.invitee
        && typeof result.invitee.firstName === 'string'
        && typeof result.invitee.lastName === 'string'
        && typeof result.invitee.email === 'string'
        && typeof result.expiresAt === 'string') {
        setInvitation(result)
        setStatus('valid')
      } else {
        setStatus(result?.status === 'expired' ? 'expired' : 'invalid')
      }
    } catch (error) {
      if (!isActive()) return
      setSubmitError(requestErrorMessage(error, 'Carepoint could not verify this invitation. Try again later.'))
      setStatus('error')
    }
  }, [])

  useEffect(() => {
    let active = true
    // StrictMode (dev) runs this effect mount → cleanup → remount. The first
    // pass already scrubbed the token from the URL, so the remount falls back
    // to the token captured in component state (`token`); otherwise the only
    // live mount would never validate and the page would remain on
    // "Checking your invitation…" while the first response is discarded.
    const { token: urlToken, cleanUrl } = readInvitationToken(window.location)
    if (cleanUrl !== `${window.location.pathname}${window.location.search}${window.location.hash}`) {
      window.history.replaceState(window.history.state, '', cleanUrl)
    }
    const currentToken = urlToken || token
    if (!currentToken) return () => { active = false }

    void Promise.resolve().then(() => checkInvitation(currentToken, () => active))

    return () => { active = false }
  }, [checkInvitation, token])

  async function retryValidation() {
    if (!token) return
    setSubmitError('')
    setStatus('loading')
    await checkInvitation(token)
  }

  async function submit(event) {
    event.preventDefault()
    if (submitting.current || !token || status !== 'valid') return
    const error = validateInvitationRegistration({ password, confirmPassword })
    setPasswordError(error)
    setSubmitError('')
    if (error) return

    submitting.current = true
    setAccepting(true)
    try {
      await acceptAdminInvitation({ token, password })
      setToken('')
      setPassword('')
      setConfirmPassword('')
      setSuccess(true)
      setStatus('accepted')
    } catch (requestError) {
      if (requestError instanceof ApiRequestError
        && requestError.status === 400
        && requestError.payload?.code === 'admin_invitation_invalid') {
        setToken('')
        setInvitation(null)
        setStatus('invalid')
        return
      }
      setSubmitError(requestErrorMessage(
        requestError,
        'Carepoint could not complete registration. Please try again.',
      ))
    } finally {
      submitting.current = false
      setAccepting(false)
    }
  }

  const statusContent = status === 'loading'
    ? <p className="auth-submit-notice" role="status">Checking your invitation…</p>
    : status === 'expired'
      ? <p className="auth-submit-error" role="alert">This invitation has expired. Ask the Super Admin to send a new invitation.</p>
      : status === 'invalid'
        ? <p className="auth-submit-error" role="alert">This invitation is invalid, revoked, or has already been used.</p>
        : status === 'error'
          ? <p className="auth-submit-error" role="alert">{submitError}</p>
          : null

  return <div className="auth-page admin-invitation-acceptance-page">
    <header className="auth-header">
      <a className="wordmark auth-wordmark" href="/" aria-label="Carepoint home"><span className="mark">+</span>Carepoint</a>
      <a className="auth-home-link" href="/admin/login">Administrator sign in</a>
    </header>
    <div className="auth-layout">
      <aside className="auth-aside">
        <span className="eyebrow light">CAREPOINT ADMINISTRATION</span>
        <h1>One invitation.<br />A secure start.</h1>
        <p>Your invitation link confirms the email address authorized to create this administrator account.</p>
        <div className="auth-aside-note"><span><AdminIcon name="shield" /></span><div><b>Email OTP sign-in</b><small>Every administrator session requires a one-time email code</small></div></div>
        <span className="auth-aside-mark" aria-hidden="true">+</span>
      </aside>
      <section className="auth-content">
        <div className="auth-form-heading">
          <span className="eyebrow">INVITED ADMINISTRATOR</span>
          <h2>{success ? 'Account created' : 'Complete your account'}</h2>
          <p>{success ? 'Your Admin account is ready. Sign in to verify your email with a one-time code.' : 'Set a password to finish creating your Carepoint administrator account.'}</p>
        </div>
        {statusContent}
        {status === 'valid' && invitation && !success && <>
          <div className="admin-invitation-identity" aria-live="polite">
            <strong>{invitation.invitee.firstName} {invitation.invitee.lastName}</strong>
            <span>{invitation.invitee.email}</span>
            <small>Invitation expires {formatExpiry(invitation.expiresAt)}</small>
          </div>
          <form className="auth-form" onSubmit={submit} noValidate>
            <InvitationField
              id="admin-invite-password"
              label="Password"
              value={password}
              onChange={event => {
                setPassword(event.target.value)
                setPasswordError('')
              }}
              autoComplete="new-password"
              hint="At least 8 characters with uppercase, lowercase, a number, and a special character."
              error={passwordError}
            />
            <InvitationField
              id="admin-invite-confirm-password"
              label="Confirm password"
              value={confirmPassword}
              onChange={event => {
                setConfirmPassword(event.target.value)
                setPasswordError('')
              }}
              autoComplete="new-password"
            />
            {submitError && <p className="auth-submit-error" role="alert">{submitError}</p>}
            <button className="auth-submit" type="submit" disabled={accepting} aria-busy={accepting}>
              {accepting ? <><span className="auth-spinner" />Creating account…</> : 'Create Admin account'}
            </button>
          </form>
        </>}
        {success && <div className="auth-verification-success">
          <p role="status">Registration complete. No session has been created; sign in to complete email OTP verification.</p>
          <a className="auth-submit" href="/admin/login">Continue to Admin sign in</a>
        </div>}
        {status === 'error' && <button className="admin-invitation-retry" type="button" onClick={retryValidation}>Try again</button>}
      </section>
    </div>
    <footer className="auth-legal"><span>© {new Date().getFullYear()} Carepoint</span><span>Care starts with a conversation.</span></footer>
  </div>
}
