import { useContext } from 'react'
import './PatientDashboard.css'
import { daysFromToday, loadAppointmentsForPatient } from '../../data/appointments.js'
import { AuthContext } from '../../context/AuthContext.jsx'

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
    chevronDown: <path d="m6 9 6 6 6-6" />
  }
  return <svg {...common}>{paths[name]}</svg>
}

const demoAppointments = [
  { id: 'PD-A1', doctorId: '1', dateOffset: 4, time: '10:30 AM', status: 'Confirmed' },
  { id: 'PD-A2', doctorId: '2', dateOffset: 9, time: '02:15 PM', status: 'Confirmed' },
]

function formatAppointmentDate(offset) {
  const date = new Date()
  date.setDate(date.getDate() + offset)
  return new Intl.DateTimeFormat('en', { weekday: 'short', month: 'short', day: 'numeric' }).format(date)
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
  return <aside className="patient-sidebar" aria-label="Patient navigation">
    <span className="patient-sidebar-label">PATIENT MENU</span>
    <nav>
      <a className={activePage === 'dashboard' ? 'active' : undefined} href="/patient/dashboard" aria-current={activePage === 'dashboard' ? 'page' : undefined}><Icon name="dashboard" />Dashboard</a>
      <a href="/doctors?from=patient-dashboard"><Icon name="doctors" />Find Doctors</a>
      <a className={activePage === 'appointments' ? 'active' : undefined} href="/patient/appointments" aria-current={activePage === 'appointments' ? 'page' : undefined}><Icon name="calendar" />My Appointments</a>
      <a className={activePage === 'profile' ? 'active' : undefined} href="/patient/profile" aria-current={activePage === 'profile' ? 'page' : undefined}><Icon name="person" />Profile</a>
      <a className={activePage === 'notifications' ? 'active' : undefined} href="/patient/notifications" aria-current={activePage === 'notifications' ? 'page' : undefined}><Icon name="bell" />Notifications<span className="patient-nav-dot" /></a>
    </nav>
    <div className="patient-sidebar-help"><span className="patient-help-icon"><Icon name="plus" size={17} /></span><b>Here for your health</b><p>Your care journey starts with one small step.</p></div>
  </aside>
}

export function PatientDashboardTopbar() {
  const { user } = useContext(AuthContext)
  const name = user?.name || 'Patient'
  const initials = user?.initials || 'PT'
  return <header className="patient-dashboard-topbar">
    <a href="/" className="patient-brand" aria-label="Carepoint home"><span>+</span>Carepoint</a>
    <div className="patient-topbar-actions">
      <a href="/patient/notifications" className="patient-notification-button" id="patient-notifications" aria-label="Notifications"><Icon name="bell" /><i /></a>
      <a href="/patient/profile" className="patient-avatar-link" id="patient-profile" aria-label={`${name} profile`}><span className="patient-avatar">{initials}</span><span className="patient-avatar-name"><b>{name}</b><small>Patient account</small></span><span className="patient-avatar-chevron"><Icon name="chevronDown" size={16} /></span></a>
    </div>
  </header>
}

function AppointmentCard({ appointment, doctor }) {
  if (!doctor) return null
  return <article className="patient-appointment-card">
    <div className="patient-appointment-date"><b>{formatAppointmentDate(appointment.dateOffset)}</b><span>{appointment.time}</span></div>
    <img src={doctor.image} alt="" />
    <div className="patient-appointment-info"><h3>{doctor.name}</h3><p>{doctor.specialty}</p><span className="patient-appointment-location"><Icon name="pin" size={14} />{doctor.location}</span></div>
    <span className="patient-appointment-status"><i />{appointment.status}</span>
    <a className="patient-view-details" href={`/doctors/${doctor.id}`}>View Details <Icon name="arrow" size={15} /></a>
  </article>
}

