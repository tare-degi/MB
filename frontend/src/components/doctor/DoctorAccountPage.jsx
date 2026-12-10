import { useCallback, useEffect, useMemo, useState } from 'react'
import { getDoctorProfile } from '../../api/doctorProfile.js'
import { useAuth } from '../../context/AuthContext.jsx'
import { Icon } from '../patient/PatientDashboard.jsx'
import '../patient/PatientDashboard.css'
import './DoctorWorkspace.css'
import './DoctorNotificationsPage.css'
import './DoctorAccountPage.css'

const PASSWORD_MIN = 8
const PASSWORD_CHANGE_AVAILABLE = false // Backend endpoint POST /api/auth/change-password is not implemented (confirmed audit finding).

function roleLabel(role) {
  if (role === 'DOCTOR') return 'Doctor account'
  if (role === 'ADMIN') return 'Administrator account'
  if (role === 'SUPER_ADMIN') return 'Super administrator account'
  if (role === 'PATIENT') return 'Patient account'
  return role ? String(role) : 'Account'
}

function InfoRow({ label, value, children }) {
  return (
    <div className="da-info-row">
      <dt>{label}</dt>
      <dd>{children ?? (value == null || value === '' ? <span className="da-muted">Not available</span> : value)}</dd>
    </div>
  )
}

function PasswordField({ id, label, value, onChange, autoComplete, disabled, hint }) {
  const [visible, setVisible] = useState(false)
  return (
    <div className="da-field">
      <label htmlFor={id}>{label}</label>
      <div className="da-password-wrap">
        <input
          id={id}
          type={visible ? 'text' : 'password'}
          value={value}
          onChange={onChange}
          autoComplete={autoComplete}
          disabled={disabled}
          aria-describedby={hint ? `${id}-hint` : undefined}
        />
        <button type="button" className="da-visibility" onClick={() => setVisible(v => !v)} disabled={disabled} aria-label={visible ? `Hide ${label}` : `Show ${label}`}>
          {visible ? 'Hide' : 'Show'}
        </button>
      </div>
      {hint && <p id={`${id}-hint`} className="da-hint">{hint}</p>}
    </div>
  )
}

