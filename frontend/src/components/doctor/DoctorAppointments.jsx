import { useMemo, useState } from 'react'
import SelectDropdown from '../common/SelectDropdown.jsx'
import { Icon } from '../patient/PatientDashboard.jsx'
import { demoDoctor } from '../../data/doctorSubmissions.js'
import { loadAppointmentsForDoctor } from '../../data/appointments.js'
import './DoctorAppointments.css'

const statusLabels = { PENDING: 'Pending', CONFIRMED: 'Confirmed', REJECTED: 'Rejected', RESCHEDULED: 'Rescheduled', CANCELLED: 'Cancelled', COMPLETED: 'Completed', NO_SHOW: 'No-show' }
const statusOptions = [{ value: 'ALL', label: 'All' }, ...Object.entries(statusLabels).map(([value, label]) => ({ value, label }))]
const timeOptions = [{ value: 'ALL', label: 'All' }, { value: 'TODAY', label: 'Today' }, { value: 'UPCOMING', label: 'Upcoming' }, { value: 'PAST', label: 'Past' }]

function dateAtOffset(offset) {
  const date = new Date()
  date.setHours(12, 0, 0, 0)
  date.setDate(date.getDate() + offset)
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`
}

function formatDate(value, options = { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' }) {
  if (!value) return 'Not scheduled'
  const [year, month, day] = value.split('-').map(Number)
  return new Intl.DateTimeFormat('en', options).format(new Date(year, month - 1, day, 12))
}

function getDayOffset(value) {
  const [year, month, day] = value.split('-').map(Number)
  const date = new Date(year, month - 1, day)
  const today = new Date()
  today.setHours(0, 0, 0, 0)
  return Math.round((date - today) / 86400000)
}

function toInputTime(value) {
  const match = value.match(/^(\d{1,2}):(\d{2})\s*(AM|PM)$/i)
  if (!match) return value
  let hour = Number(match[1]) % 12
  if (match[3].toUpperCase() === 'PM') hour += 12
  return `${String(hour).padStart(2, '0')}:${match[2]}`
}

function toDisplayTime(value) {
  const [hourText, minute] = value.split(':')
  const hour = Number(hourText)
  return `${String(hour % 12 || 12).padStart(2, '0')}:${minute} ${hour >= 12 ? 'PM' : 'AM'}`
}

const initialAppointments = [
  { id: 'DA-401', patient: 'Mekdes Tadesse', initials: 'MT', date: dateAtOffset(0), time: '09:00 AM', type: 'In-person visit', reason: 'Cardiology follow-up', status: 'CONFIRMED', booked: dateAtOffset(-7), reference: 'CP-DA-401' },
  { id: 'DA-402', patient: 'Samuel Bekele', initials: 'SB', date: dateAtOffset(0), time: '10:30 AM', type: 'Video consultation', reason: 'Heart health consultation', status: 'PENDING', booked: dateAtOffset(-2), reference: 'CP-DA-402' },
  { id: 'DA-403', patient: 'Hana Alemu', initials: 'HA', date: dateAtOffset(1), time: '01:15 PM', type: 'In-person visit', reason: 'Blood pressure review', status: 'RESCHEDULED', booked: dateAtOffset(-5), reference: 'CP-DA-403', rescheduleReason: 'Patient requested a new time.' },
  { id: 'DA-404', patient: 'Liya Fikru', initials: 'LF', date: dateAtOffset(2), time: '09:30 AM', type: 'In-person visit', reason: 'New patient consultation', status: 'PENDING', booked: dateAtOffset(-1), reference: 'CP-DA-404' },
  { id: 'DA-405', patient: 'Dawit Kebede', initials: 'DK', date: dateAtOffset(-1), time: '11:00 AM', type: 'Video consultation', reason: 'Medication review', status: 'COMPLETED', booked: dateAtOffset(-8), reference: 'CP-DA-405' },
  { id: 'DA-406', patient: 'Rahel Worku', initials: 'RW', date: dateAtOffset(4), time: '02:00 PM', type: 'In-person visit', reason: 'Cardiology follow-up', status: 'CONFIRMED', booked: dateAtOffset(-3), reference: 'CP-DA-406' },
  { id: 'DA-407', patient: 'Abel Girma', initials: 'AG', date: dateAtOffset(-3), time: '08:45 AM', type: 'Video consultation', reason: 'Review test results', status: 'NO_SHOW', booked: dateAtOffset(-12), reference: 'CP-DA-407' },
  { id: 'DA-408', patient: 'Selamawit Abebe', initials: 'SA', date: dateAtOffset(6), time: '03:15 PM', type: 'In-person visit', reason: 'General cardiology visit', status: 'CANCELLED', booked: dateAtOffset(-4), reference: 'CP-DA-408' },
  { id: 'DA-409', patient: 'Mulugeta Daba', initials: 'MD', date: dateAtOffset(-5), time: '08:30 AM', type: 'In-person visit', reason: 'Chest discomfort evaluation', status: 'REJECTED', booked: dateAtOffset(-10), reference: 'CP-DA-409' },
]

function DoctorSidebar() {
  return <aside className="patient-sidebar doctor-sidebar" aria-label="Doctor navigation">
    <span className="patient-sidebar-label">DOCTOR MENU</span>
    <nav>
      <a href="/doctor/dashboard"><Icon name="dashboard" />Dashboard</a>
      <a className="active" href="/doctor/appointments" aria-current="page"><Icon name="calendar" />Appointments</a>
      <a href="/doctor/schedule"><Icon name="clock" />Schedule</a>
      <a href="/doctor/profile"><Icon name="person" />Profile</a>
      <a href="/doctor/qualifications"><Icon name="check" />Qualifications</a>
      <a href="/doctor/dashboard#doctor-notifications"><Icon name="bell" />Notifications</a>
    </nav>
    <div className="patient-sidebar-help"><span className="patient-help-icon"><Icon name="plus" size={17} /></span><b>Care for your community</b><p>Your expertise makes a difference every day.</p></div>
  </aside>
}

function DoctorTopbar() {
  return <header className="patient-dashboard-topbar doctor-dashboard-topbar">
    <a href="/" className="patient-brand" aria-label="Carepoint home"><span>+</span>Carepoint</a>
    <div className="patient-topbar-actions">
      <a href="/doctor/dashboard#doctor-notifications" className="patient-notification-button" aria-label="Doctor notifications"><Icon name="bell" /></a>
      <a href="/doctor/profile" className="patient-avatar-link" aria-label="Dr. Sarah Ahmed profile"><span className="patient-avatar doctor-avatar">SA</span><span className="patient-avatar-name"><b>Dr. Sarah Ahmed</b><small>Cardiologist</small></span></a>
    </div>
  </header>
}

function Stat({ icon, label, value, tone }) {
  return <article className={`doctor-stat-card ${tone}`}><span className="doctor-stat-icon"><Icon name={icon} size={19} /></span><span className="doctor-stat-label">{label}</span><strong>{value}</strong></article>
}

function AppointmentCard({ appointment, onAction, onDetails, onReschedule }) {
  const status = appointment.status
  const statusClass = status.toLowerCase().replace('_', '-')
  return <article className="doctor-appointment-card">
    <div className="doctor-appointment-main">
      <span className="doctor-patient-avatar" aria-hidden="true">{appointment.initials}</span>
      <div className="doctor-appointment-patient"><h3>{appointment.patient}</h3><p>{appointment.reason}</p></div>
      <span className={`doctor-status-pill ${statusClass}`}><i />{statusLabels[status]}</span>
    </div>
    <div className="doctor-appointment-meta">
      <span><Icon name="calendar" size={15} />{formatDate(appointment.date)}</span>
      <span><Icon name="clock" size={15} />{appointment.time}</span>
      <span><Icon name={appointment.type.startsWith('Video') ? 'person' : 'pin'} size={15} />{appointment.type}</span>
      <span><Icon name="check" size={15} />Booked {formatDate(appointment.booked, { month: 'short', day: 'numeric', year: 'numeric' })}</span>
    </div>
    <div className="doctor-appointment-actions">
      <button type="button" className="doctor-action-secondary" onClick={() => onDetails(appointment)}>View Details</button>
      {status === 'PENDING' && <><button type="button" className="doctor-action-primary" onClick={() => onAction(appointment.id, 'CONFIRMED')}>Accept</button><button type="button" className="doctor-action-danger" onClick={() => onAction(appointment.id, 'REJECTED')}>Reject</button><button type="button" className="doctor-action-secondary" onClick={() => onReschedule(appointment)}>Reschedule</button></>}
      {status === 'CONFIRMED' && <><button type="button" className="doctor-action-secondary" onClick={() => onReschedule(appointment)}>Reschedule</button><button type="button" className="doctor-action-danger" onClick={() => onAction(appointment.id, 'CANCELLED')}>Cancel</button><button type="button" className="doctor-action-primary" onClick={() => onAction(appointment.id, 'COMPLETED')}>Complete</button></>}
      {status === 'RESCHEDULED' && <><button type="button" className="doctor-action-primary" onClick={() => onAction(appointment.id, 'CONFIRMED')}>Confirm</button><button type="button" className="doctor-action-secondary" onClick={() => onReschedule(appointment)}>Reschedule</button><button type="button" className="doctor-action-danger" onClick={() => onAction(appointment.id, 'CANCELLED')}>Cancel</button></>}
    </div>
  </article>
}

function AppointmentDialog({ appointment, onClose }) {
  if (!appointment) return null
  return <div className="doctor-appointments-backdrop" onMouseDown={event => { if (event.target === event.currentTarget) onClose() }}>
    <section className="doctor-appointments-dialog" role="dialog" aria-modal="true" aria-labelledby="appointment-details-title">
      <button type="button" className="doctor-dialog-close" onClick={onClose} aria-label="Close appointment details"><Icon name="close" size={18} /></button>
      <span className="patient-overline">APPOINTMENT DETAILS</span><h2 id="appointment-details-title">{appointment.patient}</h2>
      <span className={`doctor-status-pill ${appointment.status.toLowerCase().replace('_', '-')}`}><i />{statusLabels[appointment.status]}</span>
      <dl className="doctor-detail-list">
        <div><dt>Appointment date</dt><dd>{formatDate(appointment.date)}</dd></div><div><dt>Time</dt><dd>{appointment.time}</dd></div>
        <div><dt>Appointment type</dt><dd>{appointment.type}</dd></div><div><dt>Reason for visit</dt><dd>{appointment.reason}</dd></div>
        <div><dt>Booking date</dt><dd>{formatDate(appointment.booked, { month: 'short', day: 'numeric', year: 'numeric' })}</dd></div><div><dt>Reference</dt><dd>{appointment.reference}</dd></div>
        {appointment.rescheduleReason && <div className="doctor-detail-wide"><dt>Rescheduling note</dt><dd>{appointment.rescheduleReason}</dd></div>}
      </dl>
      <p className="doctor-dialog-demo-note">Demo appointment information. No patient records are connected.</p>
    </section>
  </div>
}

function RescheduleDialog({ appointment, onClose, onSave }) {
  const [date, setDate] = useState(appointment?.date || '')
  const [time, setTime] = useState(toInputTime(appointment?.time || ''))
  const [reason, setReason] = useState(appointment?.rescheduleReason || '')
  if (!appointment) return null
  const save = event => { event.preventDefault(); onSave(appointment.id, { date, time, reason: reason.trim() }) }
  return <div className="doctor-appointments-backdrop" onMouseDown={event => { if (event.target === event.currentTarget) onClose() }}>
    <form className="doctor-appointments-dialog" onSubmit={save}>
      <button type="button" className="doctor-dialog-close" onClick={onClose} aria-label="Close reschedule form"><Icon name="close" size={18} /></button>
      <span className="patient-overline">UPDATE VISIT</span><h2>Reschedule appointment</h2><p className="doctor-dialog-intro">Choose a new time for {appointment.patient}.</p>
      <label className="doctor-dialog-field">New date<input type="date" value={date} onChange={event => setDate(event.target.value)} required /></label>
      <label className="doctor-dialog-field">New time<input type="time" value={time} onChange={event => setTime(event.target.value)} required /></label>
      <label className="doctor-dialog-field">Reason for rescheduling<textarea value={reason} onChange={event => setReason(event.target.value)} rows="3" placeholder="Add a short note for the patient" required /></label>
      <p className="doctor-dialog-demo-note">This updates the current demo appointment only. It will not notify the patient.</p>
      <div className="doctor-dialog-actions"><button className="doctor-action-secondary" type="button" onClick={onClose}>Cancel</button><button className="doctor-action-primary" type="submit">Save new time</button></div>
    </form>
  </div>
}

export default function DoctorAppointments() {
  // Bookings saved from the patient flow for this demo doctor come from the
  // shared appointment store (PENDING first), then the demo records.
  const [appointments, setAppointments] = useState(() => [
    ...loadAppointmentsForDoctor(demoDoctor.id).map(appointment => ({ id: appointment.id, patient: appointment.patient, initials: appointment.patientInitials, date: appointment.date, time: appointment.time, type: appointment.type, reason: appointment.reason, status: appointment.status, booked: appointment.booked, reference: appointment.reference })),
    ...initialAppointments,
  ])
  const [statusFilter, setStatusFilter] = useState('ALL')
  const [timeFilter, setTimeFilter] = useState('ALL')
  const [query, setQuery] = useState('')
  const [selectedDetails, setSelectedDetails] = useState(null)
  const [rescheduleTarget, setRescheduleTarget] = useState(null)
  const [notice, setNotice] = useState('')
  const today = dateAtOffset(0)

  const stats = useMemo(() => ({
    pending: appointments.filter(item => item.status === 'PENDING').length,
    confirmed: appointments.filter(item => item.status === 'CONFIRMED').length,
    today: appointments.filter(item => item.date === today).length,
    completed: appointments.filter(item => item.status === 'COMPLETED').length,
  }), [appointments, today])

  const filteredAppointments = useMemo(() => appointments.filter(item => {
    const dayOffset = getDayOffset(item.date)
    const matchesStatus = statusFilter === 'ALL' || item.status === statusFilter
    const matchesTime = timeFilter === 'ALL' || (timeFilter === 'TODAY' && dayOffset === 0) || (timeFilter === 'UPCOMING' && dayOffset > 0) || (timeFilter === 'PAST' && dayOffset < 0)
    return matchesStatus && matchesTime && item.patient.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase())
  }).sort((a, b) => a.date.localeCompare(b.date) || a.time.localeCompare(b.time)), [appointments, statusFilter, timeFilter, query])

  const changeStatus = (id, nextStatus) => {
    setAppointments(current => current.map(item => {
      if (item.id !== id) return item
      const allowed = (item.status === 'PENDING' && ['CONFIRMED', 'REJECTED', 'RESCHEDULED'].includes(nextStatus)) || (item.status === 'CONFIRMED' && ['COMPLETED', 'RESCHEDULED', 'CANCELLED'].includes(nextStatus)) || (item.status === 'RESCHEDULED' && ['CONFIRMED', 'CANCELLED'].includes(nextStatus))
      return allowed ? { ...item, status: nextStatus } : item
    }))
    setNotice(`Appointment status updated to ${statusLabels[nextStatus]}. This demo change is temporary.`)
  }

  const saveReschedule = (id, update) => {
    setAppointments(current => current.map(item => item.id === id ? { ...item, ...update, time: toDisplayTime(update.time), status: 'RESCHEDULED' } : item))
    setRescheduleTarget(null)
    setNotice('The appointment was rescheduled in this demo session. No notification was sent.')
  }

  return <div className="patient-dashboard doctor-dashboard doctor-appointments-page">
    <DoctorTopbar />
    <div className="patient-dashboard-shell"><DoctorSidebar />
      <main className="patient-dashboard-main doctor-dashboard-main doctor-appointments-main">
        <div className="doctor-appointments-heading"><div><span className="patient-overline">YOUR PRACTICE</span><h1>Appointments</h1><p>Review patient visits and manage appointment requests.</p></div><span className="doctor-demo-note"><b>DEMO</b> Changes are temporary for this session.</span></div>
        <section className="doctor-stat-grid doctor-appointments-stats" aria-label="Appointment summary">
          <Stat icon="bell" label="Pending" value={stats.pending} tone="peach"/><Stat icon="check" label="Confirmed" value={stats.confirmed} tone="green"/><Stat icon="calendar" label="Today" value={stats.today} tone="blue"/><Stat icon="check" label="Completed" value={stats.completed} tone="purple"/>
        </section>
        {notice && <div className="doctor-action-message" role="status">{notice}<button type="button" aria-label="Dismiss message" onClick={() => setNotice('')}>×</button></div>}
        <section className="doctor-appointments-panel" aria-label="Manage appointments">
          <div className="doctor-appointments-toolbar"><div><h2>Patient visits</h2><span>{filteredAppointments.length} {filteredAppointments.length === 1 ? 'appointment' : 'appointments'}</span></div>
            <label className="doctor-appointments-search"><span className="visually-hidden">Search patients</span><Icon name="person" size={17}/><input type="search" value={query} onChange={event => setQuery(event.target.value)} placeholder="Search patient name" /></label>
            <div className="doctor-appointments-filter"><SelectDropdown label="Status" value={statusFilter} options={statusOptions} onChange={setStatusFilter} /></div>
            <div className="doctor-appointments-filter"><SelectDropdown label="Time" value={timeFilter} options={timeOptions} onChange={setTimeFilter} /></div>
          </div>
          {filteredAppointments.length ? <div className="doctor-appointment-list">{filteredAppointments.map(appointment => <AppointmentCard key={appointment.id} appointment={appointment} onAction={changeStatus} onDetails={setSelectedDetails} onReschedule={setRescheduleTarget}/>)}</div> : <div className="doctor-empty-state"><Icon name="calendar" size={22}/><b>No appointments found</b><p>Try a different search term or filter.</p></div>}
        </section>
      </main>
    </div>
    <AppointmentDialog appointment={selectedDetails} onClose={() => setSelectedDetails(null)}/>
    <RescheduleDialog key={rescheduleTarget?.id || 'reschedule'} appointment={rescheduleTarget} onClose={() => setRescheduleTarget(null)} onSave={saveReschedule}/>
  </div>
}
