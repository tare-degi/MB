import { useEffect, useState } from 'react'
import { apiGet } from '../../api/client.js'
import { Icon, PatientDashboardTopbar, PatientSidebar } from './PatientDashboard.jsx'
import './PatientProfile.css'

function ProfileField({ label, value }) {
  return <div className="patient-profile-field">
    <span className="patient-profile-field-label">{label}</span>
    <p className="patient-profile-value">{value || 'Not provided'}</p>
  </div>
}

function displayDate(value) {
  if (!value) return ''
  const date = new Date(`${String(value).slice(0, 10)}T12:00:00`)
  return Number.isNaN(date.getTime()) ? '' : new Intl.DateTimeFormat('en', { month: 'long', day: 'numeric', year: 'numeric' }).format(date)
}

export default function PatientProfile() {
  const [profile, setProfile] = useState(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')

  useEffect(() => {
    let active = true
    apiGet('/api/patient/profile')
      .then(({ profile: data }) => { if (active) setProfile(data ?? null) })
      .catch(() => { if (active) setError('Your account information could not be loaded. Please try again later.') })
      .finally(() => { if (active) setLoading(false) })
    return () => { active = false }
  }, [])

  const name = profile?.fullName || ''
  const initials = name.split(/\s+/).filter(Boolean).slice(0, 2).map(part => part[0]).join('').toUpperCase()
  const gender = profile?.gender ? `${profile.gender[0].toUpperCase()}${profile.gender.slice(1)}` : ''

  return <div className="patient-dashboard patient-profile-page">
    <PatientDashboardTopbar />
    <div className="patient-dashboard-shell">
      <PatientSidebar activePage="profile" />
      <main className="patient-dashboard-main patient-profile-main">
        <a href="/patient/dashboard" className="patient-profile-back"><Icon name="arrow" size={15} />Back to Dashboard</a>
        {error ? <p role="alert">{error}</p> : loading ? <p role="status">Loading your account information…</p> : profile ? <>
          <section className="patient-profile-hero" aria-label="Patient profile">
            <span className="patient-profile-avatar" aria-hidden="true">{initials || 'P'}</span>
            <div className="patient-profile-hero-copy"><span className="patient-overline">YOUR ACCOUNT</span><h1>{name}</h1><span className="patient-profile-role">Patient · {profile.status}</span></div>
          </section>

          <section className="patient-profile-panel" aria-label="Personal information">
            <div className="patient-profile-section-heading"><div><span className="patient-overline">PERSONAL DETAILS</span><h2>Personal Information</h2><p>Information currently associated with your Carepoint account.</p></div></div>
            <div className="patient-profile-fields">
              <ProfileField label="Full Name" value={profile.fullName} />
              <ProfileField label="Email Address" value={profile.email} />
              <ProfileField label="Phone Number" value={profile.phone} />
              <ProfileField label="Date of Birth" value={displayDate(profile.dateOfBirth)} />
              <ProfileField label="Gender" value={gender} />
              <ProfileField label="Address" value={profile.address} />
            </div>
          </section>

          <section className="patient-profile-panel patient-password-panel" aria-label="Account settings">
            <div className="patient-profile-section-heading"><div><span className="patient-overline">ACCOUNT SETTINGS</span><h2>Account security</h2><p>Password changes and notification preferences are not available through backend account APIs yet.</p></div></div>
            <p className="patient-profile-notice" role="status">This page shows current account information. Changes are unavailable until the account settings service is implemented.</p>
          </section>
        </> : <p role="status">Patient profile information is unavailable.</p>}
      </main>
    </div>
  </div>
}
