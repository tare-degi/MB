import { useEffect, useRef, useState } from 'react'
import SelectDropdown from '../common/SelectDropdown.jsx'
import { useAuth } from '../../context/AuthContext.jsx'
import { apiPost, ApiRequestError } from '../../api/client.js'
import { readResetToken, requestPasswordReset, submitPasswordReset } from '../../auth/passwordResetApi.js'
import './AuthPages.css'

const PhoneIcon = () => <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><rect x="5" y="2.5" width="14" height="19" rx="2.5" /><path d="M10 18.5h4" /></svg>
const EmailIcon = () => <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><rect x="3" y="5" width="18" height="14" rx="2" /><path d="m3 7 9 6 9-6" /></svg>
const LockIcon = () => <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><rect x="4" y="10" width="16" height="11" rx="2" /><path d="M8 10V7a4 4 0 1 1 8 0v3" /></svg>
const EyeIcon = ({ hidden }) => <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{hidden ? <><path d="m3 3 18 18M10.6 10.6a2 2 0 0 0 2.8 2.8" /><path d="M9.9 5.2A10.8 10.8 0 0 1 12 5c5.2 0 8.8 4.2 10 7-.4 1-1.3 2.2-2.5 3.3M6.2 6.2C3.9 7.7 2.5 10 2 12c1.2 2.8 4.8 7 10 7 1.1 0 2.1-.2 3-.6" /></> : <><path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12Z" /><circle cx="12" cy="12" r="3" /></>}</svg>
const ArrowIcon = () => <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M5 12h14M13 6l6 6-6 6" /></svg>

const genderOptions = ['Male', 'Female']
const VERIFICATION_EMAIL_STORAGE_KEY = 'carepoint-verification-email'
const validateEmail = value => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value.trim())
const validatePhone = value => {
  const digits = value.replace(/\D/g, '')
  return /^\+?[\d\s().-]+$/.test(value.trim()) && digits.length >= 7 && digits.length <= 15
}
function AuthFrame({ eyebrow, title, description, children, footer }) {
  return <div className="auth-page">
    <header className="auth-header"><a className="wordmark auth-wordmark" href="/" aria-label="Carepoint home"><span className="mark">+</span>Carepoint</a><a className="auth-home-link" href="/">Back to home page <ArrowIcon /></a></header>
    <div className="auth-layout">
      <aside className="auth-aside"><span className="eyebrow light">CARE THAT STARTS WITH YOU</span><h1>Your health,<br />in good hands.</h1><p>Connect with trusted healthcare professionals and make your next step feel simple.</p><div className="auth-aside-note"><span><LockIcon /></span><div><b>Your care, protected</b><small>Private access to your healthcare journey</small></div></div><span className="auth-aside-mark" aria-hidden="true">+</span></aside>
      <section className="auth-content"><div className="auth-form-heading"><span className="eyebrow">{eyebrow}</span><h2>{title}</h2><p>{description}</p></div>{children}{footer && <div className="auth-form-footer">{footer}</div>}</section>
    </div>
    <footer className="auth-legal"><span>© {new Date().getFullYear()} Carepoint</span><span>Care starts with a conversation.</span></footer>
  </div>
}

function PasswordField({ id, label = 'Password', value, onChange, error, autoComplete = 'current-password', showPassword, onToggle, hint }) {
  return <div className="auth-field-wrap">
    <label className="auth-label" htmlFor={id}>{label}</label>
    <div className={`auth-input-shell${error ? ' has-error' : ''}`}>
      <span className="auth-input-icon"><LockIcon /></span>
      <input id={id} name={id} type={showPassword ? 'text' : 'password'} value={value} onChange={onChange} autoComplete={autoComplete} aria-invalid={Boolean(error)} aria-describedby={error ? `${id}-error` : hint ? `${id}-hint` : undefined} placeholder="Enter your password" />
      <button className="auth-visibility" type="button" onClick={onToggle} aria-label={`${showPassword ? 'Hide' : 'Show'} ${label.toLowerCase()}`}><EyeIcon hidden={showPassword} /></button>
    </div>
    {error && <span className="auth-error" id={`${id}-error`} role="alert">{error}</span>}
    {hint && !error && <span className="auth-hint" id={`${id}-hint`}>{hint}</span>}
  </div>
}

