import { useRef, useState } from 'react'
import SelectDropdown from '../common/SelectDropdown.jsx'
import { useAuth } from '../../context/AuthContext.jsx'
import './AuthPages.css'

const PhoneIcon = () => <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><rect x="5" y="2.5" width="14" height="19" rx="2.5" /><path d="M10 18.5h4" /></svg>
const EmailIcon = () => <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><rect x="3" y="5" width="18" height="14" rx="2" /><path d="m3 7 9 6 9-6" /></svg>
const LockIcon = () => <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><rect x="4" y="10" width="16" height="11" rx="2" /><path d="M8 10V7a4 4 0 1 1 8 0v3" /></svg>
const EyeIcon = ({ hidden }) => <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">{hidden ? <><path d="m3 3 18 18M10.6 10.6a2 2 0 0 0 2.8 2.8" /><path d="M9.9 5.2A10.8 10.8 0 0 1 12 5c5.2 0 8.8 4.2 10 7-.4 1-1.3 2.2-2.5 3.3M6.2 6.2C3.9 7.7 2.5 10 2 12c1.2 2.8 4.8 7 10 7 1.1 0 2.1-.2 3-.6" /></> : <><path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12Z" /><circle cx="12" cy="12" r="3" /></>}</svg>
const ArrowIcon = () => <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M5 12h14M13 6l6 6-6 6" /></svg>

const roleOptions = [
  { value: 'PATIENT', label: 'Patient' },
  { value: 'DOCTOR', label: 'Doctor' },
  { value: 'ADMIN', label: 'Admin' },
]
const genderOptions = ['Male', 'Female']
const validateEmail = value => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(value.trim())
const validatePhone = value => {
  const digits = value.replace(/\D/g, '')
  return /^\+?[\d\s().-]+$/.test(value.trim()) && digits.length >= 7 && digits.length <= 15
}
const waitForUi = () => new Promise(resolve => window.setTimeout(resolve, 450))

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
  const [role, setRole] = useState('PATIENT')
  const [remember, setRemember] = useState(false)
  const [showPassword, setShowPassword] = useState(false)
  const [errors, setErrors] = useState({})
  const [loading, setLoading] = useState(false)
  const submittingRef = useRef(false)
  const { login, error: authError } = useAuth()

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
      const result = await login(email, password, role)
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

  return <AuthFrame eyebrow="WELCOME BACK" title="Sign In" description="Use your email and password to continue." footer={<>New to Carepoint? <a href="/register">Create an account <ArrowIcon /></a></>}>
    <form className="auth-form" data-auth-role={role} onSubmit={submit} noValidate>
      <div className="auth-selector"><SelectDropdown label="Account type" value={role} options={roleOptions} onChange={setRole} /></div>
      <EmailField value={email} onChange={event => setEmail(event.target.value)} error={errors.email} />
      <PasswordField id="password" value={password} onChange={event => setPassword(event.target.value)} error={errors.password} showPassword={showPassword} onToggle={() => setShowPassword(value => !value)} />
      <div className="auth-form-options"><label className="auth-check"><input type="checkbox" checked={remember} onChange={event => setRemember(event.target.checked)} /><span className="auth-checkmark" />Remember me</label><a href="/forgot-password">Forgot password?</a></div>
      {authError && <div className="auth-submit-error" role="alert">{authError}</div>}
      <button className="auth-submit" type="submit" disabled={loading} aria-busy={loading}>{loading ? <><span className="auth-spinner" />Signing in…</> : <>Sign In <ArrowIcon /></>}</button>
      <p className="auth-hint" role="note">Demo mode: any email and password signs you in locally. Credentials are not sent or verified.</p>
    </form>
  </AuthFrame>
}

