import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  fetchDoctorAppointments,
  fetchDoctorAppointment,
  rescheduleDoctorAppointment,
  updateDoctorAppointmentStatus,
} from '../../api/doctorAppointments.js'
import { getDoctorDateAvailabilities } from '../../api/doctorDateAvailability.js'
import { useAuth } from '../../context/AuthContext.jsx'
import { Icon } from '../patient/PatientDashboard.jsx'
import './DoctorAppointments.css'

const STATUS_LABELS = {
  pending: 'Pending',
  confirmed: 'Confirmed',
  rejected: 'Rejected',
  rescheduled: 'Rescheduled',
  cancelled: 'Cancelled',
  completed: 'Completed',
  'no_show': 'No Show',
}

const UPCOMING_STATUSES = new Set(['pending', 'confirmed', 'rescheduled'])

function localDateString() {
  const now = new Date()
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`
}

function formatDate(value) {
  if (!value) return '—'
  const isoMatch = String(value).match(/^(\d{4})-(\d{2})-(\d{2})$/)
  const date = isoMatch
    ? new Date(Number(isoMatch[1]), Number(isoMatch[2]) - 1, Number(isoMatch[3]))
    : new Date(value)
  return new Intl.DateTimeFormat('en', { weekday: 'short', month: 'short', day: 'numeric' }).format(date)
}

function formatTime(value) {
  if (!value) return '—'
  return String(value).slice(0, 5)
}

function timeToMinutes(timeStr) {
  const match = /^(\d{2}):(\d{2})$/.exec(String(timeStr ?? '').slice(0, 5))
  if (!match) return null
  return Number(match[1]) * 60 + Number(match[2])
}

function minutesToTime(totalMinutes) {
  const h = Math.floor(totalMinutes / 60)
  const m = totalMinutes % 60
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`
}

function deriveCandidateSlots(windows = []) {
  const slots = new Set()
  for (const win of windows) {
    const startMin = timeToMinutes(win.startTime)
    const endMin = timeToMinutes(win.endTime)
    if (startMin === null || endMin === null) continue
    for (let t = startMin; t + 30 <= endMin; t += 30) {
      slots.add(minutesToTime(t))
    }
  }
  return Array.from(slots).sort()
}

function StatusBadge({ status }) {
  return <span className={`doctor-appointment-status-badge ${status}`}>{STATUS_LABELS[status]}</span>
}

function StatusActions({ status, onAction, disabled }) {
  const actions = {
    pending: ['confirm', 'reject', 'reschedule'],
    confirmed: ['complete', 'reschedule', 'cancel'],
    rescheduled: ['confirm', 'cancel'],
  }[status] || []

  return (
    <div className="doctor-appointment-actions">
      {actions.map(action => (
        <button
          key={action}
          type="button"
          className="doctor-appointment-action-button"
          onClick={event => {
            event.stopPropagation()
            onAction(action)
          }}
          disabled={disabled}
        >
          {action.charAt(0).toUpperCase() + action.slice(1)}
        </button>
      ))}
    </div>
  )
}

function AppointmentCard({ appointment, onAction, onViewDetails, disabled }) {
  return (
    <article className="doctor-appointment-card" onClick={() => onViewDetails(appointment)}>
      <div className="doctor-appointment-header">
        <div className="doctor-appointment-patient">
          <span className="doctor-appointment-patient-name">{appointment.patientName}</span>
          {appointment.patientEmail && (
            <span className="doctor-appointment-patient-email">{appointment.patientEmail}</span>
          )}
        </div>
        <StatusBadge status={appointment.status} />
      </div>
      <div className="doctor-appointment-meta">
        <span className="doctor-appointment-meta-item">
          <span className="doctor-appointment-meta-label">Date</span>
          <span className="doctor-appointment-meta-value">{formatDate(appointment.scheduledDate)}</span>
        </span>
        <span className="doctor-appointment-meta-item">
          <span className="doctor-appointment-meta-label">Time</span>
          <span className="doctor-appointment-meta-value">{formatTime(appointment.scheduledTime)}</span>
        </span>
        <span className="doctor-appointment-meta-item">
          <span className="doctor-appointment-meta-label">Duration</span>
          <span className="doctor-appointment-meta-value">{appointment.durationMinutes} min</span>
        </span>
        <span className="doctor-appointment-meta-item">
          <span className="doctor-appointment-meta-label">Mode</span>
          <span className="doctor-appointment-meta-value">{appointment.consultationMode}</span>
        </span>
      </div>
      <div className="doctor-appointment-footer">
        <span className="doctor-appointment-reference">
          {appointment.reference ? `Ref: ${appointment.reference}` : '—'}
        </span>
        <StatusActions status={appointment.status} onAction={onAction} disabled={disabled} />
      </div>
    </article>
  )
}