function PhoneField({ value, onChange, error, id = 'phone', label = 'Phone number' }) {
  return <div className="auth-field-wrap">
    <label className="auth-label" htmlFor={id}>{label}</label>
    <div className={`auth-input-shell${error ? ' has-error' : ''}`}>
      <span className="auth-input-icon"><PhoneIcon /></span>
      <input id={id} name={id} type="tel" inputMode="tel" autoComplete="tel" value={value} onChange={onChange} aria-invalid={Boolean(error)} aria-describedby={error ? `${id}-error` : `${id}-hint`} placeholder="+251 9XX XXX XXX" />
    </div>
    {error && <span className="auth-error" id={`${id}-error`} role="alert">{error}</span>}
    {!error && <span className="auth-hint" id={`${id}-hint`}>Use a number with country code when possible.</span>}
  </div>
}

function EmailField({ value, onChange, error, id = 'email', label = 'Email' }) {
  return <div className="auth-field-wrap">
    <label className="auth-label" htmlFor={id}>{label}</label>
    <div className={`auth-input-shell${error ? ' has-error' : ''}`}>
      <span className="auth-input-icon"><EmailIcon /></span>
      <input id={id} name={id} type="email" inputMode="email" autoComplete="email" value={value} onChange={onChange} aria-invalid={Boolean(error)} aria-describedby={error ? `${id}-error` : undefined} placeholder="you@example.com" />
    </div>
    {error && <span className="auth-error" id={`${id}-error`} role="alert">{error}</span>}
  </div>
}

export function LoginPage() {
  const [email, setEmail] = useState('')
  const [password, setPassword] = useState('')
  const [remember, setRemember] = useState(false)
  const [showPassword, setShowPassword] = useState(false)
  const [errors, setErrors] = useState({})
  const [loading, setLoading] = useState(false)
  const submittingRef = useRef(false)
  const { login, error: authError } = useAuth()
  const emailVerified = new URLSearchParams(window.location.search).get('verified') === '1'

  const submit = async event => {
    event.preventDefault()
    // Guard against a second submit (double click / repeated Enter) while the
    // first request is still in flight. The redirect itself is handled by
    // RedirectIfAuthenticated once the auth state updates.
    if (submittingRef.current) return
    const nextErrors = {}
    if (!email.trim()) nextErrors.email = 'Enter your email address.'
    if (!password.trim()) nextErrors.password = 'Enter your password.'
    setErrors(nextErrors)
    if (Object.keys(nextErrors).length) return
    submittingRef.current = true
    setLoading(true)
    try {
      const result = await login(email, password, remember)
      if (!result.success) {
        submittingRef.current = false
        setLoading(false)
      }
      // On success the button stays in its busy state until the auth redirect
      // unmounts this page, so the label never flickers back to the idle state.
    } catch {
      submittingRef.current = false
      setLoading(false)
    }
  }

  return <AuthFrame eyebrow="WELCOME BACK" title="Sign In" description="Use your verified patient email and password to continue." footer={<>New to Carepoint? <a href="/register">Create an account <ArrowIcon /></a></>}>
    <form className="auth-form" onSubmit={submit} noValidate>
      {emailVerified && <div className="auth-submit-notice" role="status">Your email is verified. Sign in to access your patient dashboard.</div>}
      <EmailField value={email} onChange={event => setEmail(event.target.value)} error={errors.email} />
      <PasswordField id="password" value={password} onChange={event => setPassword(event.target.value)} error={errors.password} showPassword={showPassword} onToggle={() => setShowPassword(value => !value)} />
      <div className="auth-form-options"><label className="auth-check"><input type="checkbox" checked={remember} onChange={event => setRemember(event.target.checked)} /><span className="auth-checkmark" />Remember me</label><a href="/forgot-password">Forgot password?</a><a href="/verify-email">Need to verify your email? Resend verification code</a></div>
      {authError && <div className="auth-submit-error" role="alert">{authError}</div>}
      <button className="auth-submit" type="submit" disabled={loading} aria-busy={loading}>{loading ? <><span className="auth-spinner" />Signing in…</> : <>Sign In <ArrowIcon /></>}</button>
    </form>
  </AuthFrame>
}

