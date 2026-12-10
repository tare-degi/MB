import { useCallback, useLayoutEffect, useRef, useState } from 'react'
import { ApiRequestError } from '../../api/client.js'
import {
  acceptDoctorInvitation,
  readDoctorInvitationToken,
  validateDoctorInvitation,
  validateDoctorInvitationRegistration,
} from '../../api/doctorInvitations.js'

function formatExpiry(value) {
  const date = new Date(value)
  return Number.isFinite(date.getTime())
    ? new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' }).format(date)
    : 'Not available'
}

function PasswordField({ id, label, value, onChange, visible, onToggle, hint, error }) {
  return <div className="auth-field-wrap">
    <label className="auth-label" htmlFor={id}>{label}</label>
    <div className={`auth-input-shell${error ? ' has-error' : ''}`}>
      <input
        id={id}
        name={id}
        type={visible ? 'text' : 'password'}
        autoComplete="new-password"
        value={value}
        onChange={onChange}
        aria-invalid={Boolean(error)}
        aria-describedby={error ? `${id}-error` : hint ? `${id}-hint` : undefined}
        required
      />
      <button
        className="auth-visibility"
        type="button"
        onClick={onToggle}
        aria-label={`${visible ? 'Hide' : 'Show'} ${label.toLowerCase()}`}
        aria-pressed={visible}
      >
        {visible ? 'Hide' : 'Show'}
      </button>
    </div>
    {error && <span className="auth-error" id={`${id}-error`} role="alert">{error}</span>}
    {hint && !error && <span className="auth-hint" id={`${id}-hint`}>{hint}</span>}
  </div>
}

function acceptanceErrorMessage(error) {
  if (error instanceof ApiRequestError && error.status === 429) {
    return 'Too many attempts. Please wait a little while before trying again.'
  }
  if (error instanceof ApiRequestError && error.status === 409) {
    return 'An account already exists for this invitation. Contact Carepoint support for help.'
  }
  if (error instanceof ApiRequestError && error.status >= 400 && error.status < 500) {
    return 'The invitation could not be accepted. Check the invitation and password, then try again.'
  }
  return 'Carepoint could not complete registration right now. Please try again later.'
}

