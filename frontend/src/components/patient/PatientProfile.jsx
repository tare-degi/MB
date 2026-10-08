import { useState } from 'react'
import SelectDropdown from '../common/SelectDropdown.jsx'
import { Icon, PatientDashboardTopbar, PatientSidebar } from './PatientDashboard.jsx'
import './PatientProfile.css'

const profileStorageKey = 'carepoint-demo-patient-profile'
const initialProfile = {
  fullName: 'Alex Morgan',
  email: 'alex.morgan@example.com',
  phone: '+251 911 234 567',
  dateOfBirth: '1994-06-18',
  gender: 'Female',
  address: 'Sodo Town, Wolayita Sodo, Ethiopia',
}
const genderOptions = ['Male', 'Female']

function loadProfile() {
  try {
    const saved = window.localStorage.getItem(profileStorageKey)
    return saved ? { ...initialProfile, ...JSON.parse(saved) } : initialProfile
  } catch {
    return initialProfile
  }
}

function ProfileField({ id, label, value, onChange, error, type = 'text', readOnly }) {
  return <div className="patient-profile-field">
    <label htmlFor={id}>{label}</label>
    {readOnly ? <p className="patient-profile-value">{value || 'Not provided'}</p> : <input id={id} name={id} type={type} required value={value} onChange={onChange} aria-invalid={Boolean(error)} aria-describedby={error ? `${id}-error` : undefined} />}
    {error && <span className="patient-profile-error" id={`${id}-error`} role="alert">{error}</span>}
  </div>
}