export function RegisterPage() {
  const [form, setForm] = useState({ name: '', email: '', phone: '', birthDate: '', gender: '', password: '', confirmPassword: '', terms: false })
  const [errors, setErrors] = useState({})
  const [showPassword, setShowPassword] = useState(false)
  const [showConfirm, setShowConfirm] = useState(false)
  const [loading, setLoading] = useState(false)
  const [submitError, setSubmitError] = useState('')
  const submittingRef = useRef(false)
  const update = key => event => {
    setForm(current => ({ ...current, [key]: event.target.value }))
    setSubmitError('')
  }
  const today = new Date().toISOString().slice(0, 10)

  const submit = async event => {
    event.preventDefault()
    if (submittingRef.current) return
    const nextErrors = {}
    if (form.name.trim().split(/\s+/).filter(Boolean).length < 2) nextErrors.name = 'Enter your first and last name.'
    if (!validateEmail(form.email)) nextErrors.email = 'Enter a valid email address.'
    if (!validatePhone(form.phone)) nextErrors.phone = 'Enter a valid phone number.'
    if (!form.birthDate) nextErrors.birthDate = 'Choose your date of birth.'
    else if (form.birthDate > today) nextErrors.birthDate = 'Date of birth cannot be in the future.'
    if (!form.gender) nextErrors.gender = 'Choose an option.'
    if (form.password.length < 8) nextErrors.password = 'Use at least 8 characters.'
    else if (Array.from(form.password).length > 128) nextErrors.password = 'Use no more than 128 characters.'
    else if (!/[A-Z]/.test(form.password) || !/[a-z]/.test(form.password) || !/[0-9]/.test(form.password) || !/[^A-Za-z0-9]/.test(form.password)) {
      nextErrors.password = 'Include uppercase and lowercase letters, a number, and a special character.'
    }
    if (form.confirmPassword !== form.password || !form.confirmPassword) nextErrors.confirmPassword = 'Passwords must match.'
    if (!form.terms) nextErrors.terms = 'Please accept the terms to continue.'
    setErrors(nextErrors)
    setSubmitError('')
    if (Object.keys(nextErrors).length) return
    submittingRef.current = true
    setLoading(true)
    try {
      await apiPost('/api/auth/register', {
        fullName: form.name.trim(),
        email: form.email.trim(),
        password: form.password,
        phone: form.phone.trim(),
        dateOfBirth: form.birthDate,
        gender: form.gender.toLowerCase(),
      })
      try {
        window.sessionStorage.setItem(VERIFICATION_EMAIL_STORAGE_KEY, form.email.trim())
      } catch {
        // The verification page can still be opened; the patient can re-enter their email.
      }
      window.location.assign('/verify-email')
    } catch (error) {
      if (error instanceof ApiRequestError && error.status === 429) {
        setSubmitError('Too many requests. Please wait a little while and try again.')
      } else if (error instanceof ApiRequestError && error.status === 400) {
        setSubmitError(error.message || 'Please check your details and try again.')
      } else if (error instanceof ApiRequestError && error.status >= 500) {
        setSubmitError('Carepoint received the request but could not process it. Please try again later.')
      } else if (error instanceof ApiRequestError) {
        setSubmitError(`Carepoint returned an HTTP ${error.status} response. Please refresh the page and try again.`)
      } else if (error?.message === 'The request timed out. Please try again.') {
        setSubmitError(error.message)
      } else {
        setSubmitError('We could not reach Carepoint right now. Please try again later.')
      }
    } finally {
      submittingRef.current = false
      setLoading(false)
    }
  }

  return <AuthFrame eyebrow="JOIN CAREPOINT" title="Create your account" description="Set up your patient profile to get started." footer={<>Already have an account? <a href="/login">Login <ArrowIcon /></a></>}>
    <form className="auth-form auth-form-register" onSubmit={submit} noValidate>
      <div className="auth-patient-badge"><span className="auth-patient-dot" /> Patient account</div>
      <div className="auth-submit-notice" role="note">
        <strong style={{ display: 'block', marginBottom: '4px' }}>Already registered at our clinic?</strong>
        <span>If you have already registered at our clinic in person, please use the same personal information and contact details you provided during your clinic registration when creating your Carepoint online account.</span>
      </div>
      <div className="auth-field-wrap"><label className="auth-label" htmlFor="full-name">Full name</label><div className={`auth-input-shell${errors.name ? ' has-error' : ''}`}><input id="full-name" name="name" autoComplete="name" value={form.name} onChange={update('name')} aria-invalid={Boolean(errors.name)} aria-describedby={errors.name ? 'name-error' : undefined} placeholder="Your full name" /></div>{errors.name && <span className="auth-error" id="name-error" role="alert">{errors.name}</span>}</div>
      <EmailField id="register-email" value={form.email} onChange={update('email')} error={errors.email} />
      <PhoneField id="register-phone" label="Phone number" value={form.phone} onChange={update('phone')} error={errors.phone} />
      <div className="auth-form-row">
        <div className="auth-field-wrap"><label className="auth-label" htmlFor="birth-date">Date of birth</label><div className={`auth-input-shell${errors.birthDate ? ' has-error' : ''}`}><input id="birth-date" name="birthDate" type="date" max={today} value={form.birthDate} onChange={update('birthDate')} aria-invalid={Boolean(errors.birthDate)} aria-describedby={errors.birthDate ? 'birth-date-error' : undefined} /></div>{errors.birthDate && <span className="auth-error" id="birth-date-error" role="alert">{errors.birthDate}</span>}</div>
        <div className="auth-field-wrap"><SelectDropdown label="Gender" placeholder="Choose an option" value={form.gender} options={genderOptions} onChange={value => setForm(current => ({ ...current, gender: value }))} error={errors.gender} /></div>
      </div>
      <PasswordField id="register-password" label="Password" value={form.password} onChange={update('password')} error={errors.password} autoComplete="new-password" hint="Use at least 8 characters." showPassword={showPassword} onToggle={() => setShowPassword(value => !value)} />
      <PasswordField id="confirm-password" label="Confirm password" value={form.confirmPassword} onChange={update('confirmPassword')} error={errors.confirmPassword} autoComplete="new-password" showPassword={showConfirm} onToggle={() => setShowConfirm(value => !value)} />
      <label className={`auth-check auth-terms${errors.terms ? ' has-error' : ''}`}><input type="checkbox" checked={form.terms} onChange={event => setForm(current => ({ ...current, terms: event.target.checked }))} /><span className="auth-checkmark" />I agree to the <a href="#terms" onClick={event => event.preventDefault()}>Terms and Conditions</a></label>
      {errors.terms && <span className="auth-error" role="alert">{errors.terms}</span>}
      {submitError && <div className="auth-submit-error" role="alert">{submitError}</div>}
      <button className="auth-submit" type="submit" disabled={loading} aria-busy={loading}>{loading ? <><span className="auth-spinner" />Creating account...</> : <>Create account <ArrowIcon /></>}</button>
    </form>
  </AuthFrame>
}

