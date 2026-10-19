import { useMemo, useState } from 'react'
import SelectDropdown from '../common/SelectDropdown.jsx'
import { Icon } from '../patient/PatientDashboard.jsx'
import { useAuth } from '../../context/AuthContext.jsx'
import { loadDoctorAvailability, saveDoctorAvailability } from './doctorDemoState.js'
import { demoDoctor } from '../../data/doctorSubmissions.js'
import { daysFromToday, loadAppointmentsForDoctor } from '../../data/appointments.js'
import './DoctorDashboard.css'

const availabilityOptions = ['Available', 'Unavailable', 'On Leave']
const statusLabels = { PENDING: 'Pending', CONFIRMED: 'Confirmed', REJECTED: 'Rejected', RESCHEDULED: 'Rescheduled', CANCELLED: 'Cancelled', COMPLETED: 'Completed', NO_SHOW: 'No-show' }

const initialAppointments = [
  { id: 'DR-201', patient: 'Mekdes Tadesse', dayOffset: 0, time: '09:00 AM', type: 'In-person visit', reason: 'Cardiology follow-up', status: 'CONFIRMED', reference: 'CP-DR-201' },
  { id: 'DR-202', patient: 'Samuel Bekele', dayOffset: 0, time: '10:30 AM', type: 'Video consultation', reason: 'Heart health consultation', status: 'COMPLETED', reference: 'CP-DR-202' },
  { id: 'DR-203', patient: 'Hana Alemu', dayOffset: 0, time: '01:15 PM', type: 'In-person visit', reason: 'Blood pressure review', status: 'NO_SHOW', reference: 'CP-DR-203' },
  { id: 'DR-204', patient: 'Liya Fikru', dayOffset: 2, time: '09:30 AM', type: 'In-person visit', reason: 'New patient consultation', status: 'PENDING', reference: 'CP-DR-204' },
  { id: 'DR-205', patient: 'Dawit Kebede', dayOffset: 3, time: '11:00 AM', type: 'Video consultation', reason: 'Medication review', status: 'PENDING', reference: 'CP-DR-205' },
  { id: 'DR-206', patient: 'Rahel Worku', dayOffset: 4, time: '02:00 PM', type: 'In-person visit', reason: 'Cardiology follow-up', status: 'CONFIRMED', reference: 'CP-DR-206' },
  { id: 'DR-207', patient: 'Abel Girma', dayOffset: 6, time: '08:45 AM', type: 'Video consultation', reason: 'Review test results', status: 'CONFIRMED', reference: 'CP-DR-207' },
  { id: 'DR-208', patient: 'Selamawit Abebe', dayOffset: 8, time: '03:15 PM', type: 'In-person visit', reason: 'General cardiology visit', status: 'CANCELLED', reference: 'CP-DR-208' },
]

const initialDoctorNotifications = [
  { id: 'dn-1', title: 'New appointment request', description: 'Liya Fikru requested an in-person consultation.', time: "Today · 8:35 AM", read: false },
  { id: 'dn-2', title: 'Appointment reminder', description: 'Your 9:00 AM appointment with Mekdes Tadesse is coming up.', time: "Today · 7:30 AM", read: false },
  { id: 'dn-3', title: 'Appointment cancelled', description: 'An upcoming patient visit was cancelled.', time: "Yesterday · 3:10 PM", read: true },
]

function formatAppointmentDate(dayOffset) {
  const date = new Date()
  date.setDate(date.getDate() + dayOffset)
  return new Intl.DateTimeFormat('en', { weekday: 'short', month: 'short', day: 'numeric' }).format(date)
}

export function DoctorSidebar({ activePage = 'dashboard' }) {
  return <aside className="patient-sidebar doctor-sidebar" aria-label="Doctor navigation">
    <span className="patient-sidebar-label">DOCTOR MENU</span>
    <nav>
      <a className={activePage === 'dashboard' ? 'active' : undefined} href="/doctor/dashboard" aria-current={activePage === 'dashboard' ? 'page' : undefined}><Icon name="dashboard" />Dashboard</a>
      <a className={activePage === 'appointments' ? 'active' : undefined} href="/doctor/appointments" aria-current={activePage === 'appointments' ? 'page' : undefined}><Icon name="calendar" />Appointments</a>
      <a href="/doctor/schedule"><Icon name="clock" />Schedule</a>
      <a className={activePage === 'profile' ? 'active' : undefined} href="/doctor/profile" aria-current={activePage === 'profile' ? 'page' : undefined}><Icon name="person" />Profile</a>
      <a className={activePage === 'qualifications' ? 'active' : undefined} href="/doctor/qualifications" aria-current={activePage === 'qualifications' ? 'page' : undefined}><Icon name="check" />Qualifications</a>
      <a href="/doctor/dashboard#doctor-notifications"><Icon name="bell" />Notifications<span className="patient-nav-dot" /></a>
    </nav>
    <div className="patient-sidebar-help"><span className="patient-help-icon"><Icon name="plus" size={17} /></span><b>Care for your community</b><p>Your expertise makes a difference every day.</p></div>
  </aside>
}

