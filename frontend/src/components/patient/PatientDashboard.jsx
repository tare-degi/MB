import { useContext, useEffect, useState } from 'react'
import './PatientDashboard.css'
import './PatientClinicRegistration.css'
import { AuthContext } from '../../context/AuthContext.jsx'
import { apiGet } from '../../api/client.js'
import {
  fetchClinicRegistrationStatus,
  mapProfileRegistrationStatus,
} from '../../api/patientClinicRegistration.js'
import {
  fetchPatientUnreadCount,
  formatUnreadBadgeCount,
  PATIENT_NOTIFICATIONS_UPDATED_EVENT,
} from '../../api/patientNotifications.js'

export const Icon = ({ name, size = 20 }) => {
  const common = { width: size, height: size, viewBox: '0 0 24 24', fill: 'none', stroke: 'currentColor', strokeWidth: 1.7, strokeLinecap: 'round', strokeLinejoin: 'round', 'aria-hidden': true }
  const paths = {
    dashboard: <><rect x="3" y="3" width="8" height="8" rx="2" /><rect x="13" y="3" width="8" height="5" rx="2" /><rect x="13" y="10" width="8" height="11" rx="2" /><rect x="3" y="13" width="8" height="8" rx="2" /></>,
    doctors: <><circle cx="9" cy="8" r="4" /><path d="M3 21v-2a6 6 0 0 1 12 0v2M16 4.5a4 4 0 0 1 0 7.5M18 15a5 5 0 0 1 3 4.5V21" /></>,
    calendar: <><rect x="3" y="5" width="18" height="16" rx="2" /><path d="M16 3v4M8 3v4M3 10h18" /></>,
    person: <><circle cx="12" cy="8" r="4" /><path d="M4 21a8 8 0 0 1 16 0" /></>,
    bell: <><path d="M18 8a6 6 0 0 0-12 0c0 7-3 7-3 9h18c0-2-3-2-3-9M10 21h4" /></>,
    arrow: <><path d="M5 12h14M13 6l6 6-6 6" /></>,
    pin: <><path d="M20 10c0 5-8 12-8 12S4 15 4 10a8 8 0 1 1 16 0Z" /><circle cx="12" cy="10" r="2.5" /></>,
    clock: <><circle cx="12" cy="12" r="9" /><path d="M12 7v5l3 2" /></>,
    check: <path d="m5 12 4 4L19 6" />,
    heart: <path d="M20.8 8.8c0 5.1-8.8 11-8.8 11s-8.8-5.9-8.8-11A4.8 4.8 0 0 1 12 6a4.8 4.8 0 0 1 8.8 2.8Z" />,
    plus: <><path d="M12 5v14M5 12h14" /></>,
    close: <path d="m6 6 12 12M18 6 6 18" />,
    chevronDown: <path d="m6 9 6 6 6-6" />,
    logout: <><path d="M10 4H7v16h3M15 8l4 4-4 4M19 12H9" /></>
  }
  return <svg {...common}>{paths[name]}</svg>
}

function formatAppointmentDate(value) {
  if (!value) return 'Date unavailable'
  const date = new Date(`${String(value).slice(0, 10)}T12:00:00`)
  return Number.isNaN(date.getTime()) ? 'Date unavailable' : new Intl.DateTimeFormat('en', { weekday: 'short', month: 'short', day: 'numeric' }).format(date)
}

function SummaryCard({ icon, label, value, note, tone }) {
  return <article className={`patient-summary-card ${tone}`}>
    <span className="patient-summary-icon"><Icon name={icon} size={19} /></span>
    <span className="patient-summary-label">{label}</span>
    <strong>{value}</strong>
    <span className="patient-summary-note">{note}</span>
  </article>
}