export function RegisterPage() {
  const [form, setForm] = useState({ role: 'PATIENT', name: '', email: '', phone: '', birthDate: '', gender: '', password: '', confirmPassword: '', terms: false })
  const [errors, setErrors] = useState({})
  const [showPassword, setShowPassword] = useState(false)
  const [showConfirm, setShowConfirm] = useState(false)
  const [loading, setLoading] = useState(false)
  const [submitError, setSubmitError] = useState('')
  const update = key => event => setForm(current => ({ ...current, [key]: event.target.value }))
  const today = new Date().toISOString().slice(0, 10)

  const submit = async event => {
    event.preventDefault()
    const nextErrors = {}
    if (form.name.trim().length < 2) nextErrors.name = 'Enter your full name.'
    if (!validateEmail(form.email)) nextErrors.email = 'Enter a valid email address.'
    if (!validatePhone(form.phone)) nextErrors.phone = 'Enter a valid phone number.'
    if (!form.birthDate) nextErrors.birthDate = 'Choose your date of birth.'
    else if (form.birthDate > today) nextErrors.birthDate = 'Date of birth cannot be in the future.'
    if (!form.gender) nextErrors.gender = 'Choose an option.'
    if (form.password.length < 8) nextErrors.password = 'Use at least 8 characters.'
    if (form.confirmPassword !== form.password || !form.confirmPassword) nextErrors.confirmPassword = 'Passwords must match.'
    if (!form.terms) nextErrors.terms = 'Please accept the terms to continue.'
    setErrors(nextErrors)
    setSubmitError('')
    if (Object.keys(nextErrors).length) return
    setLoading(true)
    await waitForUi()
    setLoading(false)
    setSubmitError('Account creation is not connected yet. Your details have not been sent.')
  }

  return <AuthFrame eyebrow="JOIN CAREPOINT" title="Create your account" description="Set up your patient profile to get started." footer={<>Already have an account? <a href="/login">Login <ArrowIcon /></a></>}>
    <form className="auth-form auth-form-register" onSubmit={submit} noValidate>
      <div className="auth-field-wrap auth-selector"><SelectDropdown label="Account type" value={form.role} options={[{ value: 'PATIENT', label: 'Patient' }, { value: 'DOCTOR', label: 'Doctor' }]} onChange={value => { setForm(current => ({ ...current, role: value })); setErrors({}); setSubmitError('') }} /></div>
      <div className="auth-patient-badge"><span className="auth-patient-dot" /> {form.role === 'DOCTOR' ? 'Doctor account' : 'Patient account'}</div>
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
      <button className="auth-submit" type="submit" disabled={loading}>{loading ? <><span className="auth-spinner" />Creating account...</> : <>Create account <ArrowIcon /></>}</button>
    </form>
  </AuthFrame>
}

export function ForgotPasswordPage() {
  const [email, setEmail] = useState('')
  const [error, setError] = useState('')
  const [loading, setLoading] = useState(false)
  const [notice, setNotice] = useState('')

  const submit = async event => {
    event.preventDefault()
    setNotice('')
    if (!validateEmail(email)) {
      setError('Enter a valid email address.')
      return
    }
    setError('')
    setLoading(true)
    await waitForUi()
    setLoading(false)
    setNotice('Email-based password recovery will be available when authentication is connected. No message has been sent.')
  }

  return <AuthFrame eyebrow="ACCOUNT RECOVERY" title="Forgot Password?" description="Enter your email address and we'll send you a password reset link." footer={<>Remember your password? <a href="/login">Back to Login <ArrowIcon /></a></>}>
    <form className="auth-form" onSubmit={submit} noValidate>
      <EmailField value={email} onChange={event => setEmail(event.target.value)} error={error} />
      {notice && <div className="auth-submit-notice" role="status">{notice}</div>}
      <button className="auth-submit" type="submit" disabled={loading}>{loading ? <><span className="auth-spinner" />Preparing...</> : <>Send Reset Link <ArrowIcon /></>}</button>
      <p className="auth-security-note"><LockIcon /> Your email is only used to identify your account.</p>
    </form>
  </AuthFrame>
}