export function DoctorHeader({ unreadCount = 0 }) {
  const { logout } = useAuth()
  return <header className="patient-dashboard-topbar doctor-dashboard-topbar">
    <a href="/" className="patient-brand" aria-label="Carepoint home"><span>+</span>Carepoint</a>
    <div className="patient-topbar-actions">
      <a href="/doctor/dashboard#doctor-notifications" className="patient-notification-button" aria-label={`Notifications, ${unreadCount} unread`}><Icon name="bell" />{unreadCount > 0 && <i />}</a>
      <a href="/doctor/profile" className="patient-avatar-link" aria-label="Dr. Sarah Ahmed, Cardiologist profile"><span className="patient-avatar doctor-avatar">SA</span><span className="patient-avatar-name"><b>Dr. Sarah Ahmed</b><small>Cardiologist</small></span><span className="patient-avatar-chevron"><Icon name="chevronDown" size={16} /></span></a>
      <button className="nav-logout" onClick={logout} type="button">Logout</button>
    </div>
  </header>
}

function StatCard({ icon, label, value, note, tone }) {
  return <article className={`doctor-stat-card ${tone}`}><span className="doctor-stat-icon"><Icon name={icon} size={19} /></span><span className="doctor-stat-label">{label}</span><strong>{value}</strong><span className="doctor-stat-note">{note}</span></article>
}

function AppointmentCard({ appointment, onStatusChange, onViewDetails, expanded }) {
  const status = appointment.status
  return <article className="doctor-appointment-card">
    <div className="doctor-appointment-main">
      <span className="doctor-patient-avatar" aria-hidden="true">{appointment.patient.split(/\s+/).map(part => part[0]).slice(0, 2).join('').toUpperCase()}</span>
      <div className="doctor-appointment-patient"><h3>{appointment.patient}</h3><p>{appointment.reason}</p></div>
      <span className={`doctor-status-pill ${status.toLowerCase().replace('_', '-')}`}><i />{statusLabels[status]}</span>
    </div>
    <div className="doctor-appointment-meta"><span><Icon name="calendar" size={15} />{formatAppointmentDate(appointment.dayOffset)}</span><span><Icon name="clock" size={15} />{appointment.time}</span><span><Icon name={appointment.type.startsWith('Video') ? 'person' : 'pin'} size={15} />{appointment.type}</span></div>
    <div className="doctor-appointment-actions">
      <button type="button" className="doctor-action-secondary" aria-expanded={expanded} onClick={() => onViewDetails(appointment.id)}>View Details</button>
      {status === 'PENDING' && <><button type="button" className="doctor-action-primary" onClick={() => onStatusChange(appointment.id, 'CONFIRMED')}>Accept</button><button type="button" className="doctor-action-danger" onClick={() => onStatusChange(appointment.id, 'REJECTED')}>Reject</button></>}
      {status === 'CONFIRMED' && <><button type="button" className="doctor-action-secondary" onClick={() => onStatusChange(appointment.id, 'RESCHEDULED')}>Reschedule</button>{appointment.dayOffset === 0 && <button type="button" className="doctor-action-primary" onClick={() => onStatusChange(appointment.id, 'COMPLETED')}>Complete</button>}</>}
    </div>
    {expanded && <div className="doctor-appointment-details"><span><b>Visit purpose</b>{appointment.reason}</span><span><b>Appointment reference</b>{appointment.reference}</span><span><b>Demo patient</b>Sample data for dashboard preview</span></div>}
  </article>
}

function QuickAction({ icon, title, description, href, disabled = false }) {
  if (disabled) return <div className="doctor-quick-action is-disabled" aria-disabled="true"><span><Icon name={icon} size={18} /></span><b>{title}</b><small>{description}</small><i>Not available yet</i></div>
  return <a className="doctor-quick-action" href={href}><span><Icon name={icon} size={18} /></span><b>{title}</b><small>{description}</small></a>
}

