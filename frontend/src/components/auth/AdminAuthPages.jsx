import { useEffect, useRef, useState } from 'react'
import { useAuth } from '../../context/AuthContext.jsx'
import './AuthPages.css'

const EmailIcon = () => <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><rect x="3" y="5" width="18" height="14" rx="2" /><path d="m3 7 9 6 9-6" /></svg>
const LockIcon = () => <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><rect x="4" y="10" width="16" height="11" rx="2" /><path d="M8 10V7a4 4 0 1 1 8 0v3" /></svg>
const ShieldIcon = () => <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M12 3 5 6v5c0 4.5 3 8.3 7 10 4-1.7 7-5.5 7-10V6l-7-3Z" /><path d="m9 12 2 2 4-4" /></svg>
const EyeIcon = ({ hidden }) => <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{hidden ? <><path d="m3 3 18 18M10.6 10.6a2 2 0 0 0 2.8 2.8" /><path d="M9.9 5.2A10.8 10.8 0 0 1 12 5c5.2 0 8.8 4.2 10 7-.4 1-1.3 2.2-2.5 3.3M6.2 6.2C3.9 7.7 2.5 10 2 12c1.2 2.8 4.8 7 10 7 1.1 0 2.1-.2 3-.6" /></> : <><path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12Z" /><circle cx="12" cy="12" r="3" /></>}</svg>
const ArrowIcon = () => <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M5 12h14M13 6l6 6-6 6" /></svg>

function AdminAuthFrame({ eyebrow, title, description, children, footer }) {
  return <div className="auth-page">
    <header className="auth-header"><a className="wordmark auth-wordmark" href="/" aria-label="Carepoint home"><span className="mark">+</span>Carepoint</a><a className="auth-home-link" href="/">Back to home page <ArrowIcon /></a></header>
    <div className="auth-layout">
      <aside className="auth-aside"><span className="eyebrow light">CAREPOINT ADMINISTRATION</span><h1>Protected access<br />for care teams.</h1><p>Administrator accounts use a password and a one-time email code to keep patient and clinical operations secure.</p><div className="auth-aside-note"><span><ShieldIcon /></span><div><b>Two-step verification</b><small>Every administrator session requires a verified email code</small></div></div><span className="auth-aside-mark" aria-hidden="true">+</span></aside>
      <section className="auth-content"><div className="auth-form-heading"><span className="eyebrow">{eyebrow}</span><h2>{title}</h2><p>{description}</p></div>{children}{footer && <div className="auth-form-footer">{footer}</div>}</section>
    </div>
    <footer className="auth-legal"><span>© {new Date().getFullYear()} Carepoint</span><span>Care starts with a conversation.</span></footer>
  </div>
}

function AdminEmailField({ value, onChange, error }) {
  return <div className="auth-field-wrap">
    <label className="auth-label" htmlFor="admin-email">Administrator email</label>
    <div className={`auth-input-shell${error ? ' has-error' : ''}`}>
      <span className="auth-input-icon"><EmailIcon /></span>
      <input id="admin-email" name="email" type="email" inputMode="email" autoComplete="username" value={value} onChange={onChange} aria-invalid={Boolean(error)} aria-describedby={error ? 'admin-email-error' : undefined} placeholder="admin@example.com" />
    </div>
    {error && <span className="auth-error" id="admin-email-error" role="alert">{error}</span>}
  </div>
}

function AdminPasswordField({ value, onChange, error, showPassword, onToggle }) {
  return <div className="auth-field-wrap">
    <label className="auth-label" htmlFor="admin-password">Password</label>
    <div className={`auth-input-shell${error ? ' has-error' : ''}`}>
      <span className="auth-input-icon"><LockIcon /></span>
      <input id="admin-password" name="password" type={showPassword ? 'text' : 'password'} value={value} onChange={onChange} autoComplete="current-password" aria-invalid={Boolean(error)} aria-describedby={error ? 'admin-password-error' : undefined} placeholder="Enter your password" />
      <button className="auth-visibility" type="button" onClick={onToggle} aria-label={`${showPassword ? 'Hide' : 'Show'} password`}><EyeIcon hidden={showPassword} /></button>
    </div>
    {error && <span className="auth-error" id="admin-password-error" role="alert">{error}</span>}
  </div>
}

export function AdminLoginPage() {
  const [step, setStep] = useState('credentials')
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [showPassword, setShowPassword] = useState(false)
  const [challenge, setChallenge] = useState('')
  const [codeLength, setCodeLength] = useState(6)
  const [code, setCode] = useState('')
  const [fieldErrors, setFieldErrors] = useState({})
  const [notice, setNotice] = useState('')
  const [loading, setLoading] = useState(false)
  const [resending, setResending] = useState(false)
  const [resendCooldown, setResendCooldown] = useState(0)
  const submittingRef = useRef(false)
  const codeInputRef = useRef(null)
  const {
    adminLogin,
    adminVerifyTwoFactor,
    adminResendTwoFactor,
    error: authError,
    setError,
    getPostLoginDestination,
  } = useAuth()

  useEffect(() => {
    if (!resendCooldown) return undefined
    const timer = window.setTimeout(() => setResendCooldown(value => Math.max(0, value - 1)), 1000)
    return () => window.clearTimeout(timer)
  }, [resendCooldown])

  useEffect(() => {
    if (step === 'verification') codeInputRef.current?.focus()
  }, [step])

  const startOver = () => {
    setStep('credentials')
    setChallenge('')
    setCode('')
    setPassword('')
    setNotice('')
    setFieldErrors({})
    setResendCooldown(0)
    setError('')
  }

  const submitCredentials = async event => {
    event.preventDefault()
    if (submittingRef.current) return
    setError('')
    const nextErrors = {}
    if (!email.trim()) nextErrors.email = 'Enter your administrator email address.'
    if (!password) nextErrors.password = 'Enter your password.'
    setFieldErrors(nextErrors)
    if (Object.keys(nextErrors).length) return

    submittingRef.current = true
    setLoading(true)
    setError('')
    setNotice('')
    try {
      const result = await adminLogin(email, password)
      if (!result.success) return
      setPassword('')
      setChallenge(result.challenge)
      setCodeLength(Number.isInteger(result.codeLength) && result.codeLength >= 6 && result.codeLength <= 10 ? result.codeLength : 6)
      setCode('')
      setResendCooldown(60)
      setNotice(result.message || 'Enter the verification code sent to your email.')
      setStep('verification')
    } finally {
      submittingRef.current = false
      setLoading(false)
    }
  }

  const submitCode = async event => {
    event.preventDefault()
    if (submittingRef.current) return
    if (!new RegExp(`^\\d{${codeLength}}$`).test(code)) {
      setError(`Enter the complete ${codeLength}-digit verification code.`)
      return
    }

    submittingRef.current = true
    setLoading(true)
    setError('')
    setNotice('')
    let signedIn = false
    try {
      const result = await adminVerifyTwoFactor({ challenge, code })
      if (!result.success) return
      signedIn = true
      window.location.replace(getPostLoginDestination(result.user.role))
    } finally {
      submittingRef.current = false
      if (!signedIn) setLoading(false)
    }
  }

  const resend = async () => {
    if (resending || resendCooldown > 0) return
    setResending(true)
    setError('')
    setNotice('')
    try {
      const result = await adminResendTwoFactor(challenge)
      if (!result.success) {
        if (result.retryAfterSeconds) setResendCooldown(result.retryAfterSeconds)
        return
      }
      setChallenge(result.challenge)
      setCodeLength(Number.isInteger(result.codeLength) && result.codeLength >= 6 && result.codeLength <= 10 ? result.codeLength : codeLength)
      setCode('')
      setResendCooldown(60)
      setNotice(result.message || 'A new verification code has been sent to your email.')
      codeInputRef.current?.focus()
    } finally {
      setResending(false)
    }
  }

  if (step === 'verification') {
    return <AdminAuthFrame
      eyebrow="TWO-STEP VERIFICATION"
      title="Check your email"
      description={`Enter the ${codeLength}-digit verification code sent to your administrator email.`}
      footer={<>Wrong account? <button className="auth-resend-button" type="button" onClick={startOver} disabled={loading || resending}>Start over</button></>}
    >
      <form className="auth-form" onSubmit={submitCode} noValidate>
        <p className="auth-verification-destination">Verification code for <strong>{email.trim()}</strong></p>
        <div className="auth-field-wrap">
          <label className="auth-label" htmlFor="admin-verification-code">Verification code</label>
          <div className={`auth-input-shell${authError ? ' has-error' : ''}`}>
            <span className="auth-input-icon"><ShieldIcon /></span>
            <input
              ref={codeInputRef}
              id="admin-verification-code"
              name="code"
              type="text"
              inputMode="numeric"
              pattern="[0-9]*"
              autoComplete="one-time-code"
              maxLength={codeLength}
              value={code}
              onChange={event => { setCode(event.target.value.replace(/\D/g, '').slice(0, codeLength)); if (authError) setError('') }}
              aria-invalid={Boolean(authError)}
              aria-describedby={authError ? 'admin-verification-error' : 'admin-verification-hint'}
              placeholder={'0'.repeat(codeLength)}
              disabled={loading}
            />
          </div>
          <span className="auth-hint" id="admin-verification-hint">The code expires in 10 minutes and can be used once.</span>
        </div>
        {authError && <div className="auth-submit-error" id="admin-verification-error" role="alert">{authError}</div>}
        {notice && <div className="auth-submit-notice" role="status">{notice}</div>}
        <button className="auth-submit" type="submit" disabled={loading || resending || code.length !== codeLength} aria-busy={loading}>{loading ? <><span className="auth-spinner" />Verifying…</> : <>Verify and sign in <ArrowIcon /></>}</button>
        <div className="auth-resend-row">
          <span>{resendCooldown > 0 ? `You can request another code in ${resendCooldown}s` : 'Didn’t receive a code?'}</span>
          <button type="button" className="auth-resend-button" onClick={resend} disabled={resending || loading || resendCooldown > 0}>{resending ? 'Sending…' : 'Resend code'}</button>
        </div>
        <p className="auth-security-note"><ShieldIcon /> Administrator sessions are created only after this code is verified.</p>
      </form>
    </AdminAuthFrame>
  }

  return <AdminAuthFrame
    eyebrow="ADMINISTRATOR ACCESS"
    title="Administrator sign in"
    description="Use your administrator account. Carepoint will email a one-time verification code before creating your session."
    footer={<>Looking for patient care? <a href="/login">Patient sign in <ArrowIcon /></a></>}
  >
    <form className="auth-form" onSubmit={submitCredentials} noValidate>
      <AdminEmailField value={email} onChange={event => { setEmail(event.target.value); setFieldErrors(current => ({ ...current, email: '' })); if (authError) setError('') }} error={fieldErrors.email} />
      <AdminPasswordField value={password} onChange={event => { setPassword(event.target.value); setFieldErrors(current => ({ ...current, password: '' })); if (authError) setError('') }} error={fieldErrors.password} showPassword={showPassword} onToggle={() => setShowPassword(value => !value)} />
      {authError && <div className="auth-submit-error" role="alert">{authError}</div>}
      <button className="auth-submit" type="submit" disabled={loading} aria-busy={loading}>{loading ? <><span className="auth-spinner" />Checking credentials…</> : <>Continue to verification <ArrowIcon /></>}</button>
      <p className="auth-security-note"><ShieldIcon /> A correct password alone never creates an administrator session.</p>
    </form>
  </AdminAuthFrame>
}