export function PatientSidebar({ activePage = 'dashboard' }) {
  const { error: authError, logout } = useContext(AuthContext)
  const [signingOut, setSigningOut] = useState(false)

  async function handleLogoutClick() {
    if (signingOut) return
    setSigningOut(true)
    // The context logout posts /api/auth/logout first, clears client state
    // only after the server confirms, then performs a full-page replacement
    // to the public home page. On failure it reports the context error and
    // returns false, so the button re-enables and the alert below stays the
    // only feedback — no false success is shown.
    const signedOut = await logout()
    if (!signedOut) setSigningOut(false)
  }

  return <aside className="patient-sidebar" aria-label="Patient navigation">
    <span className="patient-sidebar-label">PATIENT MENU</span>
    <nav>
      <a className={activePage === 'dashboard' ? 'active' : undefined} href="/patient/dashboard" aria-current={activePage === 'dashboard' ? 'page' : undefined}><Icon name="dashboard" />Dashboard</a>
      <a href="/doctors?from=patient-dashboard"><Icon name="doctors" />Find Doctors</a>
      <a className={activePage === 'appointments' ? 'active' : undefined} href="/patient/appointments" aria-current={activePage === 'appointments' ? 'page' : undefined}><Icon name="calendar" />My Appointments</a>
      <a className={activePage === 'offers' ? 'active' : undefined} href="/patient/offers" aria-current={activePage === 'offers' ? 'page' : undefined}><Icon name="calendar" />Appointment Offers</a>
      <a className={activePage === 'profile' ? 'active' : undefined} href="/patient/profile" aria-current={activePage === 'profile' ? 'page' : undefined}><Icon name="person" />Profile</a>
      <a className={activePage === 'clinic-registration' ? 'active' : undefined} href="/patient/clinic-registration" aria-current={activePage === 'clinic-registration' ? 'page' : undefined}><Icon name="check" />Clinic Registration</a>
      <a className={activePage === 'notifications' ? 'active' : undefined} href="/patient/notifications" aria-current={activePage === 'notifications' ? 'page' : undefined}><Icon name="bell" />Notifications</a>
      <button type="button" className="patient-side-logout" onClick={handleLogoutClick} disabled={signingOut} aria-label="Log out of Carepoint">
        <Icon name="logout" />{signingOut ? 'Signing out…' : 'Logout'}
      </button>
      {authError && <p className="patient-side-logout-error" role="alert">{authError}</p>}
    </nav>
    <div className="patient-sidebar-help"><span className="patient-help-icon"><Icon name="plus" size={17} /></span><b>Here for your health</b><p>Your care journey starts with one small step.</p></div>
  </aside>
}

export function PatientDashboardTopbar() {
  const { user, isPatient } = useContext(AuthContext)
  const [unreadCount, setUnreadCount] = useState(0)
  const name = user?.name || 'Patient'
  const initials = user?.initials || 'PT'

  useEffect(() => {
    if (!isPatient) return undefined
    let active = true

    const refreshUnread = () => {
      fetchPatientUnreadCount()
        .then(count => {
          if (active) setUnreadCount(count)
        })
        .catch(() => {})
    }

    refreshUnread()
    const onUpdated = () => refreshUnread()
    const onVisibility = () => {
      if (typeof document !== 'undefined' && document.visibilityState === 'visible') {
        refreshUnread()
      }
    }

    window.addEventListener(PATIENT_NOTIFICATIONS_UPDATED_EVENT, onUpdated)
    document.addEventListener('visibilitychange', onVisibility)
    const timer = window.setInterval(refreshUnread, 60_000)

    return () => {
      active = false
      window.removeEventListener(PATIENT_NOTIFICATIONS_UPDATED_EVENT, onUpdated)
      document.removeEventListener('visibilitychange', onVisibility)
      window.clearInterval(timer)
    }
  }, [isPatient])

  const visibleUnreadCount = isPatient ? unreadCount : 0
  const badgeText = formatUnreadBadgeCount(visibleUnreadCount)
  const bellLabel = visibleUnreadCount > 0 ? `Notifications, ${visibleUnreadCount} unread` : 'Notifications'

  return <header className="patient-dashboard-topbar">
    <a href="/" className="patient-brand" aria-label="Carepoint home"><span>+</span>Carepoint</a>
    <div className="patient-topbar-actions">
      <a href="/patient/notifications" className="patient-notification-button" id="patient-notifications" aria-label={bellLabel}>
        <Icon name="bell" />
        {badgeText && (
          <span className="patient-notification-badge" aria-hidden="true">{badgeText}</span>
        )}
      </a>
      <a href="/patient/profile" className="patient-avatar-link" id="patient-profile" aria-label={`${name} profile`}><span className="patient-avatar">{initials}</span><span className="patient-avatar-name"><b>{name}</b><small>Patient account</small></span><span className="patient-avatar-chevron"><Icon name="chevronDown" size={16} /></span></a>
    </div>
  </header>
}

function AppointmentCard({ appointment, doctor }) {
  return <article className="patient-appointment-card">
    <div className="patient-appointment-date"><b>{formatAppointmentDate(appointment.scheduledDate)}</b><span>{String(appointment.scheduledTime ?? '').slice(0, 5) || 'Time unavailable'}</span></div>
    <span className="patient-avatar" aria-hidden="true"><Icon name="person" /></span>
    <div className="patient-appointment-info"><h3>{doctor.name || 'Doctor profile unavailable'}</h3><p>{doctor.specialty || 'Specialty not provided'}</p><span className="patient-appointment-location"><Icon name="pin" size={14} />{doctor.practiceLocation || 'Location not provided'}</span></div>
    <span className="patient-appointment-status"><i />{appointment.status}</span>
    <span className="patient-view-details">{appointment.reference}</span>
  </article>
}

