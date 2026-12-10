import { useCallback, useRef, useState } from 'react'
import { apiPost, ApiRequestError } from '../../api/client.js'
import { useAuth } from '../../context/AuthContext.jsx'

const EmailIcon = () => <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><rect x="3" y="5" width="18" height="14" rx="2" /><path d="m3 7 9 6 9-6" /></svg>
const LockIcon = () => <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><rect x="4" y="10" width="16" height="11" rx="2" /><path d="M8 10V7a4 4 0 1 1 8 0v3" /></svg>
const EyeIcon = ({ hidden }) => <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{hidden ? <><path d="m3 3 18 18M10.6 10.6a2 2 0 0 0 2.8 2.8" /><path d="M9.9 5.2A10.8 10.8 0 0 1 12 5c5.2 0 8.8 4.2 10 7-.4 1-1.3 2.2-2.5 3.3M6.2 6.2C3.9 7.7 2.5 10 2 12c1.2 2.8 4.8 7 10 7 1.1 0 2.1-.2 3-.6" /></> : <><path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12Z" /><circle cx="12" cy="12" r="3" /></>}</svg>
const ArrowIcon = () => <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M5 12h14M13 6l6 6-6 6" /></svg>

const validateEmail = value => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value.trim())

function EmailField({ id, label = 'Email', value, onChange, error }) {
  return <div className="auth-field-wrap">
    <label className="auth-label" htmlFor={id}>{label}</label>
    <div className={`auth-input-shell${error ? ' has-error' : ''}`}>
      <span className="auth-input-icon"><EmailIcon /></span>
      <input id={id} name={id} type="email" inputMode="email" autoComplete="email" value={value} onChange={onChange} aria-invalid={Boolean(error)} aria-describedby={error ? `${id}-error` : undefined} placeholder="you@example.com" />
    </div>
    {error && <span className="auth-error" id={`${id}-error`} role="alert">{error}</span>}
  </div>
}

function PasswordField({ id, label = 'Password', value, onChange, error, showPassword, onToggle }) {
  return <div className="auth-field-wrap">
    <label className="auth-label" htmlFor={id}>{label}</label>
    <div className={`auth-input-shell${error ? ' has-error' : ''}`}>
      <span className="auth-input-icon"><LockIcon /></span>
      <input id={id} name={id} type={showPassword ? 'text' : 'password'} value={value} onChange={onChange} autoComplete="current-password" aria-invalid={Boolean(error)} aria-describedby={error ? `${id}-error` : undefined} placeholder="Enter your password" />
      <button className="auth-visibility" type="button" onClick={onToggle} aria-label={`${showPassword ? 'Hide' : 'Show'} ${label.toLowerCase()}`}><EyeIcon hidden={showPassword} /></button>
    </div>
    {error && <span className="auth-error" id={`${id}-error`} role="alert">{error}</span>}
  </div>
}

export function DoctorLoginPage() {
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [remember, setRemember] = useState(false)
  const [showPassword, setShowPassword] = useState(false)
  const [errors, setErrors] = useState({})
  const [loading, setLoading] = useState(false)
  const [submitError, setSubmitError] = useState('')
  const submittingRef = useRef(false)
  const { getPostLoginDestination } = useAuth()

  const submit = useCallback(async event => {
    event.preventDefault()
    if (submittingRef.current) return
    const nextErrors = {}
    if (!email.trim()) nextErrors.email = 'Enter your email address.'
    if (!validateEmail(email.trim())) nextErrors.email = 'Enter a valid email address.'
    if (!password.trim()) nextErrors.password = 'Enter your password.'
    setErrors(nextErrors)
    setSubmitError('')
    if (Object.keys(nextErrors).length) return
    submittingRef.current = true
    setLoading(true)
    try {
      const result = await apiPost('/api/doctor/auth/login', {
        email: email.trim(),
        password,
        rememberMe: remember === true,
      })
      if (!result || !result.user || result.user.role !== 'DOCTOR') {
        throw new Error('Invalid doctor credentials.')
      }
      // The backend sets the secure session cookie on the login response.
      // Reload into the validated Doctor destination (or the Doctor dashboard)
      // so the session is restored from that cookie.
      window.location.replace(getPostLoginDestination('DOCTOR'))
    } catch (error) {
      submittingRef.current = false
      setLoading(false)
      if (error instanceof ApiRequestError && error.status === 401) {
        setSubmitError('Email or password is incorrect. Verify your email before signing in.')
      } else if (error instanceof ApiRequestError && error.status === 429) {
        setSubmitError(`Too many sign-in attempts. Try again${error.retryAfterSeconds ? ` in ${error.retryAfterSeconds} seconds` : ' later'}.`)
      } else {
        setSubmitError('Carepoint could not sign you in right now. Please try again later.')
      }
    }
  }, [email, password, remember, getPostLoginDestination])

  return <div className="auth-page">
    <header className="auth-header">
      <a className="wordmark auth-wordmark" href="/" aria-label="Carepoint home"><span className="mark">+</span>Carepoint</a>
      <a className="auth-home-link" href="/">Back to home page <ArrowIcon /></a>
    </header>
    <div className="auth-layout">
      <aside className="auth-aside">
        <span className="eyebrow light">CAREPOINT DOCTOR PORTAL</span>
        <h1>Doctor Sign In</h1>
        <p>Sign in to access your doctor workspace, appointments, and schedule.</p>
        <div className="auth-aside-note"><span><LockIcon /></span><div><b>Doctor access only</b><small>Patient and administrator accounts use their own sign-in pages.</small></div></div>
        <span className="auth-aside-mark" aria-hidden="true">+</span>
      </aside>
      <section className="auth-content">
        <div className="auth-form-heading">
          <span className="eyebrow">DOCTOR SIGN IN</span>
          <h2>Welcome back</h2>
          <p>Enter your verified doctor email and password to continue.</p>
        </div>
        <form className="auth-form" onSubmit={submit} noValidate>
          <EmailField id="doctor-login-email" label="Email" value={email} onChange={event => { setEmail(event.target.value); setErrors({}) }} error={errors.email} />
          <PasswordField id="doctor-login-password" label="Password" value={password} onChange={event => { setPassword(event.target.value); setErrors({}) }} error={errors.password} showPassword={showPassword} onToggle={() => setShowPassword(value => !value)} />
          <div className="auth-form-options"><label className="auth-check"><input type="checkbox" checked={remember} onChange={event => setRemember(event.target.checked)} /><span className="auth-checkmark" />Remember me</label><a href="/forgot-password">Forgot password?</a></div>
          {submitError && <div className="auth-submit-error" role="alert">{submitError}</div>}
          <button className="auth-submit" type="submit" disabled={loading} aria-busy={loading}>{loading ? <><span className="auth-spinner" />Signing in…</> : <>Doctor Sign In <ArrowIcon /></>}</button>
        </form>
        <div className="auth-form-footer">
          Not a doctor? <a href="/login">Patient sign in</a>{' | '}<a href="/admin/login">Admin sign in</a>
        </div>
      </section>
    </div>
    <footer className="auth-legal"><span>© {new Date().getFullYear()} Carepoint</span><span>Care starts with a conversation.</span></footer>
  </div>
}
