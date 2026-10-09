import { useRef, useState } from 'react'
import SelectDropdown from '../common/SelectDropdown.jsx'
import { Icon } from '../patient/PatientDashboard.jsx'
import { DoctorHeader, DoctorSidebar } from './DoctorDashboard.jsx'
import { loadDoctorAvailability } from './doctorDemoState.js'
import './DoctorProfile.css'

const profileStorageKey = 'carepoint-demo-doctor-profile'
const specialties = ['Cardiology', 'Dermatology', 'Pediatrics', 'Neurology', 'Dentistry', 'General Medicine', 'Orthopedics', 'Psychiatry', 'Gynecology', 'Ophthalmology', 'ENT']
const initialProfile = {
  fullName: 'Dr. Sarah Ahmed',
  email: 'sarah.ahmed@example.com',
  phone: '+251 911 234 567',
  specialty: 'Cardiology',
  license: 'DEMO-ET-04721',
  experienceYears: '8',
  consultationFee: '850',
  location: 'Wolayita Sodo, Ethiopia',
  biography: 'A demo cardiologist profile focused on clear communication, preventive care, and supporting patients through every step of their heart-health journey.',
  educationDegree: 'Doctor of Medicine (demo)',
  educationInstitution: 'Sample Medical University',
  educationYear: '2014',
  experienceTitle: 'Cardiology Consultant (demo)',
  experienceOrganization: 'Community Health Practice',
  experiencePeriod: '2018 – Present',
  photo: '',
}

function loadProfile() {
  try {
    const saved = window.sessionStorage.getItem(profileStorageKey)
    return saved ? { ...initialProfile, ...JSON.parse(saved) } : initialProfile
  } catch {
    return initialProfile
  }
}

function VisibilityIcon({ visible }) {
  return <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.7" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    {visible ? <><path d="m3 3 18 18M10.6 10.6a2 2 0 0 0 2.8 2.8" /><path d="M9.9 5.2A10.8 10.8 0 0 1 12 5c5.2 0 8.8 4.2 10 7-.4 1-1.3 2.2-2.5 3.3M6.2 6.2C3.9 7.7 2.5 10 2 12c1.2 2.8 4.8 7 10 7 1.1 0 2.1-.2 3-.6" /></> : <><path d="M2 12s3.6-7 10-7 10 7 10 7-3.6 7-10 7S2 12 2 12Z" /><circle cx="12" cy="12" r="3" /></>}
  </svg>
}

function ProfileField({ id, label, value, onChange, editing, error, type = 'text', multiline = false, readOnlyValue }) {
  return <div className="doctor-profile-field">
    <label htmlFor={id}>{label}</label>
    {editing ? multiline ? <textarea id={id} value={value} onChange={onChange} rows="4" aria-invalid={Boolean(error)} /> : <input id={id} type={type} value={value} onChange={onChange} aria-invalid={Boolean(error)} /> : <p className="doctor-profile-value">{readOnlyValue ?? value ?? 'Not provided'}</p>}
    {error && <span className="doctor-profile-error" role="alert">{error}</span>}
  </div>
}

function PasswordField({ id, label, value, onChange, visible, onToggle, error, autoComplete }) {
  return <div className="doctor-profile-field">
    <label htmlFor={id}>{label}</label>
    <div className="doctor-profile-password-input"><input id={id} type={visible ? 'text' : 'password'} autoComplete={autoComplete} value={value} onChange={onChange} aria-invalid={Boolean(error)} aria-describedby={error ? `${id}-error` : undefined} /><button type="button" className="doctor-profile-visibility" onClick={onToggle} aria-label={`${visible ? 'Hide' : 'Show'} ${label}`} aria-pressed={visible}><VisibilityIcon visible={visible} /></button></div>
    {error && <span className="doctor-profile-error" id={`${id}-error`} role="alert">{error}</span>}
  </div>
}

function ProfileSection({ eyebrow, title, description, children, className = '' }) {
  return <section className={`doctor-profile-panel ${className}`}><div className="doctor-profile-section-heading"><div><span className="patient-overline">{eyebrow}</span><h2>{title}</h2>{description && <p>{description}</p>}</div></div>{children}</section>
}