export default function PatientDashboard() {
  const { user } = useContext(AuthContext)
  const [appointments, setAppointments] = useState([])
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState('')
  const [pcrSubmission, setPcrSubmission] = useState(undefined)
  const [pcrError, setPcrError] = useState('')
  const name = user?.name || ''
  const statusLabel = value => ({ pending: 'Pending', confirmed: 'Confirmed', rejected: 'Not accepted', rescheduled: 'Rescheduled', cancelled: 'Cancelled', completed: 'Completed', no_show: 'Missed' }[value] || value)
  const today = new Date().toISOString().slice(0, 10)
  const upcoming = appointments.filter(item => item.scheduledDate >= today && ['pending', 'confirmed', 'rescheduled'].includes(item.status))
  const completed = appointments.filter(item => ['completed', 'no_show'].includes(item.status)).length
  const cancelled = appointments.filter(item => ['cancelled', 'rejected'].includes(item.status)).length

  useEffect(() => {
    let active = true
    apiGet('/api/patient/appointments')
      .then(({ appointments: rows }) => { if (active) setAppointments(Array.isArray(rows) ? rows : []) })
      .catch(() => { if (active) setLoadError('Your appointments could not be loaded. Please try again later.') })
      .finally(() => { if (active) setLoading(false) })
    fetchClinicRegistrationStatus()
      .then(({ submission }) => { if (active) setPcrSubmission(submission ?? null) })
      .catch(() => { if (active) setPcrError('Clinic registration status could not be loaded.') })
    return () => { active = false }
  }, [])

  const pcrStatus = pcrSubmission !== undefined ? mapProfileRegistrationStatus(pcrSubmission) : null

  return <div className="patient-dashboard" id="patient-dashboard">
    <PatientDashboardTopbar />
    <div className="patient-dashboard-shell">
      <PatientSidebar />
      <main className="patient-dashboard-main">
        <div className="patient-dashboard-heading"><div><span className="patient-overline">PATIENT DASHBOARD</span><h1>{name || 'Your account'}</h1><p>Your account and appointment information from Carepoint.</p></div><a className="patient-primary-action" href="/doctors?from=patient-dashboard"><Icon name="plus" size={18} />Find a doctor</a></div>
        {pcrError ? (
          <div className="patient-pcr-banner" role="alert"><div className="patient-pcr-banner-copy"><strong>Clinic registration</strong><p>{pcrError}</p></div><a className="patient-pcr-link" href="/patient/clinic-registration">Open clinic registration</a></div>
        ) : pcrStatus ? (
          <div className={`patient-pcr-banner ${pcrStatus.tone}`} role="status">
            <div className="patient-pcr-banner-copy">
              <strong>Clinic registration: {pcrStatus.label}</strong>
              <p>
                {pcrStatus.code === 'active'
                  ? 'Your clinic registration is approved. You can book appointments.'
                  : pcrStatus.code === 'rejected'
                    ? `Rejected: ${pcrSubmission?.feedback || 'Please review feedback and resubmit.'}`
                    : pcrStatus.code === 'under_review'
                      ? 'Your submission is under review by an administrator.'
                      : 'Submit your clinic registration card to unlock appointment booking.'}
              </p>
            </div>
            <a className="patient-pcr-link" href="/patient/clinic-registration">
              {pcrStatus.code === 'active' ? 'View registration' : pcrStatus.code === 'rejected' ? 'Review & resubmit' : 'Manage registration'}
            </a>
          </div>
        ) : null}
        <section className="patient-summary-grid" aria-label="Appointment summary">
          <SummaryCard icon="calendar" label="Upcoming appointments" value={loading ? '—' : upcoming.length} note="From your appointment history" tone="green" />
          <SummaryCard icon="check" label="Completed visits" value={loading ? '—' : completed} note="Recorded in Carepoint" tone="blue" />
          <SummaryCard icon="close" label="Cancelled or declined" value={loading ? '—' : cancelled} note="Recorded in Carepoint" tone="peach" />
        </section>
        <section className="patient-section" id="appointments">
          <div className="patient-section-heading"><div><span className="patient-overline">STAY ON TRACK</span><h2>Upcoming appointments</h2></div></div>
          {loadError ? <p role="alert">{loadError}</p> : loading ? <p role="status">Loading appointments…</p> : <div className="patient-appointments-list">{upcoming.length ? upcoming.map(appointment => <AppointmentCard key={appointment.id} appointment={{ ...appointment, status: statusLabel(appointment.status) }} doctor={appointment.doctor} />) : <div className="patient-empty-state"><Icon name="calendar" /><b>No upcoming appointments</b><p>Your upcoming Carepoint appointments will appear here.</p><a href="/doctors?from=patient-dashboard">Find a doctor</a></div>}</div>}
        </section>
      </main>
    </div>
    <div className="page-return-area patient-dashboard-return"><a className="page-return-button" href="/">Back to Home</a></div>
  </div>
}