export default function DoctorAppointmentsPage() {
  const { isDoctor } = useAuth()
  const [allAppointments, setAllAppointments] = useState([])
  const [filteredAppointments, setFilteredAppointments] = useState([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [statusFilter, setStatusFilter] = useState('')
  const [search, setSearch] = useState('')
  const [actionLoading, setActionLoading] = useState(new Set())
  const [detail, setDetail] = useState(null)
  const [detailLoading, setDetailLoading] = useState(false)
  const [detailError, setDetailError] = useState('')
  const [successMessage, setSuccessMessage] = useState('')
  const [rescheduleTarget, setRescheduleTarget] = useState(null)
  const [rescheduleDate, setRescheduleDate] = useState('')
  const [rescheduleTime, setRescheduleTime] = useState('')
  const [rescheduleReason, setRescheduleReason] = useState('')
  const [rescheduleError, setRescheduleError] = useState('')
  const [rescheduleSubmitting, setRescheduleSubmitting] = useState(false)
  const [availState, setAvailState] = useState({ loading: false, error: '', minDate: '', maxDate: '', availabilities: [] })

  const loadAppointments = useCallback(async () => {
    if (!isDoctor) return
    setError('')
    try {
      const list = await fetchDoctorAppointments()
      setAllAppointments(list)
      setFilteredAppointments(list)
    } catch (err) {
      setError(err.message || 'Could not load appointments.')
    } finally {
      setLoading(false)
    }
  }, [isDoctor])

  useEffect(() => {
    loadAppointments()
  }, [loadAppointments])

  useEffect(() => {
    let filtered = allAppointments
    if (statusFilter) {
      filtered = filtered.filter(a => a.status === statusFilter)
    }
    if (search) {
      const term = search.toLowerCase()
      filtered = filtered.filter(a => a.patientName.toLowerCase().includes(term))
    }
    setFilteredAppointments(filtered)
  }, [allAppointments, statusFilter, search])

  const openReschedule = useCallback((appointment) => {
    if (!appointment || (appointment.status !== 'pending' && appointment.status !== 'confirmed')) return
    setRescheduleTarget(appointment)
    setRescheduleDate(String(appointment.scheduledDate ?? '').slice(0, 10))
    setRescheduleTime(String(appointment.scheduledTime ?? '').slice(0, 5))
    setRescheduleReason('')
    setRescheduleError('')
    setAvailState({ loading: true, error: '', minDate: '', maxDate: '', availabilities: [] })
    getDoctorDateAvailabilities()
      .then(data => {
        setAvailState({
          loading: false,
          error: '',
          minDate: data?.minDate ?? '',
          maxDate: data?.maxDate ?? '',
          availabilities: Array.isArray(data?.availabilities) ? data.availabilities : [],
        })
      })
      .catch(() => {
        setAvailState(prev => ({
          ...prev,
          loading: false,
          error: 'Could not load published availability windows. You can still enter a date and time manually.',
        }))
      })
  }, [])

  const closeReschedule = useCallback(() => {
    if (rescheduleSubmitting) return
    setRescheduleTarget(null)
    setRescheduleError('')
  }, [rescheduleSubmitting])

  const handleRescheduleSubmit = useCallback(async (event) => {
    event.preventDefault()
    if (!rescheduleTarget || rescheduleSubmitting) return
    const dateVal = rescheduleDate.trim()
    const timeVal = rescheduleTime.trim().slice(0, 5)
    if (!/^\d{4}-\d{2}-\d{2}$/.test(dateVal)) {
      setRescheduleError('Select a valid date (YYYY-MM-DD).')
      return
    }
    if (!/^\d{2}:\d{2}$/.test(timeVal)) {
      setRescheduleError('Select a valid time (HH:MM).')
      return
    }
    if (rescheduleReason.trim().length > 1000) {
      setRescheduleError('Reason must not exceed 1000 characters.')
      return
    }

    setRescheduleSubmitting(true)
    setRescheduleError('')
    try {
      const result = await rescheduleDoctorAppointment(rescheduleTarget.appointmentId, {
        scheduledDate: dateVal,
        scheduledTime: timeVal,
        reason: rescheduleReason,
      })
      const updated = await fetchDoctorAppointments()
      setAllAppointments(updated)
      setFilteredAppointments(updated)
      setRescheduleTarget(null)
      setDetail(null)
      const newAppt = result.appointment
      setSuccessMessage(
        `Appointment rescheduled to ${newAppt.scheduledDate} at ${newAppt.scheduledTime}` +
        (newAppt.reference ? ` (Ref: ${newAppt.reference}).` : '.')
      )
    } catch (err) {
      setRescheduleError(err?.message || 'Could not reschedule appointment. Please choose another date or time.')
    } finally {
      setRescheduleSubmitting(false)
    }
  }, [rescheduleDate, rescheduleReason, rescheduleSubmitting, rescheduleTarget, rescheduleTime])

  const selectedDateWindows = useMemo(() => {
    if (!rescheduleDate) return []
    return availState.availabilities.filter(item => item.availableDate === rescheduleDate)
  }, [availState.availabilities, rescheduleDate])

  const candidateSlots = useMemo(() => deriveCandidateSlots(selectedDateWindows), [selectedDateWindows])

  const handleAction = useCallback(async (appointment, action) => {
    if (action === 'reschedule') {
      openReschedule(appointment)
      return
    }
    let nextStatus
    switch (action) {
      case 'confirm': nextStatus = 'confirmed'; break
      case 'reject': nextStatus = 'rejected'; break
      case 'complete': nextStatus = 'completed'; break
      case 'cancel': nextStatus = 'cancelled'; break
      default: return
    }
    setActionLoading(current => new Set(current).add(appointment.appointmentId))
    try {
      const reason = action === 'cancel' ? window.prompt('Reason (optional):') : ''
      await updateDoctorAppointmentStatus(appointment.appointmentId, nextStatus, { reason: reason ?? null })
      const updated = await fetchDoctorAppointments()
      setAllAppointments(updated)
      setFilteredAppointments(updated)
    } catch (err) {
      setError(err.message || 'Could not update appointment.')
    } finally {
      setActionLoading(current => {
        const next = new Set(current)
        next.delete(appointment.appointmentId)
        return next
      })
    }
  }, [openReschedule])

  const openDetail = useCallback(async (appointmentId) => {
    setDetail(null)
    setDetailError('')
    setDetailLoading(true)
    try {
      const appointment = await fetchDoctorAppointment(appointmentId)
      setDetail(appointment)
    } catch (err) {
      setDetailError(err.message || 'Could not load appointment details.')
    } finally {
      setDetailLoading(false)
    }
  }, [])

  const handleDetailAction = useCallback(async (action) => {
    if (!detail) return
    if (action === 'reschedule') {
      openReschedule(detail)
      return
    }
    setDetailLoading(true)
    try {
      let nextStatus
      switch (action) {
        case 'confirm': nextStatus = 'confirmed'; break
        case 'reject': nextStatus = 'rejected'; break
        case 'complete': nextStatus = 'completed'; break
        case 'cancel': nextStatus = 'cancelled'; break
        default: return
      }
      const reason = action === 'cancel' ? window.prompt('Reason (optional):') : ''
      await updateDoctorAppointmentStatus(detail.appointmentId, nextStatus, { reason: reason ?? null })
      const updated = await fetchDoctorAppointments()
      setAllAppointments(updated)
      setFilteredAppointments(updated)
      setDetail(null)
    } catch (err) {
      setDetailError(err.message || 'Could not update appointment.')
    } finally {
      setDetailLoading(false)
    }
  }, [detail, openReschedule])

  const today = localDateString()

  const todaysAppointments = allAppointments.filter(a => a.scheduledDate === today)
  const upcomingAppointments = allAppointments.filter(
    a => a.scheduledDate > today && UPCOMING_STATUSES.has(a.status)
  )
  const completedAppointments = allAppointments.filter(a => a.status === 'completed')
  const cancelledAppointments = allAppointments.filter(a => a.status === 'cancelled')

  if (!isDoctor) return null

  return (
    <div className="patient-dashboard doctor-dashboard doctor-appointments-page">
      <header className="doctor-appointments-header">
        <span className="patient-overline">APPOINTMENTS</span>
        <h1>Appointments</h1>
        <p>Review and manage your upcoming, confirmed, and past appointments.</p>
      </header>
      {error && <div className="doctor-appointments-error" role="alert">{error}</div>}
      {successMessage && (
        <div className="doctor-appointments-success" role="status">
          <span>{successMessage}</span>
          <button type="button" className="doctor-appointment-action-button" onClick={() => setSuccessMessage('')}>
            Dismiss
          </button>
        </div>
      )}
      <div className="doctor-appointments-stats">
        <div className="doctor-appointment-stat-card">
          <span className="doctor-appointment-stat-label">Today's Appointments</span>
          <span className="doctor-appointment-stat-value">{todaysAppointments.length}</span>
        </div>
        <div className="doctor-appointment-stat-card">
          <span className="doctor-appointment-stat-label">Upcoming</span>
          <span className="doctor-appointment-stat-value">{upcomingAppointments.length}</span>
        </div>
        <div className="doctor-appointment-stat-card">
          <span className="doctor-appointment-stat-label">Completed</span>
          <span className="doctor-appointment-stat-value">{completedAppointments.length}</span>
        </div>
        <div className="doctor-appointment-stat-card">
          <span className="doctor-appointment-stat-label">Cancelled</span>
          <span className="doctor-appointment-stat-value">{cancelledAppointments.length}</span>
        </div>
      </div>
      <div className="doctor-appointments-toolbar">
        <div className="doctor-appointments-filter">
          <label>Status</label>
          <select value={statusFilter} onChange={event => setStatusFilter(event.target.value)}>
            <option value="">All statuses</option>
            <option value="pending">Pending</option>
            <option value="confirmed">Confirmed</option>
            <option value="completed">Completed</option>
            <option value="rejected">Rejected</option>
            <option value="cancelled">Cancelled</option>
            <option value="rescheduled">Rescheduled</option>
            <option value="no_show">No Show</option>
          </select>
        </div>
        <div className="doctor-appointments-search">
          <label>Search patient</label>
          <input
            type="text"
            value={search}
            onChange={event => setSearch(event.target.value)}
            placeholder="Search by patient name…"
          />
        </div>
      </div>
      {loading ? (
        <div className="doctor-appointments-state" role="status">Loading appointments…</div>
      ) : filteredAppointments.length === 0 ? (
        <div className="doctor-appointments-empty">
          <span className="doctor-appointments-empty-icon"><Icon name="calendar" size={24} /></span>
          <h2>{statusFilter === '' ? 'No appointments yet' : 'No appointments found'}</h2>
          <p>{statusFilter === '' ? 'Your Carepoint appointments will appear here when they are recorded.' : `There are no ${statusFilter} appointments.`}</p>
        </div>
      ) : (
        <div className="doctor-appointments-list">
          {filteredAppointments.map(appointment => (
            <AppointmentCard
              key={appointment.appointmentId}
              appointment={appointment}
              onAction={(action) => handleAction(appointment, action)}
              onViewDetails={() => openDetail(appointment.appointmentId)}
              disabled={actionLoading.has(appointment.appointmentId)}
            />
          ))}
        </div>
      )}
      {detail && (
        <div className="doctor-appointment-dialog-overlay" role="dialog" aria-modal="true">
          <div className="doctor-appointment-dialog-overlay-backdrop" onClick={() => setDetail(null)} />
          <div className="doctor-appointment-dialog-panel">
            <div className="doctor-appointment-dialog-header">
              <h2>Appointment Details</h2>
              <button type="button" className="doctor-appointment-dialog-close" onClick={() => setDetail(null)}>Close</button>
            </div>
            {detailError && <div className="doctor-appointment-dialog-error" role="alert">{detailError}</div>}
            {detailLoading ? (
              <div className="doctor-appointment-dialog-loading" role="status">Loading details…</div>
            ) : (
              <div className="doctor-appointment-dialog-body">
                <div className="doctor-appointment-detail-row">
                  <span className="doctor-appointment-detail-label">Patient</span>
                  <span className="doctor-appointment-detail-value">{detail.patientName}</span>
                </div>
                {detail.patientEmail && (
                  <div className="doctor-appointment-detail-row">
                    <span className="doctor-appointment-detail-label">Email</span>
                    <span className="doctor-appointment-detail-value">{detail.patientEmail}</span>
                  </div>
                )}
                <div className="doctor-appointment-detail-row">
                  <span className="doctor-appointment-detail-label">Date</span>
                  <span className="doctor-appointment-detail-value">{formatDate(detail.scheduledDate)}</span>
                </div>
                <div className="doctor-appointment-detail-row">
                  <span className="doctor-appointment-detail-label">Time</span>
                  <span className="doctor-appointment-detail-value">{formatTime(detail.scheduledTime)}</span>
                </div>
                <div className="doctor-appointment-detail-row">
                  <span className="doctor-appointment-detail-label">Duration</span>
                  <span className="doctor-appointment-detail-value">{detail.durationMinutes} min</span>
                </div>
                <div className="doctor-appointment-detail-row">
                  <span className="doctor-appointment-detail-label">Mode</span>
                  <span className="doctor-appointment-detail-value">{detail.consultationMode}</span>
                </div>
                <div className="doctor-appointment-detail-row">
                  <span className="doctor-appointment-detail-label">Specialty</span>
                  <span className="doctor-appointment-detail-value">{detail.specialtyName ?? 'Not specified'}</span>
                </div>
                {detail.reason && (
                  <div className="doctor-appointment-detail-row">
                    <span className="doctor-appointment-detail-label">Reason</span>
                    <span className="doctor-appointment-detail-value">{detail.reason}</span>
                  </div>
                )}
                <div className="doctor-appointment-detail-row">
                  <span className="doctor-appointment-detail-label">Status</span>
                  <span className={`doctor-appointment-status-badge ${detail.status}`}>{STATUS_LABELS[detail.status]}</span>
                </div>
                {detail.reference && (
                  <div className="doctor-appointment-detail-row">
                    <span className="doctor-appointment-detail-label">Reference</span>
                    <span className="doctor-appointment-detail-value">{detail.reference}</span>
                  </div>
                )}
                <div className="doctor-appointment-dialog-actions">
                  <StatusActions
                    status={detail.status}
                    onAction={(action) => handleDetailAction(action)}
                    disabled={detailLoading}
                  />
                </div>
              </div>
            )}
          </div>
        </div>
      )}
      {rescheduleTarget && (
        <div
          className="doctor-appointment-dialog-overlay"
          role="dialog"
          aria-modal="true"
          aria-labelledby="doctor-reschedule-title"
          onKeyDown={event => {
            if (event.key === 'Escape') closeReschedule()
          }}
        >
          <div className="doctor-appointment-dialog-overlay-backdrop" onClick={closeReschedule} />
          <div className="doctor-appointment-dialog-panel">
            <div className="doctor-appointment-dialog-header">
              <h2 id="doctor-reschedule-title">Reschedule Appointment</h2>
              <button
                type="button"
                className="doctor-appointment-dialog-close"
                onClick={closeReschedule}
                disabled={rescheduleSubmitting}
                aria-label="Close reschedule dialog"
              >
                ×
              </button>
            </div>
            <form className="doctor-reschedule-form" onSubmit={handleRescheduleSubmit}>
              <div className="doctor-reschedule-summary">
                <strong>{rescheduleTarget.patientName}</strong>
                <span>
                  Current: {formatDate(rescheduleTarget.scheduledDate)} at {formatTime(rescheduleTarget.scheduledTime)}
                </span>
              </div>
              {rescheduleError && (
                <div className="doctor-appointment-dialog-error" role="alert">{rescheduleError}</div>
              )}
              <div className="doctor-reschedule-field">
                <label htmlFor="reschedule-date">New date</label>
                <input
                  id="reschedule-date"
                  type="date"
                  value={rescheduleDate}
                  min={availState.minDate || undefined}
                  max={availState.maxDate || undefined}
                  onChange={event => setRescheduleDate(event.target.value)}
                  disabled={rescheduleSubmitting}
                  required
                />
                {availState.minDate && availState.maxDate && (
                  <small className="doctor-reschedule-hint">
                    Allowed window: {availState.minDate} to {availState.maxDate} (Africa/Addis_Ababa).
                  </small>
                )}
              </div>
              <div className="doctor-reschedule-availability">
                <span className="doctor-appointment-detail-label">Published availability windows</span>
                {availState.loading ? (
                  <p className="doctor-reschedule-hint">Loading published availability…</p>
                ) : availState.error ? (
                  <p className="doctor-reschedule-hint">{availState.error}</p>
                ) : selectedDateWindows.length === 0 ? (
                  <p className="doctor-reschedule-hint">No published availability windows for {rescheduleDate || 'this date'}.</p>
                ) : (
                  <>
                    <div className="doctor-reschedule-windows">
                      {selectedDateWindows.map(win => (
                        <span key={win.id} className="doctor-reschedule-window-pill">
                          {win.startTime}–{win.endTime}
                        </span>
                      ))}
                    </div>
                    {candidateSlots.length > 0 && (
                      <div className="doctor-reschedule-slots" aria-label="Candidate 30-minute start times">
                        {candidateSlots.map(slot => (
                          <button
                            key={slot}
                            type="button"
                            className={`doctor-reschedule-slot-chip${rescheduleTime === slot ? ' is-selected' : ''}`}
                            onClick={() => setRescheduleTime(slot)}
                            disabled={rescheduleSubmitting}
                          >
                            {slot}
                          </button>
                        ))}
                      </div>
                    )}
                    <small className="doctor-reschedule-hint">
                      Candidate 30-minute start times inside your published windows. Server validates notice and overlaps.
                    </small>
                  </>
                )}
              </div>
              <div className="doctor-reschedule-field">
                <label htmlFor="reschedule-time">New time</label>
                <input
                  id="reschedule-time"
                  type="time"
                  value={rescheduleTime}
                  onChange={event => setRescheduleTime(event.target.value)}
                  disabled={rescheduleSubmitting}
                  required
                />
              </div>
              <div className="doctor-reschedule-field">
                <label htmlFor="reschedule-reason">Reason (optional)</label>
                <textarea
                  id="reschedule-reason"
                  rows={3}
                  maxLength={1000}
                  value={rescheduleReason}
                  onChange={event => setRescheduleReason(event.target.value)}
                  placeholder="Optional note for the rescheduled appointment…"
                  disabled={rescheduleSubmitting}
                />
              </div>
              <div className="doctor-appointment-dialog-actions">
                <button
                  type="button"
                  className="doctor-appointment-action-button"
                  onClick={closeReschedule}
                  disabled={rescheduleSubmitting}
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  className="doctor-appointment-action-button doctor-reschedule-submit"
                  disabled={rescheduleSubmitting}
                >
                  {rescheduleSubmitting ? 'Rescheduling…' : 'Confirm Reschedule'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  )
}