function readVerificationEmail() {
  try {
    return window.sessionStorage.getItem(VERIFICATION_EMAIL_STORAGE_KEY) || ''
  } catch {
    return ''
  }
}

function maskEmail(email) {
  const [localPart = '', domain = ''] = email.split('@')
  if (!localPart || !domain) return email
  return `${localPart[0]}${'•'.repeat(Math.max(2, Math.min(localPart.length - 1, 6)))}@${domain}`
}

export function VerifyEmailPage() {
  const [email, setEmail] = useState(readVerificationEmail)
  const [code, setCode] = useState('')
  const [loading, setLoading] = useState(false)
  const [resending, setResending] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')
  const [verified, setVerified] = useState(false)
  const [resendCooldown, setResendCooldown] = useState(() => readVerificationEmail() ? 60 : 0)
  const inputRefs = useRef([])
  const submittingRef = useRef(false)
  const digitValues = code.padEnd(6, ' ').slice(0, 6).split('')
  const validEmail = validateEmail(email)

  useEffect(() => {
    if (!resendCooldown) return undefined
    const timer = window.setTimeout(() => setResendCooldown(value => Math.max(0, value - 1)), 1000)
    return () => window.clearTimeout(timer)
  }, [resendCooldown])

  useEffect(() => {
    if (!verified) return undefined
    const timer = window.setTimeout(() => window.location.assign('/login?verified=1'), 2200)
    return () => window.clearTimeout(timer)
  }, [verified])

  const updateDigit = (index, value) => {
    const digits = value.replace(/\D/g, '')
    if (!digits) {
      setCode(current => current.slice(0, index) + current.slice(index + 1))
      return
    }
    setCode(current => {
      const next = current.padEnd(6, ' ').split('')
      next[index] = digits[0]
      return next.join('').replace(/ /g, '').slice(0, 6)
    })
    if (index < 5) inputRefs.current[index + 1]?.focus()
  }

  const pasteCode = event => {
    const pasted = event.clipboardData?.getData('text')?.replace(/\D/g, '') ?? ''
    if (!pasted) return
    event.preventDefault()
    const digits = pasted.slice(0, 6)
    setCode(digits)
    inputRefs.current[Math.min(digits.length, 5)]?.focus()
  }

  const verify = async event => {
    event.preventDefault()
    if (submittingRef.current || !validEmail || !/^\d{6}$/.test(code)) {
      if (!validEmail) setError('Enter the email address used to register.')
      else if (!/^\d{6}$/.test(code)) setError('Enter the complete six-digit code.')
      return
    }
    submittingRef.current = true
    setLoading(true)
    setError('')
    setNotice('')
    try {
      const result = await apiPost('/api/auth/verify-email', { email: email.trim(), code })
      if (result?.verified !== true) {
        setError('This code is invalid, expired, or no longer usable. Request a new code and try again.')
        return
      }
      try { window.sessionStorage.removeItem(VERIFICATION_EMAIL_STORAGE_KEY) } catch { /* Ignore storage failures. */ }
      setVerified(true)
    } catch (requestError) {
      if (requestError instanceof ApiRequestError && requestError.status === 429) {
        setError(`Too many code attempts. Try again${requestError.retryAfterSeconds ? ` in ${requestError.retryAfterSeconds} seconds` : ' later'}.`)
      } else if (requestError instanceof ApiRequestError && requestError.payload?.code === 'verification_expired') {
        setError('This code has expired. Request a new code and try again.')
      } else if (requestError instanceof ApiRequestError && requestError.payload?.code === 'verification_attempt_limit') {
        setError('The maximum number of attempts was reached. Request a new code to continue.')
      } else if (requestError instanceof ApiRequestError && requestError.payload?.code === 'email_already_verified') {
        setError('This email is already verified. You can sign in to access your Carepoint account.')
      } else if (requestError instanceof ApiRequestError && requestError.status === 400) {
        setError('This code is invalid, expired, or no longer usable. Request a new code and try again.')
      } else if (requestError instanceof ApiRequestError && requestError.status >= 500) {
        setError('Carepoint could not verify your email right now. Please try again later.')
      } else {
        setError('We could not reach Carepoint. Check your connection and try again.')
      }
    } finally {
      submittingRef.current = false
      setLoading(false)
    }
  }

  const resend = async () => {
    if (resending || resendCooldown > 0 || !validEmail) return
    setResending(true)
    setError('')
    setNotice('')
    try {
      await apiPost('/api/auth/resend-verification', { email: email.trim() })
      setNotice('If this address can be verified, a new code has been sent. Check your inbox and spam folder.')
      setResendCooldown(60)
      setCode('')
      inputRefs.current[0]?.focus()
    } catch (requestError) {
      if (requestError instanceof ApiRequestError && requestError.status === 429) {
        const retryAfter = requestError.retryAfterSeconds ?? 60
        setResendCooldown(retryAfter)
        setError(`Please wait ${retryAfter} seconds before requesting another code.`)
      } else if (requestError instanceof ApiRequestError && requestError.status >= 500) {
        setError('Carepoint could not send a new code right now. Please try again later.')
      } else {
        setError('We could not reach Carepoint. Check your connection and try again.')
      }
    } finally {
      setResending(false)
    }
  }

  return <AuthFrame eyebrow="EMAIL VERIFICATION" title={verified ? 'Email verified' : 'Verify your email'} description={verified ? 'Your Carepoint patient account is ready for sign in.' : 'Enter the six-digit code sent to your email address.'} footer={!verified && <>Need to start over? <a href="/register">Return to registration <ArrowIcon /></a></>}>
    {verified ? <section className="auth-verification-success" role="status" aria-live="polite">
      <p>Your email is verified. You are not signed in yet. Sign in to access your patient dashboard.</p>
      <a className="auth-submit" href="/login?verified=1">Continue to sign in <ArrowIcon /></a>
    </section> : <form className="auth-form auth-verification-form" onSubmit={verify} noValidate>
      {email && <p className="auth-verification-destination">Verification email for <strong>{maskEmail(email)}</strong></p>}
      {!email && <EmailField id="verification-email" value={email} onChange={event => setEmail(event.target.value)} error={error && !validEmail ? error : ''} label="Registration email" />}
      <div className="auth-otp-group" role="group" aria-label="Six-digit email verification code">
        {Array.from({ length: 6 }, (_, index) => <input
          key={index}
          ref={element => { inputRefs.current[index] = element }}
          aria-label={`Verification code digit ${index + 1}`}
          autoComplete={index === 0 ? 'one-time-code' : 'off'}
          inputMode="numeric"
          pattern="[0-9]*"
          type="text"
          maxLength={1}
          value={digitValues[index] === ' ' ? '' : digitValues[index]}
          onChange={event => updateDigit(index, event.target.value)}
          onPaste={pasteCode}
          onKeyDown={event => {
            if (event.key === 'Backspace' && !digitValues[index] && index > 0) inputRefs.current[index - 1]?.focus()
            if (event.key === 'ArrowLeft' && index > 0) inputRefs.current[index - 1]?.focus()
            if (event.key === 'ArrowRight' && index < 5) inputRefs.current[index + 1]?.focus()
          }}
          disabled={loading}
        />)}
      </div>
      {error && <div className="auth-submit-error" role="alert">{error}</div>}
      {notice && <div className="auth-submit-notice" role="status">{notice}</div>}
      <button className="auth-submit" type="submit" disabled={loading || code.length !== 6 || !validEmail} aria-busy={loading}>{loading ? <><span className="auth-spinner" />Verifying…</> : <>Verify email <ArrowIcon /></>}</button>
      <div className="auth-resend-row">
        <span>{resendCooldown > 0 ? `You can request another code in ${resendCooldown}s` : 'Didn’t receive a code?'}</span>
        <button type="button" className="auth-resend-button" onClick={resend} disabled={resending || resendCooldown > 0 || !validEmail}>{resending ? 'Sending…' : 'Resend code'}</button>
      </div>
    </form>}
  </AuthFrame>
}

