import { useCallback, useEffect, useState } from 'react'
import { fetchDoctorAppointments } from '../../api/doctorAppointments.js'
import { fetchDoctorUnreadCount } from '../../api/doctorNotifications.js'
import { ApiRequestError } from '../../api/client.js'
import { useAuth } from '../../context/AuthContext.jsx'
import { Icon } from '../patient/PatientDashboard.jsx'
import './DoctorDashboardPage.css'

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
  // Parse YYYY-MM-DD date-only strings as local calendar dates,
  // avoiding UTC timezone shifts from new Date("YYYY-MM-DD").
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

export default function DoctorDashboardPage({ data }) {
  const { isDoctor } = useAuth()
  const profile = data?.profile
  const approvalStatus = profile?.approvalStatus
  const doctorName = data?.user?.name

  const [appointments, setAppointments] = useState([])
  const [unreadCount, setUnreadCount] = useState(0)
  const [notificationError, setNotificationError] = useState('')
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')

  const loadDashboard = useCallback(async () => {
    setLoading(true)
    setError('')
    setNotificationError('')
    try {
      const list = await fetchDoctorAppointments()
      setAppointments(list)
    } catch (err) {
      if (err instanceof ApiRequestError && err.status === 401) {
        setError('Your sign-in session has expired. Please sign in again.')
      } else {
        setError(err.message || 'Could not load appointment information.')
      }
    }
    try {
      const count = await fetchDoctorUnreadCount()
      setUnreadCount(count)
    } catch (err) {
      setNotificationError('Unable to load notification count.')
      setUnreadCount(0)
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    if (isDoctor) loadDashboard()
  }, [isDoctor, loadDashboard])

  const today = localDateString()

  const todaysAppointments = appointments.filter(appointment => appointment.scheduledDate === today)
  const upcomingAppointments = appointments
    .filter(appointment => appointment.scheduledDate > today && UPCOMING_STATUSES.has(appointment.status))
    .sort((a, b) => {
      if (a.scheduledDate !== b.scheduledDate) return a.scheduledDate.localeCompare(b.scheduledDate)
      return (a.scheduledTime || '').localeCompare(b.scheduledTime || '')
    })
  const completedAppointments = appointments.filter(appointment => appointment.status === 'completed')
  const cancelledAppointments = appointments.filter(appointment => appointment.status === 'cancelled')

  const statusBreakdown = appointments.reduce((acc, appointment) => {
    acc[appointment.status] = (acc[appointment.status] || 0) + 1
    return acc
  }, {})

  const nextThree = upcomingAppointments.slice(0, 3)

  const recentActivity = [...appointments]
    .sort((a, b) => (b.updatedAt || '').localeCompare(a.updatedAt || ''))
    .slice(0, 5)

  if (!isDoctor) return null

  if (loading) {
    return <div className="doctor-dashboard-state" role="status">Loading your dashboard…</div>
  }

  if (error) {
    return <div className="doctor-dashboard-state error" role="alert">{error}</div>
  }

  return (
    <div className="doctor-dashboard-page">
      <header className="doctor-dashboard-header">
        <span className="patient-overline">DASHBOARD</span>
        <h1>Today's Overview</h1>
        <p>{doctorName ? `Welcome back, ${doctorName}` : 'Welcome back, Doctor'}</p>
        <span className={`doctor-dashboard-status ${(approvalStatus || 'pending').toLowerCase()}`} role="status">
          {approvalStatus ? approvalStatus.charAt(0).toUpperCase() + approvalStatus.slice(1) : 'Pending'}
        </span>
      </header>

      {notificationError && (
        <div className="doctor-dashboard-state error" role="alert">{notificationError}</div>
      )}

      <div className="doctor-dashboard-stats">
        <div className="doctor-dashboard-stat-card">
          <span className="doctor-dashboard-stat-label">Today's Appointments</span>
          <span className="doctor-dashboard-stat-value">{todaysAppointments.length}</span>
        </div>
        <div className="doctor-dashboard-stat-card">
          <span className="doctor-dashboard-stat-label">Upcoming</span>
          <span className="doctor-dashboard-stat-value">{upcomingAppointments.length}</span>
        </div>
        <div className="doctor-dashboard-stat-card">
          <span className="doctor-dashboard-stat-label">Completed</span>
          <span className="doctor-dashboard-stat-value">{completedAppointments.length}</span>
        </div>
        <div className="doctor-dashboard-stat-card">
          <span className="doctor-dashboard-stat-label">Cancelled</span>
          <span className="doctor-dashboard-stat-value">{cancelledAppointments.length}</span>
        </div>
        <div className="doctor-dashboard-stat-card">
          <span className="doctor-dashboard-stat-label">Unread Notifications</span>
          <span className="doctor-dashboard-stat-value">{unreadCount}</span>
        </div>
      </div>

      <section className="doctor-dashboard-card" aria-labelledby="next-appointments-heading">
        <div className="doctor-dashboard-card-heading">
          <span className="doctor-dashboard-card-icon"><Icon name="calendar" size={19} /></span>
          <div>
            <span className="patient-overline">NEXT APPOINTMENTS</span>
            <h2 id="next-appointments-heading">Upcoming Appointments</h2>
          </div>
          <a href="/doctor/appointments" className="doctor-dashboard-view-all">View All</a>
        </div>
        {nextThree.length === 0 ? (
          <p className="doctor-dashboard-empty">No upcoming appointments scheduled.</p>
        ) : (
          <div className="doctor-dashboard-appointments-list">
            {nextThree.map(appointment => (
              <div key={appointment.appointmentId} className="doctor-dashboard-appointment-card">
                <div className="doctor-dashboard-appointment-info">
                  <span className="doctor-dashboard-appointment-date">{formatDate(appointment.scheduledDate)}</span>
                  <span className="doctor-dashboard-appointment-time">{formatTime(appointment.scheduledTime)}</span>
                </div>
                <div className="doctor-dashboard-appointment-details">
                  <span className="doctor-dashboard-appointment-patient">{appointment.patientName}</span>
                  <span className="doctor-dashboard-appointment-specialty">{appointment.specialtyName || 'Not specified'}</span>
                </div>
                <span className={`doctor-dashboard-appointment-status ${appointment.status}`}>{STATUS_LABELS[appointment.status]}</span>
              </div>
            ))}
          </div>
        )}
      </section>

      <section className="doctor-dashboard-card" aria-labelledby="recent-activity-heading">
        <div className="doctor-dashboard-card-heading">
          <span className="doctor-dashboard-card-icon"><Icon name="clock" size={19} /></span>
          <div>
            <span className="patient-overline">RECENT ACTIVITY</span>
            <h2 id="recent-activity-heading">Recent Activity</h2>
          </div>
        </div>
        {recentActivity.length === 0 ? (
          <p className="doctor-dashboard-empty">No recent activity.</p>
        ) : (
          <div className="doctor-dashboard-activity-list">
            {recentActivity.map(appointment => (
              <div key={appointment.appointmentId} className="doctor-dashboard-activity-item">
                <div className="doctor-dashboard-activity-info">
                  <span className="doctor-dashboard-activity-patient">{appointment.patientName}</span>
                  <span className="doctor-dashboard-activity-action">{appointment.status}</span>
                  <span className="doctor-dashboard-activity-date">{formatDate(appointment.scheduledDate)}</span>
                </div>
                <span className={`doctor-dashboard-activity-status ${appointment.status}`}>{STATUS_LABELS[appointment.status]}</span>
              </div>
            ))}
          </div>
        )}
      </section>

      <section className="doctor-dashboard-card" aria-labelledby="status-breakdown-heading">
        <div className="doctor-dashboard-card-heading">
          <span className="doctor-dashboard-card-icon"><Icon name="check" size={19} /></span>
          <div>
            <span className="patient-overline">STATUS BREAKDOWN</span>
            <h2 id="status-breakdown-heading">Appointment Statuses</h2>
          </div>
        </div>
        {Object.entries(statusBreakdown).length === 0 ? (
          <p className="doctor-dashboard-empty">No appointments recorded.</p>
        ) : (
          <div className="doctor-dashboard-breakdown-list">
            {Object.entries(statusBreakdown).map(([status, count]) => (
              <div key={status} className="doctor-dashboard-breakdown-item">
                <span className="doctor-dashboard-breakdown-label">{STATUS_LABELS[status]}</span>
                <span className="doctor-dashboard-breakdown-value">{count}</span>
              </div>
            ))}
          </div>
        )}
      </section>

      <nav className="doctor-dashboard-nav">
        <a href="/doctor/appointments" className="doctor-dashboard-nav-link">
          <span className="doctor-dashboard-nav-icon"><Icon name="calendar" size={18} /></span>
          Manage Appointments
        </a>
        <a href="/doctor/schedule" className="doctor-dashboard-nav-link">
          <span className="doctor-dashboard-nav-icon"><Icon name="clock" size={18} /></span>
          Weekly Schedule
        </a>
        <a href="/doctor/notifications" className="doctor-dashboard-nav-link">
          <span className="doctor-dashboard-nav-icon"><Icon name="bell" size={18} /></span>
          Notifications ({unreadCount > 0 ? unreadCount : '0'})
        </a>
        <a href="/doctor/profile" className="doctor-dashboard-nav-link">
          <span className="doctor-dashboard-nav-icon"><Icon name="person" size={18} /></span>
          Professional Profile
        </a>
      </nav>
    </div>
  )
}