function RecommendedDoctor({ doctor }) {
  return <article className="patient-recommended-card">
    <div className={`patient-doctor-photo ${doctor.color}`}><img src={doctor.image} alt={doctor.name} /><span className="patient-doctor-availability"><i />{doctor.availability}</span></div>
    <div className="patient-recommended-info"><div><h3>{doctor.name}</h3><p>{doctor.specialty}</p></div><span className="patient-doctor-rating"><span aria-hidden="true">★</span> {doctor.rating}</span></div>
    <a href={`/doctors/${doctor.id}`} className="patient-profile-link">View Profile <Icon name="arrow" size={15} /></a>
  </article>
}

export default function PatientDashboard({ doctors }) {
  const { user } = useContext(AuthContext)
  const name = user?.name || 'Alex Morgan'
  const recommendedDoctors = doctors.filter(doctor => doctor.availability === 'Available').slice(0, 3)
  const savedStatusLabels = { PENDING: 'Pending', CONFIRMED: 'Confirmed', RESCHEDULED: 'Rescheduled', CANCELLED: 'Cancelled', COMPLETED: 'Completed' }
  const appointments = [
    ...loadAppointmentsForPatient().map(appointment => ({ appointment: { id: appointment.id, doctorId: appointment.doctorId, dateOffset: daysFromToday(appointment.date), time: appointment.time, type: appointment.type, status: savedStatusLabels[appointment.status] || appointment.status }, doctor: doctors.find(doctor => doctor.id === appointment.doctorId) })),
    ...demoAppointments.map(appointment => ({ appointment, doctor: doctors.find(doctor => doctor.id === appointment.doctorId) })),
  ].filter(item => item.doctor)

  return <div className="patient-dashboard" id="patient-dashboard">
    <PatientDashboardTopbar />
    <div className="patient-dashboard-shell">
      <PatientSidebar />
      <main className="patient-dashboard-main">
        <div className="patient-dashboard-heading"><div><span className="patient-overline">THURSDAY, {new Intl.DateTimeFormat('en', { month: 'long', day: 'numeric', year: 'numeric' }).format(new Date()).toUpperCase()}</span><h1>{name}</h1><p>Here’s a look at your care journey. We’re glad you’re here.</p></div><a className="patient-primary-action" href="/doctors?from=patient-dashboard"><Icon name="plus" size={18} />Book an appointment</a></div>
        <div className="patient-demo-note"><span>DEMO</span> Sample dashboard information is shown for preview.</div>
        <section className="patient-summary-grid" aria-label="Appointment summary">
          <SummaryCard icon="calendar" label="Upcoming appointments" value="2" note="Next visit in 4 days" tone="green" />
          <SummaryCard icon="check" label="Completed appointments" value="8" note="Your care progress" tone="blue" />
          <SummaryCard icon="close" label="Cancelled appointments" value="1" note="This year" tone="peach" />
          <SummaryCard icon="heart" label="Favorite doctors" value="4" note="Saved to your list" tone="purple" />
        </section>
        <section className="patient-section" id="appointments">
          <div className="patient-section-heading"><div><span className="patient-overline">STAY ON TRACK</span><h2>Upcoming appointments</h2></div></div>
          <div className="patient-appointments-list">{appointments.length ? appointments.map(({ appointment, doctor }) => <AppointmentCard key={appointment.id} appointment={appointment} doctor={doctor} />) : <div className="patient-empty-state"><Icon name="calendar" /><b>No upcoming appointments</b><p>When you book a visit, it will appear here.</p><a href="/doctors?from=patient-dashboard">Find a doctor</a></div>}</div>
        </section>
        <section className="patient-section patient-recommendations">
          <div className="patient-section-heading"><div><span className="patient-overline">CARE YOU CAN COUNT ON</span><h2>Recommended doctors</h2></div></div>
          <div className="patient-recommended-grid">{recommendedDoctors.map(doctor => <RecommendedDoctor key={doctor.id} doctor={doctor} />)}</div>
        </section>
      </main>
    </div>
    <div className="page-return-area patient-dashboard-return"><a className="page-return-button" href="/">Back to Home</a></div>
  </div>
}