export function ForgotPasswordPage() {
  const [email, setEmail] = useState('')
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)
  const [notice, setNotice] = useState('')
  const [submitting, setSubmitting] = useState(false)

  const submit = async event => {
    event.preventDefault()
    setNotice('')
    if (!validateEmail(email)) {
      setError('Enter a valid email address.')
      return
    }
    setError('')
    setSubmitting(true)
    setLoading(true)
    try {
      await requestPasswordReset(apiPost, email)
      setNotice('If an eligible Carepoint account exists for that address, password-reset instructions will be sent. Check your inbox and spam folder.')
    } catch (requestError) {
      if (requestError instanceof ApiRequestError && requestError.status === 429) {
        setError(`Too many requests. Try again${requestError.retryAfterSeconds ? ` in ${requestError.retryAfterSeconds} seconds` : ' later'}.`)
      } else if (requestError instanceof ApiRequestError && requestError.status === 400) {
        setError(requestError.message || 'Enter a valid email address.')
      } else if (requestError instanceof ApiRequestError && requestError.status >= 500) {
        setError('Carepoint could not process your request right now. Please try again later.')
      } else {
        setError('We could not reach Carepoint. Check your connection and try again.')
      }
    } finally {
      setLoading(false)
      setSubmitting(false)
    }
  }

  return <AuthFrame eyebrow="ACCOUNT RECOVERY" title="Forgot Password?" description="Enter your email address and we'll send you a password reset link." footer={<>Remember your password? <a href="/login">Back to Login <ArrowIcon /></a></>}>
    <form className="auth-form" onSubmit={submit} noValidate>
      <EmailField value={email} onChange={event => setEmail(event.target.value)} error={error} />
      {notice && <div className="auth-submit-notice" role="status">{notice}</div>}
      {error && <div className="auth-submit-error" role="alert">{error}</div>}
      <button className="auth-submit" type="submit" disabled={loading || submitting} aria-busy={loading}>{loading ? <><span className="auth-spinner" />Sending...</> : <>Send Reset Link <ArrowIcon /></>}</button>
      <p className="auth-security-note"><LockIcon /> Your email is only used to identify your account.</p>
    </form>
  </AuthFrame>
}