export default function DoctorDashboard() {
  const [availability, setAvailability] = useState(loadDoctorAvailability)
  // Bookings saved from the patient flow for this demo doctor come from the
  // shared appointment store (PENDING first), then the demo records.
  const [appointments, setAppointments] = useState(() => [
    ...loadAppointmentsForDoctor(demoDoctor.id).map(appointment => ({ id: appointment.id, patient: appointment.patient, dayOffset: daysFromToday(appointment.date), time: appointment.time, type: appointment.type, reason: appointment.reason, status: appointment.status, reference: appointment.reference })),
    ...initialAppointments,
  ])
  const [expandedAppointment, setExpandedAppointment] = useState('')
  const [doctorNotifications, setDoctorNotifications] = useState(initialDoctorNotifications)
  const [actionMessage, setActionMessage] = useState('')
  const todayAppointments = useMemo(() => appointments.filter(appointment => appointment.dayOffset === 0), [appointments])
  const pendingRequests = useMemo(() => appointments.filter(appointment => appointment.status === 'PENDING'), [appointments])
  const upcomingAppointments = useMemo(() => appointments.filter(appointment => appointment.dayOffset > 0 && ['CONFIRMED', 'RESCHEDULED'].includes(appointment.status)).sort((a, b) => a.dayOffset - b.dayOffset), [appointments])
  const completedCount = appointments.filter(appointment => appointment.status === 'COMPLETED').length
  const unreadCount = doctorNotifications.filter(notification => !notification.read).length

  const updateAppointmentStatus = (id, nextStatus) => {
    const appointment = appointments.find(item => item.id === id)
    if (!appointment) return
    const allowed = (appointment.status === 'PENDING' && ['CONFIRMED', 'REJECTED'].includes(nextStatus)) || (appointment.status === 'CONFIRMED' && ['RESCHEDULED', 'COMPLETED'].includes(nextStatus))
    if (!allowed) return

    const wasRescheduled = nextStatus === 'RESCHEDULED'
    setAppointments(current => current.map(item => item.id === id ? { ...item, status: nextStatus, dayOffset: wasRescheduled ? Math.max(item.dayOffset + 1, 1) : item.dayOffset } : item))
    const outcome = nextStatus === 'CONFIRMED' ? 'accepted' : nextStatus === 'REJECTED' ? 'rejected' : nextStatus === 'RESCHEDULED' ? 'rescheduled' : 'completed'
    setActionMessage(`${appointment.patient}'s appointment was marked ${outcome}. This demo change is temporary.`)
    setDoctorNotifications(current => [{ id: `dn-${Date.now()}`, title: `Appointment ${outcome}`, description: `${appointment.patient}'s appointment was marked ${outcome}.`, time: 'Just now', read: false }, ...current])
  }

  const markNotificationRead = id => setDoctorNotifications(current => current.map(notification => notification.id === id ? { ...notification, read: true } : notification))
  const markAllNotificationsRead = () => setDoctorNotifications(current => current.map(notification => ({ ...notification, read: true })))
  const toggleAppointmentDetails = id => setExpandedAppointment(current => current === id ? '' : id)

  return <div className="patient-dashboard doctor-dashboard">
    <DoctorHeader unreadCount={unreadCount} />
    <div className="patient-dashboard-shell">
      <DoctorSidebar />
      <main className="patient-dashboard-main doctor-dashboard-main">
        <section className="doctor-dashboard-welcome" id="doctor-profile">
          <div><span className="patient-overline">{new Intl.DateTimeFormat('en', { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' }).format(new Date()).toUpperCase()}</span><h1>Dr. Sarah Ahmed</h1><p>Here’s your practice overview and the latest appointment activity.</p></div>
          <div className={`doctor-availability-card ${availability.toLowerCase().replace(' ', '-')}`}><span><i />Current availability</span><SelectDropdown label="Availability status" value={availability} options={availabilityOptions} onChange={value => { setAvailability(value); saveDoctorAvailability(value) }} /><small>Demo status · changes are temporary</small></div>
        </section>

        <div className="doctor-demo-note"><span>DEMO</span> Sample patients and appointment information are shown for preview.</div>
        {actionMessage && <div className="doctor-action-message" role="status">{actionMessage}<button type="button" aria-label="Dismiss message" onClick={() => setActionMessage('')}><Icon name="close" size={14} /></button></div>}

        <section className="doctor-stat-grid" aria-label="Appointment summary">
          <StatCard icon="calendar" label="Today's Appointments" value={todayAppointments.length} note="Scheduled for today" tone="green" />
          <StatCard icon="bell" label="Pending Requests" value={pendingRequests.length} note="Need your response" tone="peach" />
          <StatCard icon="clock" label="Upcoming Appointments" value={upcomingAppointments.length} note="Confirmed future visits" tone="blue" />
          <StatCard icon="check" label="Completed Appointments" value={completedCount} note="Across your schedule" tone="purple" />
        </section>

        <section className="doctor-dashboard-section" id="doctor-appointments">
          <div className="doctor-section-heading"><div><span className="patient-overline">YOUR SCHEDULE</span><h2>Today's Appointments</h2></div><span className="doctor-section-count">{todayAppointments.length} visits</span></div>
          <div className="doctor-appointment-list">{todayAppointments.length ? todayAppointments.map(appointment => <AppointmentCard key={appointment.id} appointment={appointment} onStatusChange={updateAppointmentStatus} onViewDetails={toggleAppointmentDetails} expanded={expandedAppointment === appointment.id} />) : <div className="doctor-empty-state"><Icon name="calendar" size={22} /><b>No appointments today</b><p>Your schedule is clear for today.</p></div>}</div>
        </section>

        <section className="doctor-dashboard-section doctor-pending-section">
          <div className="doctor-section-heading"><div><span className="patient-overline">ACTION NEEDED</span><h2>Pending Appointment Requests</h2></div><span className="doctor-section-count needs-action">{pendingRequests.length} pending</span></div>
          <div className="doctor-appointment-list">{pendingRequests.length ? pendingRequests.map(appointment => <AppointmentCard key={appointment.id} appointment={appointment} onStatusChange={updateAppointmentStatus} onViewDetails={toggleAppointmentDetails} expanded={expandedAppointment === appointment.id} />) : <div className="doctor-empty-state"><Icon name="check" size={22} /><b>All caught up</b><p>There are no pending requests to review.</p></div>}</div>
        </section>

        <section className="doctor-dashboard-section">
          <div className="doctor-section-heading"><div><span className="patient-overline">COMING UP</span><h2>Upcoming Appointments</h2></div><span className="doctor-section-count">{upcomingAppointments.length} scheduled</span></div>
          <div className="doctor-appointment-list">{upcomingAppointments.length ? upcomingAppointments.map(appointment => <AppointmentCard key={appointment.id} appointment={appointment} onStatusChange={updateAppointmentStatus} onViewDetails={toggleAppointmentDetails} expanded={expandedAppointment === appointment.id} />) : <div className="doctor-empty-state"><Icon name="calendar" size={22} /><b>No upcoming appointments</b><p>Confirmed future appointments will appear here.</p></div>}</div>
        </section>

        <section className="doctor-dashboard-section doctor-quick-section">
          <div className="doctor-section-heading"><div><span className="patient-overline">PRACTICE TOOLS</span><h2>Quick Actions</h2></div></div>
          <div className="doctor-quick-grid"><QuickAction icon="calendar" title="View Appointments" description="Review today's visits and requests" href="/doctor/appointments" /><QuickAction icon="clock" title="Manage Schedule" description="Update your appointment hours" href="/doctor/schedule" /><QuickAction icon="person" title="Edit Profile" description="Update your professional details" href="/doctor/profile" /><QuickAction icon="check" title="Qualifications" description="Submit documents for admin review" href="/doctor/qualifications" /></div>
        </section>

        <section className="doctor-dashboard-section doctor-notifications-section" id="doctor-notifications">
          <div className="doctor-section-heading"><div><span className="patient-overline">STAY UPDATED</span><h2>Notifications</h2></div>{unreadCount > 0 && <button type="button" className="doctor-mark-all-read" onClick={markAllNotificationsRead}>Mark all as read</button>}</div>
          <div className="doctor-notification-list">{doctorNotifications.length ? doctorNotifications.map(notification => <article className={`doctor-notification-item${notification.read ? '' : ' unread'}`} key={notification.id}><button type="button" onClick={() => markNotificationRead(notification.id)}><span className="doctor-notification-bell"><Icon name="bell" size={17} /></span><span><b>{notification.title}</b><small>{notification.description}</small><time>{notification.time}</time></span>{!notification.read && <i />}</button></article>) : <div className="doctor-empty-state"><Icon name="bell" size={22} /><b>No notifications</b><p>Updates about your appointments will appear here.</p></div>}</div>
        </section>
      </main>
    </div>
  </div>
}