export default function DoctorProfile() {
  const [profile, setProfile] = useState(loadProfile)
  const [draft, setDraft] = useState(profile)
  const [editing, setEditing] = useState(false)
  const [availability] = useState(loadDoctorAvailability)
  const [errors, setErrors] = useState({})
  const [profileNotice, setProfileNotice] = useState('')
  const [photoError, setPhotoError] = useState('')
  const photoInput = useRef(null)
  const [password, setPassword] = useState({ current: '', next: '', confirm: '' })
  const [passwordVisibility, setPasswordVisibility] = useState({ current: false, next: false, confirm: false })
  const [passwordErrors, setPasswordErrors] = useState({})
  const [passwordNotice, setPasswordNotice] = useState('')

  const updateDraft = key => event => setDraft(current => ({ ...current, [key]: event.target.value }))
  const updatePassword = key => event => setPassword(current => ({ ...current, [key]: event.target.value }))
  const startEditing = () => { setDraft(profile); setErrors({}); setPhotoError(''); setProfileNotice(''); setEditing(true) }
  const cancelEditing = () => { setDraft(profile); setErrors({}); setPhotoError(''); setProfileNotice(''); setEditing(false) }

  const saveProfile = event => {
    event.preventDefault()
    const nextErrors = {}
    if (!draft.fullName.trim()) nextErrors.fullName = 'Enter your full name.'
    if (!draft.email.trim()) nextErrors.email = 'Enter your email address.'
    else if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(draft.email.trim())) nextErrors.email = 'Enter a valid email address.'
    if (!draft.phone.trim()) nextErrors.phone = 'Enter your phone number.'
    if (!specialties.includes(draft.specialty)) nextErrors.specialty = 'Choose a valid specialty.'
    if (!draft.license.trim()) nextErrors.license = 'Enter your medical license number.'
    if (draft.experienceYears === '' || !Number.isFinite(Number(draft.experienceYears)) || Number(draft.experienceYears) < 0) nextErrors.experienceYears = 'Enter a valid number of years.'
    if (draft.consultationFee === '' || !Number.isFinite(Number(draft.consultationFee)) || Number(draft.consultationFee) < 0) nextErrors.consultationFee = 'Enter a valid consultation fee.'
    if (!draft.location.trim()) nextErrors.location = 'Enter your work location.'
    if (!draft.biography.trim()) nextErrors.biography = 'Add a short professional biography.'
    if (!draft.educationDegree.trim()) nextErrors.educationDegree = 'Enter your degree.'
    if (!draft.educationInstitution.trim()) nextErrors.educationInstitution = 'Enter your institution.'
    if (!/^\d{4}$/.test(draft.educationYear) || Number(draft.educationYear) > new Date().getFullYear()) nextErrors.educationYear = 'Enter a valid graduation year.'
    if (!draft.experienceTitle.trim()) nextErrors.experienceTitle = 'Enter your role.'
    if (!draft.experienceOrganization.trim()) nextErrors.experienceOrganization = 'Enter an organization.'
    if (!draft.experiencePeriod.trim()) nextErrors.experiencePeriod = 'Enter an experience period.'
    setErrors(nextErrors)
    if (Object.keys(nextErrors).length) return

    const updated = { ...draft, fullName: draft.fullName.trim(), email: draft.email.trim(), phone: draft.phone.trim(), license: draft.license.trim(), location: draft.location.trim(), biography: draft.biography.trim() }
    setProfile(updated)
    setDraft(updated)
    try {
      window.sessionStorage.setItem(profileStorageKey, JSON.stringify(updated))
      setProfileNotice('Profile updated for this demo session. Changes are not stored by a backend.')
    } catch {
      setProfileNotice('Profile updated in page state. Browser session storage is unavailable.')
    }
    setEditing(false)
  }

  const selectPhoto = event => {
    const file = event.target.files?.[0]
    if (!file) return
    if (!file.type.startsWith('image/')) { setPhotoError('Choose an image file.'); event.target.value = ''; return }
    if (file.size > 2 * 1024 * 1024) { setPhotoError('Choose an image smaller than 2 MB.'); event.target.value = ''; return }
    const reader = new FileReader()
    reader.onload = () => { setDraft(current => ({ ...current, photo: String(reader.result || '') })); setPhotoError('') }
    reader.onerror = () => setPhotoError('This image could not be previewed. Try another file.')
    reader.readAsDataURL(file)
    event.target.value = ''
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
    setPasswordNotice('The entries passed demo validation. Your real account password has not been changed; backend account services are required.')
  }

  const activeProfile = editing ? draft : profile
  const initials = activeProfile.fullName.split(/\s+/).filter(Boolean).slice(0, 2).map(part => part[0]).join('').toUpperCase()
  const availabilityClass = availability.toLowerCase().replace(' ', '-')
  return <div className="patient-dashboard doctor-dashboard doctor-profile-page">
    <DoctorHeader unreadCount={0} />
    <div className="patient-dashboard-shell">
      <DoctorSidebar activePage="profile" />
      <main className="patient-dashboard-main doctor-dashboard-main doctor-profile-main">
        <a href="/doctor/dashboard" className="doctor-profile-back"><Icon name="arrow" size={15} />Back to Dashboard</a>
        <section className="doctor-profile-hero" aria-label="Doctor profile">
          <div className="doctor-profile-avatar">{activeProfile.photo ? <img src={activeProfile.photo} alt={`${activeProfile.fullName} profile`} /> : initials || 'D'}</div>
          <div className="doctor-profile-hero-copy"><span className="patient-overline">PROFESSIONAL PROFILE</span><h1>{activeProfile.fullName}</h1><div className="doctor-profile-identity"><span>{activeProfile.specialty}</span><span className="doctor-profile-role">Doctor</span><span className={`doctor-availability-indicator ${availabilityClass}`}><i />{availability}</span></div></div>
          {!editing ? <button type="button" className="patient-profile-edit" onClick={startEditing}><Icon name="person" size={17} />Edit Profile</button> : <div className="doctor-profile-photo-actions"><input ref={photoInput} type="file" accept="image/*" onChange={selectPhoto} hidden /><button type="button" className="patient-profile-cancel" onClick={() => photoInput.current?.click()}>Change Photo</button><button type="button" className="doctor-profile-remove-photo" onClick={() => { setDraft(current => ({ ...current, photo: '' })); setPhotoError('') }} disabled={!draft.photo}>Remove Photo</button></div>}
        </section>
        <p className="doctor-profile-demo-note">Sample profile information for demonstration only. Professional credentials and experience are not verified.</p>
        {photoError && <p className="doctor-profile-error doctor-profile-photo-error" role="alert">{photoError}</p>}
        <div className="doctor-profile-status-link"><span>Availability is managed in your schedule.</span><a href="/doctor/schedule">Manage Schedule <Icon name="arrow" size={14} /></a><a href="/doctor/qualifications">Qualification documents <Icon name="arrow" size={14} /></a></div>
        {profileNotice && <p className="doctor-profile-notice" role="status">{profileNotice}</p>}

        <form onSubmit={saveProfile} noValidate>
          <ProfileSection eyebrow="YOUR PRACTICE" title="Professional Information" description="Keep your professional details current." className="doctor-profile-edit-panel">
            <div className="doctor-profile-fields">
              <ProfileField id="doctor-full-name" label="Full Name" value={activeProfile.fullName} onChange={updateDraft('fullName')} editing={editing} error={errors.fullName} />
              <div className="doctor-profile-field">{editing ? <SelectDropdown label="Specialty" value={draft.specialty} options={specialties} onChange={value => setDraft(current => ({ ...current, specialty: value }))} error={errors.specialty} required searchable /> : <><span className="doctor-profile-label">Specialty</span><p className="doctor-profile-value">{profile.specialty}</p></>}</div>
              <ProfileField id="doctor-license" label="Medical License Number" value={activeProfile.license} onChange={updateDraft('license')} editing={editing} error={errors.license} />
              <ProfileField id="doctor-experience-years" label="Years of Experience" type="number" value={activeProfile.experienceYears} onChange={updateDraft('experienceYears')} editing={editing} error={errors.experienceYears} />
              <ProfileField id="doctor-consultation-fee" label="Consultation Fee (ETB)" type="number" value={activeProfile.consultationFee} onChange={updateDraft('consultationFee')} editing={editing} error={errors.consultationFee} />
              <ProfileField id="doctor-location" label="Clinic / Work Location" value={activeProfile.location} onChange={updateDraft('location')} editing={editing} error={errors.location} />
            </div>
          </ProfileSection>

          <ProfileSection eyebrow="CONTACT DETAILS" title="Contact Information" description="These details are part of your demo profile.">
            <div className="doctor-profile-fields doctor-profile-contact-fields">
              <ProfileField id="doctor-email" label="Email Address" type="email" value={activeProfile.email} onChange={updateDraft('email')} editing={editing} error={errors.email} />
              <ProfileField id="doctor-phone" label="Phone Number" type="tel" value={activeProfile.phone} onChange={updateDraft('phone')} editing={editing} error={errors.phone} />
            </div>
          </ProfileSection>

          <ProfileSection eyebrow="EDUCATION" title="Education">
            <div className="doctor-profile-fields">
              <ProfileField id="doctor-degree" label="Medical Degree" value={activeProfile.educationDegree} onChange={updateDraft('educationDegree')} editing={editing} error={errors.educationDegree} />
              <ProfileField id="doctor-university" label="University" value={activeProfile.educationInstitution} onChange={updateDraft('educationInstitution')} editing={editing} error={errors.educationInstitution} />
              <ProfileField id="doctor-graduation-year" label="Graduation Year" type="number" value={activeProfile.educationYear} onChange={updateDraft('educationYear')} editing={editing} error={errors.educationYear} />
            </div>
            <p className="doctor-profile-demo-caption">Sample education information for demonstration only; credentials are not verified.</p>
          </ProfileSection>

          <ProfileSection eyebrow="CAREER" title="Professional Experience">
            <div className="doctor-profile-fields">
              <ProfileField id="doctor-experience-title" label="Position / Role" value={activeProfile.experienceTitle} onChange={updateDraft('experienceTitle')} editing={editing} error={errors.experienceTitle} />
              <ProfileField id="doctor-experience-organization" label="Organization" value={activeProfile.experienceOrganization} onChange={updateDraft('experienceOrganization')} editing={editing} error={errors.experienceOrganization} />
              <ProfileField id="doctor-experience-period" label="Period" value={activeProfile.experiencePeriod} onChange={updateDraft('experiencePeriod')} editing={editing} error={errors.experiencePeriod} />
            </div>
            <p className="doctor-profile-demo-caption">Sample experience information for demonstration only.</p>
          </ProfileSection>

          <ProfileSection eyebrow="ABOUT" title="Biography">
            <ProfileField id="doctor-biography" label="Professional Biography" value={activeProfile.biography} onChange={updateDraft('biography')} editing={editing} error={errors.biography} multiline />
          </ProfileSection>

          {editing && <div className="doctor-profile-actions"><button type="button" className="patient-profile-cancel" onClick={cancelEditing}>Cancel</button><button type="submit" className="patient-primary-action">Save Changes</button></div>}
        </form>

        <form className="doctor-profile-panel doctor-profile-password-panel" onSubmit={changePassword} noValidate>
          <div className="doctor-profile-section-heading"><div><span className="patient-overline">ACCOUNT SECURITY</span><h2>Change Password</h2><p>Demo validation only; password updates require backend account services.</p></div></div>
          <div className="doctor-profile-password-fields">
            <PasswordField id="doctor-current-password" label="Current Password" value={password.current} onChange={updatePassword('current')} error={passwordErrors.current} autoComplete="current-password" visible={passwordVisibility.current} onToggle={() => setPasswordVisibility(current => ({ ...current, current: !current.current }))} />
            <PasswordField id="doctor-new-password" label="New Password" value={password.next} onChange={updatePassword('next')} error={passwordErrors.next} autoComplete="new-password" visible={passwordVisibility.next} onToggle={() => setPasswordVisibility(current => ({ ...current, next: !current.next }))} />
            <PasswordField id="doctor-confirm-password" label="Confirm New Password" value={password.confirm} onChange={updatePassword('confirm')} error={passwordErrors.confirm} autoComplete="new-password" visible={passwordVisibility.confirm} onToggle={() => setPasswordVisibility(current => ({ ...current, confirm: !current.confirm }))} />
          </div>
          {passwordNotice && <p className="doctor-profile-notice" role="status">{passwordNotice}</p>}
          <div className="doctor-profile-actions"><button type="submit" className="patient-primary-action">Change Password</button></div>
        </form>
      </main>
    </div>
  </div>
}
