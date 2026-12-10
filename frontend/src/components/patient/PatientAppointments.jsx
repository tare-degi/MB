import { useCallback, useEffect, useMemo, useState } from 'react'
import SelectDropdown from '../common/SelectDropdown.jsx'
import { Icon, PatientDashboardTopbar, PatientSidebar } from './PatientDashboard.jsx'
import { apiGet } from '../../api/client.js'
import PatientReviewForm from './PatientReviewForm.jsx'
import './PatientAppointments.css'

const appointmentFilters = [
  { value: 'ALL', label: 'All' },
  { value: 'UPCOMING', label: 'Upcoming' },
  { value: 'COMPLETED', label: 'Completed' },
  { value: 'CANCELLED', label: 'Cancelled or declined' },
]
const statusLabels = {
  pending: 'Pending', confirmed: 'Confirmed', rescheduled: 'Rescheduled',
  rejected: 'Not accepted', cancelled: 'Cancelled', completed: 'Completed', no_show: 'Missed appointment',
}

function appointmentGroup(status) {
  if (['pending', 'confirmed', 'rescheduled'].includes(status)) return 'UPCOMING'
  if (['completed', 'no_show'].includes(status)) return 'COMPLETED'
  return 'CANCELLED'
}

function formatDate(value) {
  if (!value) return 'Date unavailable'
  const [year, month, day] = String(value).slice(0, 10).split('-').map(Number)
  const date = new Date(year, month - 1, day, 12)
  return Number.isNaN(date.getTime()) ? 'Date unavailable' : new Intl.DateTimeFormat('en', { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' }).format(date)
}

function AppointmentRecord({ appointment, onReview, isReviewed }) {
  const doctor = appointment.doctor || {}
  const isCompleted = appointment.status === 'completed'
  const showReview = isCompleted && !isReviewed
  return <article className="patient-manage-appointment-card">
    <div className="patient-manage-appointment-main">
      <span className="patient-avatar" aria-hidden="true"><Icon name="person" /></span>
      <div className="patient-manage-doctor-info"><h2>{doctor.name || 'Doctor profile unavailable'}</h2><p>{doctor.specialty || 'Specialty not provided'}</p><span><Icon name="pin" size={14} />{doctor.practiceLocation || 'Location not provided'}</span></div>
      <span className={`patient-manage-status ${(appointment.status || '').replace('_', '-')}`}><i />{statusLabels[appointment.status] || appointment.status}</span>
    </div>
    <div className="patient-manage-appointment-meta">
      <span><Icon name="calendar" size={16} /><b>{formatDate(appointment.scheduledDate)}</b></span>
      <span><Icon name="clock" size={16} /><b>{String(appointment.scheduledTime ?? '').slice(0, 5) || 'Time unavailable'}</b></span>
      <span><Icon name={appointment.consultationMode === 'video' ? 'person' : 'pin'} size={16} /><b>{appointment.consultationMode === 'video' ? 'Video consultation' : 'In-person visit'}</b></span>
    </div>
    <div className="patient-manage-appointment-actions">
      <span>Reference: {appointment.reference}</span>
      {showReview && (
        <button type="button" className="patient-manage-review-button" onClick={() => onReview(appointment)}>
          <Icon name="star" size={16} /> Review visit
        </button>
      )}
      {isReviewed && (
        <span className="patient-manage-reviewed-badge"><Icon name="check" size={14} /> Reviewed</span>
      )}
    </div>
  </article>
}

export default function PatientAppointments() {
  const [filter, setFilter] = useState('ALL')
  const [appointments, setAppointments] = useState([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [reviewingAppointmentId, setReviewingAppointmentId] = useState(null)
  const [reviewedAppointmentIds, setReviewedAppointmentIds] = useState(new Set())
  const [submissionPending, setSubmissionPending] = useState(false)

  const loadAppointments = useCallback(() => {
    setLoading(true)
    setError('')
    apiGet('/api/patient/appointments')
      .then(({ appointments: rows }) => {
        setAppointments(Array.isArray(rows) ? rows : [])
        setReviewedAppointmentIds(new Set((rows ?? []).filter(a => a.reviewed).map(a => a.id)))
      })
      .catch(() => setError('Your appointments could not be loaded. Please try again later.'))
      .finally(() => setLoading(false))
  }, [])

  useEffect(() => {
    loadAppointments()
  }, [loadAppointments])

  const filteredAppointments = useMemo(() => appointments.filter(appointment => filter === 'ALL' || appointmentGroup(appointment.status) === filter), [appointments, filter])

  return <div className="patient-dashboard patient-appointments-page">
    <PatientDashboardTopbar />
    <div className="patient-dashboard-shell">
      <PatientSidebar activePage="appointments" />
      <main className="patient-dashboard-main patient-appointments-main">
        <div className="patient-appointments-page-heading"><div><a href="/patient/dashboard" className="patient-back-dashboard"><Icon name="arrow" size={15} />Back to Dashboard</a><span className="patient-overline">YOUR CARE AT A GLANCE</span><h1>My Appointments</h1><p>Appointments recorded for your Carepoint account.</p></div><a className="patient-primary-action" href="/doctors"><Icon name="plus" size={18} />Find a Doctor</a></div>
        <section className="patient-appointments-panel" aria-label="Appointments">
          <div className="patient-appointments-toolbar"><div><h2>Your visits</h2><span>{loading ? 'Loading…' : `${filteredAppointments.length} ${filteredAppointments.length === 1 ? 'appointment' : 'appointments'}`}</span></div><div className="patient-appointment-filter"><SelectDropdown label="Filter appointments" value={filter} options={appointmentFilters} onChange={setFilter} /></div></div>
          {error ? <p role="alert">{error}</p> : loading ? <p role="status">Loading your appointment history…</p> : filteredAppointments.length ? <div className="patient-manage-appointments-list">{filteredAppointments.map(appointment => <AppointmentRecord key={appointment.id} appointment={appointment} onReview={a => setReviewingAppointmentId(a.id)} isReviewed={reviewedAppointmentIds.has(appointment.id)} />)}</div> : <div className="patient-appointments-empty"><span><Icon name="calendar" size={24} /></span><h2>{filter === 'ALL' ? 'No appointments yet' : 'No appointments found'}</h2><p>{filter === 'ALL' ? 'Your Carepoint appointments will appear here when they are recorded.' : `There are no ${appointmentFilters.find(option => option.value === filter)?.label.toLowerCase()} appointments in your records.`}</p><a href="/doctors" className="patient-primary-action"><Icon name="doctors" size={17} />Find a Doctor</a></div>}
        {reviewingAppointmentId && (
          <div className="patient-review-overlay" role="dialog" aria-modal="true" aria-labelledby="patient-review-form-title">
            <div className="patient-review-overlay-backdrop" onClick={() => !submissionPending && setReviewingAppointmentId(null)} />
            <div className="patient-review-overlay-panel">
              <PatientReviewForm
                appointment={appointments.find(a => a.id === reviewingAppointmentId)}
                onCancel={() => setReviewingAppointmentId(null)}
                onSubmitted={() => {
                  setReviewedAppointmentIds(prev => new Set(prev).add(reviewingAppointmentId))
                  setReviewingAppointmentId(null)
                  loadAppointments()
                }}
                onSubmittingStart={() => setSubmissionPending(true)}
                onSubmittingEnd={() => setSubmissionPending(false)}
              />
            </div>
          </div>
        )}
        </section>
      </main>
    </div>
  </div>
}