export function DoctorInvitationAcceptancePage() {
  const [token, setToken] = useState(() => readDoctorInvitationToken(window.location).token)
  const [invitation, setInvitation] = useState(null)
  const [status, setStatus] = useState(() => readDoctorInvitationToken(window.location).token ? 'loading' : 'invalid')
  const [password, setPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [showPassword, setShowPassword] = useState(false)
  const [passwordError, setPasswordError] = useState('')
  const [submitError, setSubmitError] = useState('')
  const [success, setSuccess] = useState(false)
  const [accepting, setAccepting] = useState(false)
  const submitting = useRef(false)

  const checkInvitation = useCallback(async (currentToken, isActive = () => true) => {
    try {
      const result = await validateDoctorInvitation(currentToken)
      if (!isActive()) return
      if (result?.valid === true
        && result.invitee
        && typeof result.invitee.firstName === 'string'
        && typeof result.invitee.lastName === 'string'
        && typeof result.invitee.email === 'string'
        && typeof result.expiresAt === 'string'
        && Number.isFinite(new Date(result.expiresAt).getTime())) {
        setInvitation(result)
        setStatus('valid')
      } else {
        setStatus('invalid')
      }
    } catch (error) {
      if (!isActive()) return
      setSubmitError(error instanceof ApiRequestError && error.status === 429
        ? 'Too many requests. Please wait a little while and try again.'
        : 'Carepoint could not verify this invitation. Please try again later.')
      setStatus('error')
    }
  }, [])

  useLayoutEffect(() => {
    let active = true
    // StrictMode (dev) runs this effect mount → cleanup → remount. The first
    // pass already scrubbed the token from the URL, so the remount falls back
    // to the token captured in component state (`token`); otherwise the only
    // live mount would never validate and the page would remain on
    // "Checking your invitation…" while the first response is discarded.
    const { token: urlToken, cleanUrl } = readDoctorInvitationToken(window.location)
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

    const validationError = validateDoctorInvitationRegistration({ password, confirmPassword })
    setPasswordError(validationError)
    setSubmitError('')
    if (validationError) return

    submitting.current = true
    setAccepting(true)
    try {
      const result = await acceptDoctorInvitation({ token, password })
      if (result?.user?.role !== 'DOCTOR' || result?.profile?.approvalStatus !== 'pending') {
        setSubmitError('Carepoint returned an unexpected registration response. Please contact support.')
        return
      }
      setToken('')
      setPassword('')
      setConfirmPassword('')
      setSuccess(true)
      setStatus('accepted')
      window.location.replace('/doctor')
    } catch (error) {
      if (error instanceof ApiRequestError && error.status === 409) {
        window.location.replace('/doctor/login')
        return
      }
      if (error instanceof ApiRequestError && error.status === 400
        && error.payload?.valid === false) {
        setToken('')
        setInvitation(null)
        setStatus('invalid')
        return
      }
      if (error instanceof ApiRequestError && error.status === 400
        && Array.isArray(error.payload?.validationErrors)) {
        setPasswordError(error.payload.validationErrors.join(' '))
        return
      }
      setSubmitError(acceptanceErrorMessage(error))
    } finally {
      submitting.current = false
      setAccepting(false)
    }
  }

  const statusContent = status === 'loading'
    ? <p className="auth-submit-notice" role="status"><span className="auth-spinner" />Checking your invitation…</p>
    : status === 'invalid'
      ? <p className="auth-submit-error" role="alert">This invitation is invalid, expired, revoked, or has already been used. Ask the inviting Admin for help.</p>
      : status === 'error'
        ? <p className="auth-submit-error" role="alert">{submitError}</p>
        : null

  return <div className="auth-page doctor-invitation-acceptance-page">
    <header className="auth-header">
      <a className="wordmark auth-wordmark" href="/" aria-label="Carepoint home"><span className="mark">+</span>Carepoint</a>
      <a className="auth-home-link" href="/">Back to Carepoint</a>
    </header>
    <div className="auth-layout">
      <aside className="auth-aside">
        <span className="eyebrow light">CAREPOINT DOCTOR INVITATION</span>
        <h1>A trusted start<br />to better care.</h1>
        <p>Complete your invited account setup. Your professional profile will still require administrator approval.</p>
        <div className="auth-aside-note"><span aria-hidden="true">+</span><div><b>Professional review</b><small>Approval is required before public bookings</small></div></div>
        <span className="auth-aside-mark" aria-hidden="true">+</span>
      </aside>
      <section className="auth-content">
        <div className="auth-form-heading">
          <span className="eyebrow">INVITED DOCTOR</span>
          <h2>{success ? 'Account created' : 'Complete your account'}</h2>
          <p>{success
            ? 'Your account is ready. Your professional profile is waiting for administrator review.'
            : 'Confirm your invitation and set a secure password to finish registration.'}</p>
        </div>
        {statusContent}
        {status === 'valid' && invitation && !success && <>
          <div className="doctor-invitation-identity" aria-live="polite">
            <strong>{invitation.invitee.firstName} {invitation.invitee.lastName}</strong>
            <span>{invitation.invitee.email}</span>
            <small>Invitation expires {formatExpiry(invitation.expiresAt)}</small>
          </div>
          <form className="auth-form" onSubmit={submit} noValidate>
            <PasswordField
              id="doctor-invite-password"
              label="Password"
              value={password}
              onChange={event => {
                setPassword(event.target.value)
                setPasswordError('')
              }}
              visible={showPassword}
              onToggle={() => setShowPassword(value => !value)}
              hint="At least 8 characters with uppercase, lowercase, a number, and a special character."
              error={passwordError}
            />
            <PasswordField
              id="doctor-invite-confirm-password"
              label="Confirm password"
              value={confirmPassword}
              onChange={event => {
                setConfirmPassword(event.target.value)
                setPasswordError('')
              }}
              visible={showPassword}
              onToggle={() => setShowPassword(value => !value)}
            />
            {submitError && <p className="auth-submit-error" role="alert">{submitError}</p>}
            <button className="auth-submit" type="submit" disabled={accepting} aria-busy={accepting}>
              {accepting ? <><span className="auth-spinner" />Creating account…</> : 'Create Doctor account'}
            </button>
          </form>
        </>}
        {success && <div className="auth-verification-success" aria-live="polite">
          <p role="status">Your Doctor account has been created and this invitation verified your email address.</p>
          <p role="status">Your professional profile is pending administrator approval. You will not appear as an active, bookable Doctor in the public directory until an administrator approves it.</p>
          <p role="status">Your Doctor account has been created and you are now signed in.</p>
        </div>}
        {status === 'error' && <button className="admin-invitation-retry" type="button" onClick={retryValidation}>Try again</button>}
      </section>
    </div>
    <footer className="auth-legal"><span>© {new Date().getFullYear()} Carepoint</span><span>Care starts with a conversation.</span></footer>
  </div>
}

export default DoctorInvitationAcceptancePage