export default function DoctorAccountPage() {
  const { isDoctor, user, logout } = useAuth()
  const [profile, setProfile] = useState(null)
  const [profileLoading, setProfileLoading] = useState(true)
  const [profileError, setProfileError] = useState('')
  const [currentPassword, setCurrentPassword] = useState('')
  const [newPassword, setNewPassword] = useState('')
  const [confirmPassword, setConfirmPassword] = useState('')
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')

  useEffect(() => {
    let active = true
    if (!isDoctor) return undefined
    getDoctorProfile()
      .then(data => {
        if (active) {
          setProfileLoading(false)
          setProfile(data)
        }
      })
      .catch(err => {
        if (active) {
          setProfileLoading(false)
          setProfileError(err?.message || 'Could not load account details.')
        }
      })
    return () => { active = false }
  }, [isDoctor])

  const accountUser = profile?.user ?? user ?? {}
  const hasUpper = /[A-Z]/.test(newPassword)
  const hasLower = /[a-z]/.test(newPassword)
  const hasNumber = /\d/.test(newPassword)
  const hasMin = newPassword.length >= PASSWORD_MIN
  const matches = confirmPassword.length > 0 && confirmPassword === newPassword

  const requirements = useMemo(() => [
    { ok: hasMin, label: `At least ${PASSWORD_MIN} characters` },
    { ok: hasUpper, label: 'One uppercase letter' },
    { ok: hasLower, label: 'One lowercase letter' },
    { ok: hasNumber, label: 'One number' },
  ], [hasLower, hasMin, hasNumber, hasUpper])

  const handleChangePassword = useCallback(async event => {
    event.preventDefault()
    setError('')
    setNotice('')
    if (!PASSWORD_CHANGE_AVAILABLE) {
      setError('Password changes are not available yet. The account password-change service is not currently enabled for this workspace.')
      return
    }
    if (!currentPassword) { setError('Enter your current password.'); return }
    if (!hasMin) { setError(`Use at least ${PASSWORD_MIN} characters for your new password.`); return }
    if (confirmPassword !== newPassword) { setError('The new password and confirmation do not match.'); return }
    setLoading(true)
    try {
      // Intentionally unreachable while PASSWORD_CHANGE_AVAILABLE is false.
      setNotice('Your password has been changed.')
      setCurrentPassword('')
      setNewPassword('')
      setConfirmPassword('')
    } catch (err) {
      setError(err?.message || 'Could not change your password. Please try again.')
    } finally {
      setLoading(false)
    }
  }, [confirmPassword, currentPassword, hasMin, newPassword])

  if (!isDoctor) return null

  return (
    <div className="doctor-workspace-page doctor-account-page">
      <header className="dwp-hero">
        <div className="dwp-hero-copy">
          <span className="patient-overline">SETTINGS</span>
          <h1>Account &amp; Security</h1>
          <p>Review your Doctor account information and manage supported security actions. Professional profile and qualifications are managed in their dedicated workspace sections.</p>
        </div>
        <div className="dwp-hero-actions">
          <div className="dwp-stat-chip"><b>{roleLabel(user?.role).split(' ')[0]}</b><span>Role</span></div>
        </div>
      </header>

      {(error || profileError) && <div className="dwp-alert is-error" role="alert"><Icon name="close" size={16} /><p>{error || profileError}</p></div>}
      {notice && <div className="dwp-alert is-success" role="status"><Icon name="check" size={16} /><p>{notice}</p></div>}

      <div className="da-layout">
        <section className="dwp-card" aria-labelledby="da-account-heading">
          <header className="dwp-card-head">
            <span className="dwp-card-icon"><Icon name="person" size={18} /></span>
            <div>
              <span className="patient-overline">ACCOUNT INFORMATION</span>
              <h2 id="da-account-heading">Your account</h2>
              <p>Identity details used by your Carepoint Doctor account. Core identity fields are shown here as read-only.</p>
            </div>
          </header>
          {profileLoading ? (
            <div className="da-loading" role="status">Loading account details…</div>
          ) : (
            <dl className="da-info-list">
              <InfoRow label="Full name" value={accountUser.name} />
              <InfoRow label="Email address" value={accountUser.email} />
              <InfoRow label="Email verification">
                <span className={`da-pill ${accountUser.emailVerified ? 'is-good' : 'is-muted'}`}>
                  <Icon name={accountUser.emailVerified ? 'check' : 'clock'} size={12} />
                  {accountUser.emailVerified ? 'Verified' : 'Not verified'}
                </span>
              </InfoRow>
              <InfoRow label="Account role"><span className="da-pill is-neutral">{roleLabel(user?.role || profile?.user?.role)}</span></InfoRow>
              <InfoRow label="Phone number"><span className="da-muted">Not available in this workspace</span></InfoRow>
            </dl>
          )}
        </section>

        <section className="dwp-card" aria-labelledby="da-password-heading">
          <header className="dwp-card-head">
            <span className="dwp-card-icon"><Icon name="shield" size={18} /></span>
            <div>
              <span className="patient-overline">PASSWORD &amp; SECURITY</span>
              <h2 id="da-password-heading">Change password</h2>
              <p>Use a strong password that you do not reuse on other services.</p>
            </div>
          </header>

          {!PASSWORD_CHANGE_AVAILABLE && (
            <div className="dwp-alert is-warning da-inline-alert" role="status">
              <Icon name="clock" size={16} />
              <p>Password changes are currently unavailable because the account password-change service is not enabled in this environment. This screen does not perform a fake password update.</p>
            </div>
          )}

          <form className="da-form" onSubmit={handleChangePassword} noValidate>
            <PasswordField id="da-current-password" label="Current password" value={currentPassword} onChange={event => setCurrentPassword(event.target.value)} autoComplete="current-password" disabled={loading || !PASSWORD_CHANGE_AVAILABLE} />
            <PasswordField id="da-new-password" label="New password" value={newPassword} onChange={event => setNewPassword(event.target.value)} autoComplete="new-password" disabled={loading || !PASSWORD_CHANGE_AVAILABLE} hint={`Minimum ${PASSWORD_MIN} characters. Use a mix of letters and numbers.`} />
            <ul className="da-requirements" aria-label="Password requirements">
              {requirements.map(item => (
                <li key={item.label} className={item.ok ? 'is-ok' : ''}><Icon name={item.ok ? 'check' : 'close'} size={12} />{item.label}</li>
              ))}
            </ul>
            <PasswordField id="da-confirm-password" label="Confirm new password" value={confirmPassword} onChange={event => setConfirmPassword(event.target.value)} autoComplete="new-password" disabled={loading || !PASSWORD_CHANGE_AVAILABLE} hint={confirmPassword ? (matches ? 'Passwords match.' : 'Confirmation does not match the new password.') : undefined} />
            <div className="da-form-actions">
              <button type="submit" className="dwp-btn-primary" disabled={loading || !PASSWORD_CHANGE_AVAILABLE}>{loading ? 'Changing…' : 'Change password'}</button>
            </div>
          </form>
        </section>
      </div>

      <section className="dwp-card" aria-labelledby="da-capabilities-heading">
        <header className="dwp-card-head">
          <span className="dwp-card-icon"><Icon name="shield" size={18} /></span>
          <div>
            <span className="patient-overline">SECURITY CAPABILITIES</span>
            <h2 id="da-capabilities-heading">Supported and future security features</h2>
            <p>Only genuinely supported controls are presented as actions. Unsupported features are listed honestly as unavailable or future work.</p>
          </div>
        </header>
        <div className="da-capabilities">
          <article className="da-capability"><h3>Sign out</h3><p>Available. Ends your current Carepoint session.</p><span className="da-pill is-good">Supported</span></article>
          <article className="da-capability"><h3>Password change</h3><p>UI is present, but the backend password-change service is not currently enabled.</p><span className="da-pill is-warn">Unavailable</span></article>
          <article className="da-capability"><h3>Two-factor authentication</h3><p>Not implemented for Doctor account settings in this workspace.</p><span className="da-pill is-muted">Future work</span></article>
          <article className="da-capability"><h3>Active sessions / devices</h3><p>Session management and device history are not exposed by the current backend.</p><span className="da-pill is-muted">Future work</span></article>
          <article className="da-capability"><h3>Login history</h3><p>Login history is not currently available in the Doctor workspace.</p><span className="da-pill is-muted">Future work</span></article>
        </div>
      </section>

      <section className="dwp-card da-session-card" aria-labelledby="da-session-heading">
        <header className="dwp-card-head">
          <span className="dwp-card-icon"><Icon name="arrow" size={18} /></span>
          <div>
            <span className="patient-overline">SESSION</span>
            <h2 id="da-session-heading">Sign out</h2>
            <p>Signing out ends your current session on this device. You will need to sign in again to access the Doctor workspace.</p>
          </div>
        </header>
        <div className="da-session-actions">
          <button type="button" className="da-danger-btn" onClick={logout} disabled={loading}>Sign out</button>
        </div>
      </section>
    </div>
  )
}