export function ResetPasswordPage() {
  const [token] = useState(() => readResetToken(window.location.hash))
  const [password, setPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [showPassword, setShowPassword] = useState(false)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [complete, setComplete] = useState(false)

  useEffect(() => {
    if (window.location.hash) window.history.replaceState(null, '', `${window.location.pathname}${window.location.search}`)
  }, [])

  const submit = async event => {
    event.preventDefault()
    setError('')
    if (!token) {
      setError('This reset link is invalid or has expired. Request a new one.')
      return
    }
    if (password !== confirmPassword) {
      setError('Passwords must match.')
      return
    }
    setLoading(true)
    try {
      await submitPasswordReset(apiPost, token, password)
      setComplete(true)
    } catch (requestError) {
      if (requestError instanceof ApiRequestError && requestError.status === 410) {
        setError('This reset link has expired. Request a new one.')
      } else if (requestError instanceof ApiRequestError && requestError.payload?.code === 'password_reset_invalid') {
        setError('This reset link is invalid or has already been used. Request a new one.')
      } else if (requestError instanceof ApiRequestError && requestError.status === 400) {
        setError(requestError.message || 'Choose a password that meets the required security policy.')
      } else if (requestError instanceof ApiRequestError && requestError.status === 429) {
        setError('Too many attempts. Wait a little while and try again.')
      } else if (requestError instanceof ApiRequestError && requestError.status >= 500) {
        setError('Carepoint could not reset your password right now. Please try again later.')
      } else {
        setError('We could not reach Carepoint. Check your connection and try again.')
      }
    } finally {
      setLoading(false)
    }
  }

  return <AuthFrame eyebrow="ACCOUNT RECOVERY" title={complete ? 'Password updated' : 'Choose a new password'} description={complete ? 'Your Carepoint password has been reset.' : 'Create a new password to secure your account.'} footer={<>Remembered your password? <a href="/login">Back to Login <ArrowIcon /></a></>}>
    {complete ? <section className="auth-verification-success" role="status" aria-live="polite"><p>Your password has been changed and existing sessions have been signed out. Sign in with your new password.</p><a className="auth-submit" href="/login">Continue to sign in <ArrowIcon /></a></section> : <form className="auth-form" onSubmit={submit} noValidate>
      {!token && <div className="auth-submit-error" role="alert">This reset link is missing or invalid. Request a new reset email.</div>}
      <PasswordField id="reset-password" label="New password" value={password} onChange={event => setPassword(event.target.value)} error="" autoComplete="new-password" showPassword={showPassword} onToggle={() => setShowPassword(value => !value)} hint="At least 8 characters with uppercase, lowercase, a number, and a special character." />
      <PasswordField id="reset-confirm-password" label="Confirm new password" value={confirmPassword} onChange={event => setConfirmPassword(event.target.value)} error="" autoComplete="new-password" showPassword={showPassword} onToggle={() => setShowPassword(value => !value)} />
      {error && <div className="auth-submit-error" role="alert">{error}</div>}
      <button className="auth-submit" type="submit" disabled={loading || !token} aria-busy={loading}>{loading ? <><span className="auth-spinner" />Updating password...</> : <>Reset Password <ArrowIcon /></>}</button>
    </form>}
  </AuthFrame>
}
