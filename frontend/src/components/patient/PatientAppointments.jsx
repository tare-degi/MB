import { useState } from 'react'
import SelectDropdown from '../common/SelectDropdown.jsx'
import { Icon, PatientDashboardTopbar, PatientSidebar } from './PatientDashboard.jsx'
import { daysFromToday, loadAppointmentsForPatient } from '../../data/appointments.js'
import './PatientAppointments.css'

const appointmentFilters = [
  { value: 'ALL', label: 'All' },
  { value: 'UPCOMING', label: 'Upcoming' },
  { value: 'COMPLETED', label: 'Completed' },
  { value: 'CANCELLED', label: 'Cancelled' },
]

const demoAppointments = [
  { id: 'A-1042', doctorId: '1', dateOffset: 4, time: '10:30 AM', type: 'In-person visit', status: 'CONFIRMED' },
  { id: 'A-1048', doctorId: '2', dateOffset: 8, time: '02:15 PM', type: 'Video consultation', status: 'PENDING' },
  { id: 'A-1051', doctorId: '4', dateOffset: 12, time: '09:00 AM', type: 'In-person visit', status: 'RESCHEDULED' },
  { id: 'A-0991', doctorId: '3', dateOffset: -12, time: '11:00 AM', type: 'In-person visit', status: 'COMPLETED' },
  { id: 'A-0974', doctorId: '5', dateOffset: -20, time: '03:30 PM', type: 'Video consultation', status: 'CANCELLED' },
  { id: 'A-0958', doctorId: '6', dateOffset: -31, time: '08:45 AM', type: 'In-person visit', status: 'REJECTED' },
  { id: 'A-0923', doctorId: '7', dateOffset: -48, time: '01:00 PM', type: 'In-person visit', status: 'NO_SHOW' },
]

const statusLabels = {
  PENDING: 'Pending',
  CONFIRMED: 'Confirmed',
  REJECTED: 'Not accepted',
  RESCHEDULED: 'Rescheduled',
  CANCELLED: 'Cancelled',
  COMPLETED: 'Completed',
  NO_SHOW: 'Missed appointment',
}

function appointmentGroup(status) {
  if (['PENDING', 'CONFIRMED', 'RESCHEDULED'].includes(status)) return 'UPCOMING'
  if (['COMPLETED', 'NO_SHOW'].includes(status)) return 'COMPLETED'
  return 'CANCELLED'
}

function getDate(offset) {
  const date = new Date()
  date.setDate(date.getDate() + offset)
  return new Intl.DateTimeFormat('en', { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' }).format(date)
}

function AppointmentRecord({ appointment, doctor, onPlaceholderAction }) {
  if (!doctor) return null
  const canManage = ['PENDING', 'CONFIRMED', 'RESCHEDULED'].includes(appointment.status)
  const canReview = appointment.status === 'COMPLETED'
  return <article className="patient-manage-appointment-card">
    <div className="patient-manage-appointment-main">
      <img src={doctor.image} alt={doctor.name} />
      <div className="patient-manage-doctor-info"><h2>{doctor.name}</h2><p>{doctor.specialty}</p><span><Icon name="pin" size={14} />{doctor.location}</span></div>
      <span className={`patient-manage-status ${appointment.status.toLowerCase().replace('_', '-')}`}><i />{statusLabels[appointment.status]}</span>
    </div>
    <div className="patient-manage-appointment-meta">
      <span><Icon name="calendar" size={16} /><b>{getDate(appointment.dateOffset)}</b></span>
      <span><Icon name="clock" size={16} /><b>{appointment.time}</b></span>
      <span><Icon name={appointment.type.startsWith('Video') ? 'person' : 'pin'} size={16} /><b>{appointment.type}</b></span>
    </div>
    <div className="patient-manage-appointment-actions">
      <a href={`/doctors/${doctor.id}`} className="patient-manage-secondary-action">View Details</a>
      {canManage && <><button type="button" className="patient-manage-secondary-action" onClick={() => onPlaceholderAction('Rescheduling will be available when appointment services are connected.')}>Reschedule</button><button type="button" className="patient-manage-cancel-action" onClick={() => onPlaceholderAction('Cancellation will be available when appointment services are connected.')}>Cancel</button></>}
      {canReview && <button type="button" className="patient-manage-secondary-action" onClick={() => onPlaceholderAction('Reviews will be available when patient services are connected.')}>Leave Review</button>}
    </div>
  </article>
}

export default function PatientAppointments({ doctors }) {
  const [filter, setFilter] = useState('ALL')
  const [notice, setNotice] = useState('')
  // Shared appointment store first so a booking made from the doctor details
  // page or a directory card shows up here, followed by the demo records.
  const appointments = [
    ...loadAppointmentsForPatient().map(appointment => ({ id: appointment.id, doctorId: appointment.doctorId, dateOffset: daysFromToday(appointment.date), time: appointment.time, type: appointment.type, status: appointment.status })),
    ...demoAppointments,
  ]
  const filteredAppointments = appointments.filter(appointment => filter === 'ALL' || appointmentGroup(appointment.status) === filter)
  const appointmentsWithDoctors = filteredAppointments.map(appointment => ({ appointment, doctor: doctors.find(doctor => doctor.id === appointment.doctorId) })).filter(item => item.doctor)

  return <div className="patient-dashboard patient-appointments-page">
    <PatientDashboardTopbar />
    <div className="patient-dashboard-shell">
      <PatientSidebar activePage="appointments" />
      <main className="patient-dashboard-main patient-appointments-main">
        <div className="patient-appointments-page-heading"><div><a href="/patient/dashboard" className="patient-back-dashboard"><Icon name="arrow" size={15} />Back to Dashboard</a><span className="patient-overline">YOUR CARE AT A GLANCE</span><h1>My Appointments</h1><p>Review and manage your upcoming and past visits in one place.</p></div><a className="patient-primary-action" href="/doctors"><Icon name="plus" size={18} />Find a Doctor</a></div>
        <section className="patient-appointments-panel" aria-label="Appointments">
          <div className="patient-appointments-toolbar"><div><h2>Your visits</h2><span>{appointmentsWithDoctors.length} {appointmentsWithDoctors.length === 1 ? 'appointment' : 'appointments'}</span></div><div className="patient-appointment-filter"><SelectDropdown label="Filter appointments" value={filter} options={appointmentFilters} onChange={setFilter} /></div></div>
          {notice && <div className="patient-appointment-notice" role="status">{notice}<button type="button" aria-label="Dismiss message" onClick={() => setNotice('')}>×</button></div>}
          {appointmentsWithDoctors.length ? <div className="patient-manage-appointments-list">{appointmentsWithDoctors.map(({ appointment, doctor }) => <AppointmentRecord key={appointment.id} appointment={appointment} doctor={doctor} onPlaceholderAction={setNotice} />)}</div> : <div className="patient-appointments-empty"><span><Icon name="calendar" size={24} /></span><h2>No appointments found</h2><p>There are no {filter.toLowerCase()} appointments to show right now. When you book a visit, it will appear here.</p><a href="/doctors" className="patient-primary-action"><Icon name="doctors" size={17} />Find a Doctor</a></div>}
        </section>
      </main>
    </div>
  </div>
}