function VisibilityIcon({ visible }) {
  return <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    {visible ? <><path d="m3 3 18 18M10.6 10.6a2 2 0 0 0 2.8 2.8" /><path d="M9.9 5.2A10.8 10.8 0 0 1 12 5c5.2 0 8.8 4.2 10 7-.4 1-1.3 2.2-2.5 3.3M6.2 6.2C3.9 7.7 2.5 10 2 12c1.2 2.8 4.8 7 10 7 1.1 0 2.1-.2 3-.6" /></> : <><path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12Z" /><circle cx="12" cy="12" r="3" /></>}
  </svg>
}

function PasswordField({ id, label, value, onChange, error, autoComplete, visible, onToggle }) {
  return <div className="patient-profile-field">
    <label htmlFor={id}>{label}</label>
    <div className="patient-profile-password-input"><input id={id} name={id} type={visible ? 'text' : 'password'} autoComplete={autoComplete} value={value} onChange={onChange} aria-invalid={Boolean(error)} aria-describedby={error ? `${id}-error` : undefined} /><button type="button" className="patient-profile-visibility" onClick={onToggle} aria-label={`${visible ? 'Hide' : 'Show'} ${label}`} aria-pressed={visible}><VisibilityIcon visible={visible} /></button></div>
    {error && <span className="patient-profile-error" id={`${id}-error`} role="alert">{error}</span>}
  </div>
}

export default function PatientProfile() {
  const [profile, setProfile] = useState(loadProfile)
  const [draft, setDraft] = useState(profile)
  const [editing, setEditing] = useState(false)
  const [errors, setErrors] = useState({})
  const [profileNotice, setProfileNotice] = useState('')
  const [password, setPassword] = useState({ current: '', next: '', confirm: '' })
  const [passwordVisibility, setPasswordVisibility] = useState({ current: false, next: false, confirm: false })
  const [passwordErrors, setPasswordErrors] = useState({})
  const [passwordNotice, setPasswordNotice] = useState('')

  const updateDraft = key => event => setDraft(current => ({ ...current, [key]: event.target.value }))
  const updatePassword = key => event => setPassword(current => ({ ...current, [key]: event.target.value }))
  const startEditing = () => {
    setDraft(profile)
    setErrors({})
    setProfileNotice('')
    setEditing(true)
  }
  const cancelEditing = () => {
    setDraft(profile)
    setErrors({})
    setProfileNotice('')
    setEditing(false)
  }

  const saveProfile = event => {
    event.preventDefault()
    const nextErrors = {}
    if (!draft.fullName.trim()) nextErrors.fullName = 'Enter your full name.'
    if (!draft.email.trim()) nextErrors.email = 'Enter your email address.'
    else if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(draft.email.trim())) nextErrors.email = 'Enter a valid email address.'
    if (!draft.phone.trim()) nextErrors.phone = 'Enter your phone number.'
    if (!draft.dateOfBirth) nextErrors.dateOfBirth = 'Select your date of birth.'
    if (!draft.gender) nextErrors.gender = 'Select your gender.'
    if (!draft.address.trim()) nextErrors.address = 'Enter your address.'
    setErrors(nextErrors)
    if (Object.keys(nextErrors).length) return

    const nextProfile = { ...draft, fullName: draft.fullName.trim(), email: draft.email.trim(), phone: draft.phone.trim(), address: draft.address.trim() }
    setProfile(nextProfile)
    setDraft(nextProfile)
    try {
      window.localStorage.setItem(profileStorageKey, JSON.stringify(nextProfile))
      setProfileNotice('Profile saved in this browser for demo purposes.')
    } catch {
      setProfileNotice('Profile updated for this session. Browser storage is unavailable.')
    }
    setEditing(false)
  }

  const changePassword = event => {
    event.preventDefault()
    const nextErrors = {}
    if (!password.current) nextErrors.current = 'Enter your current password.'
    if (!password.next) nextErrors.next = 'Enter a new password.'
    else if (password.next.length < 8) nextErrors.next = 'Use at least 8 characters.'
    if (!password.confirm) nextErrors.confirm = 'Confirm your new password.'
    else if (password.confirm !== password.next) nextErrors.confirm = 'The passwords do not match.'
    setPasswordErrors(nextErrors)
    setPasswordNotice('')
    if (Object.keys(nextErrors).length) return
    setPassword({ current: '', next: '', confirm: '' })
    setPasswordErrors({})
    setPasswordNotice('The fields are valid. Password changes will be available when account services are connected.')
  }

  const initials = profile.fullName.split(/\s+/).filter(Boolean).slice(0, 2).map(part => part[0]).join('').toUpperCase()
  const displayDate = profile.dateOfBirth ? new Intl.DateTimeFormat('en', { month: 'long', day: 'numeric', year: 'numeric', timeZone: 'UTC' }).format(new Date(`${profile.dateOfBirth}T00:00:00Z`)) : ''

  return <div className="patient-dashboard patient-profile-page">
    <PatientDashboardTopbar />
    <div className="patient-dashboard-shell">
      <PatientSidebar activePage="profile" />
      <main className="patient-dashboard-main patient-profile-main">
        <a href="/patient/dashboard" className="patient-profile-back"><Icon name="arrow" size={15} />Back to Dashboard</a>
        <section className="patient-profile-hero" aria-label="Patient profile">
          <span className="patient-profile-avatar" aria-hidden="true">{initials || 'P'}</span>
          <div className="patient-profile-hero-copy"><span className="patient-overline">YOUR ACCOUNT</span><h1>{profile.fullName}</h1><span className="patient-profile-role">Patient</span></div>
          {!editing && <button type="button" className="patient-profile-edit" onClick={startEditing}><Icon name="person" size={17} />Edit Profile</button>}
        </section>

        {profileNotice && <p className="patient-profile-notice" role="status">{profileNotice}</p>}
        <form className="patient-profile-panel" onSubmit={saveProfile} noValidate>
          <div className="patient-profile-section-heading"><div><span className="patient-overline">PERSONAL DETAILS</span><h2>Personal Information</h2><p>Keep your contact details current for your care.</p></div></div>
          <div className="patient-profile-fields">
            <ProfileField id="profile-full-name" label="Full Name" value={editing ? draft.fullName : profile.fullName} onChange={updateDraft('fullName')} error={errors.fullName} readOnly={!editing} />
            <ProfileField id="profile-email" label="Email Address" type="email" value={editing ? draft.email : profile.email} onChange={updateDraft('email')} error={errors.email} readOnly={!editing} />
            <ProfileField id="profile-phone" label="Phone Number" type="tel" value={editing ? draft.phone : profile.phone} onChange={updateDraft('phone')} error={errors.phone} readOnly={!editing} />
            <ProfileField id="profile-birth-date" label="Date of Birth" type="date" value={editing ? draft.dateOfBirth : displayDate} onChange={updateDraft('dateOfBirth')} error={errors.dateOfBirth} readOnly={!editing} />
            <div className="patient-profile-field">
              {editing ? <SelectDropdown label="Gender" value={draft.gender} options={genderOptions} onChange={gender => setDraft(current => ({ ...current, gender }))} error={errors.gender} required /> : <><span className="patient-profile-field-label">Gender</span><p className="patient-profile-value">{profile.gender || 'Not provided'}</p></>}
            </div>
            <ProfileField id="profile-address" label="Address" value={editing ? draft.address : profile.address} onChange={updateDraft('address')} error={errors.address} readOnly={!editing} />
          </div>
          {editing && <div className="patient-profile-actions"><button type="button" className="patient-profile-cancel" onClick={cancelEditing}>Cancel</button><button type="submit" className="patient-primary-action">Save Changes</button></div>}
        </form>

        <form className="patient-profile-panel patient-password-panel" onSubmit={changePassword} noValidate>
          <div className="patient-profile-section-heading"><div><span className="patient-overline">ACCOUNT SECURITY</span><h2>Change Password</h2><p>Password updates are a demo interface until account services are connected.</p></div></div>
          <div className="patient-profile-password-fields">
            <PasswordField id="current-password" label="Current Password" value={password.current} onChange={updatePassword('current')} error={passwordErrors.current} autoComplete="current-password" visible={passwordVisibility.current} onToggle={() => setPasswordVisibility(current => ({ ...current, current: !current.current }))} />
            <PasswordField id="new-password" label="New Password" value={password.next} onChange={updatePassword('next')} error={passwordErrors.next} autoComplete="new-password" visible={passwordVisibility.next} onToggle={() => setPasswordVisibility(current => ({ ...current, next: !current.next }))} />
            <PasswordField id="confirm-new-password" label="Confirm New Password" value={password.confirm} onChange={updatePassword('confirm')} error={passwordErrors.confirm} autoComplete="new-password" visible={passwordVisibility.confirm} onToggle={() => setPasswordVisibility(current => ({ ...current, confirm: !current.confirm }))} />
          </div>
          {passwordNotice && <p className="patient-profile-notice" role="status">{passwordNotice}</p>}
          <div className="patient-profile-actions"><button type="submit" className="patient-primary-action">Change Password</button></div>
        </form>
      </main>
    </div>
  </div>
}
