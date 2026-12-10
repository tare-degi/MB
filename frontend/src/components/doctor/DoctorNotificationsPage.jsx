import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  fetchDoctorNotifications,
  fetchDoctorUnreadCount,
  markAllDoctorNotificationsRead,
  markDoctorNotificationRead,
} from '../../api/doctorNotifications.js'
import { useAuth } from '../../context/AuthContext.jsx'
import { Icon } from '../patient/PatientDashboard.jsx'
import '../patient/PatientDashboard.css'
import './DoctorWorkspace.css'
import './DoctorNotificationsPage.css'

const TYPE_LABELS = {
  appointment_confirmed: 'Appointment confirmed',
  appointment_rejected: 'Appointment update',
  appointment_completed: 'Appointment completed',
  appointment_rescheduled: 'Appointment rescheduled',
  appointment_cancelled: 'Appointment cancelled',
  profile_approved: 'Profile approved',
  profile_rejected: 'Profile update',
  system: 'System message',
}

const FILTERS = [
  { key: 'all', label: 'All' },
  { key: 'unread', label: 'Unread' },
  { key: 'appointments', label: 'Appointments' },
  { key: 'profile', label: 'Account & profile' },
  { key: 'system', label: 'System' },
]

function groupForType(type = '') {
  if (type.startsWith('appointment_')) return 'appointments'
  if (type.startsWith('profile_')) return 'profile'
  if (type === 'system') return 'system'
  return 'system'
}

function iconForType(type = '') {
  if (type.startsWith('appointment_')) return 'calendar'
  if (type.startsWith('profile_')) return 'shield'
  return 'bell'
}

function formatAbsolute(value) {
  if (!value) return 'Date unavailable'
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return 'Date unavailable'
  return new Intl.DateTimeFormat('en', { month: 'short', day: 'numeric', year: 'numeric', hour: 'numeric', minute: '2-digit' }).format(date)
}

function formatRelative(value) {
  if (!value) return ''
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return ''
  const diffMs = date.getTime() - Date.now()
  const diffMins = Math.round(diffMs / 60000)
  const rtf = new Intl.RelativeTimeFormat('en', { numeric: 'auto' })
  if (Math.abs(diffMins) < 60) return rtf.format(diffMins, 'minute')
  const diffHours = Math.round(diffMins / 60)
  if (Math.abs(diffHours) < 24) return rtf.format(diffHours, 'hour')
  const diffDays = Math.round(diffHours / 24)
  if (Math.abs(diffDays) < 7) return rtf.format(diffDays, 'day')
  return ''
}

export default function DoctorNotificationsPage() {
  const { isDoctor } = useAuth()
  const [notifications, setNotifications] = useState([])
  const [unreadCount, setUnreadCount] = useState(0)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [filter, setFilter] = useState('all')
  const [pendingId, setPendingId] = useState(null)
  const [pendingAll, setPendingAll] = useState(false)

  const loadNotifications = useCallback(async ({ quiet = false } = {}) => {
    if (!isDoctor) return
    if (!quiet) setLoading(true)
    setError('')
    try {
      const [list, count] = await Promise.all([
        fetchDoctorNotifications({ limit: 100 }),
        fetchDoctorUnreadCount(),
      ])
      setNotifications(Array.isArray(list) ? list.filter(Boolean) : [])
      setUnreadCount(typeof count === 'number' ? count : 0)
    } catch (err) {
      setError(err?.message || 'Could not load notifications.')
    } finally {
      if (!quiet) setLoading(false)
    }
  }, [isDoctor])

  useEffect(() => {
    loadNotifications()
  }, [loadNotifications])

  const handleRead = useCallback(async (notificationId) => {
    if (!notificationId || pendingId || pendingAll) return
    setPendingId(notificationId)
    setError('')
    try {
      await markDoctorNotificationRead(notificationId)
      await loadNotifications({ quiet: true })
    } catch (err) {
      setError(err?.message || 'Could not mark notification as read.')
    } finally {
      setPendingId(null)
    }
  }, [loadNotifications, pendingAll, pendingId])

  const handleReadAll = useCallback(async () => {
    if (pendingAll || pendingId || unreadCount === 0) return
    setPendingAll(true)
    setError('')
    try {
      await markAllDoctorNotificationsRead()
      await loadNotifications({ quiet: true })
    } catch (err) {
      setError(err?.message || 'Could not mark all notifications as read.')
    } finally {
      setPendingAll(false)
    }
  }, [loadNotifications, pendingAll, pendingId, unreadCount])

  const counts = useMemo(() => {
    const byGroup = { all: notifications.length, unread: 0, appointments: 0, profile: 0, system: 0 }
    notifications.forEach(item => {
      if (!item.isRead) byGroup.unread += 1
      const group = groupForType(item.type)
      if (byGroup[group] != null) byGroup[group] += 1
    })
    return byGroup
  }, [notifications])

  const visible = useMemo(() => notifications.filter(item => {
    if (filter === 'unread') return !item.isRead
    if (filter === 'all') return true
    return groupForType(item.type) === filter
  }), [filter, notifications])

  if (!isDoctor) return null

  return (
    <div className="doctor-workspace-page doctor-notifications-page">
      <header className="dwp-hero">
        <div className="dwp-hero-copy">
          <span className="patient-overline">COMMUNICATION</span>
          <h1>Notifications</h1>
          <p>Appointment updates, profile decisions, and system messages for your Doctor account.</p>
        </div>
        <div className="dwp-hero-actions">
          <div className="dwp-stat-chip" aria-label={`${unreadCount} unread notifications`}>
            <b>{unreadCount}</b>
            <span>Unread</span>
          </div>
          <button type="button" className="dwp-btn-secondary" onClick={handleReadAll} disabled={loading || pendingAll || unreadCount === 0}>
            {pendingAll ? 'Updating…' : 'Mark all as read'}
          </button>
        </div>
      </header>

      <nav className="dwp-filters" aria-label="Notification filters">
        {FILTERS.map(item => (
          <button
            key={item.key}
            type="button"
            className={`dwp-filter${filter === item.key ? ' is-active' : ''}`}
            aria-pressed={filter === item.key}
            onClick={() => setFilter(item.key)}
          >
            <span>{item.label}</span>
            <small>{counts[item.key] ?? 0}</small>
          </button>
        ))}
      </nav>

      {error && <div className="dwp-alert is-error" role="alert"><Icon name="close" size={16} /><p>{error}</p></div>}

      {loading ? (
        <div className="dwp-state" role="status" aria-live="polite">
          <span className="dwp-state-icon"><Icon name="bell" size={18} /></span>
          <div><h2>Loading notifications</h2><p>Fetching your latest updates…</p></div>
        </div>
      ) : visible.length === 0 ? (
        <div className="dwp-state">
          <span className="dwp-state-icon"><Icon name="bell" size={18} /></span>
          <div>
            <h2>{filter === 'unread' ? 'No unread notifications' : 'No notifications yet'}</h2>
            <p>{filter === 'unread' ? 'You are caught up. New unread updates will appear here.' : 'Appointment updates, profile decisions, and system messages will appear here when available.'}</p>
          </div>
        </div>
      ) : (
        <ul className="dn-list" role="list">
          {visible.map(notification => {
            const relative = formatRelative(notification.createdAt)
            const isPending = pendingId === notification.notificationId
            return (
              <li key={notification.notificationId} className={`dn-item${notification.isRead ? ' is-read' : ' is-unread'}`}>
                <span className={`dn-icon dn-type-${groupForType(notification.type)}`} aria-hidden="true"><Icon name={iconForType(notification.type)} size={17} /></span>
                <div className="dn-body">
                  <div className="dn-top">
                    <span className="dn-type">{TYPE_LABELS[notification.type] || 'Notification'}</span>
                    <span className="dn-time" title={formatAbsolute(notification.createdAt)}>{relative ? `${relative} · ${formatAbsolute(notification.createdAt)}` : formatAbsolute(notification.createdAt)}</span>
                  </div>
                  <h2>{notification.title || 'Update'}</h2>
                  <p>{notification.message || 'No additional details were provided.'}</p>
                  {notification.appointmentId && <p className="dn-ref"><Icon name="calendar" size={13} />Related appointment: <span>{notification.appointmentId}</span></p>}
                </div>
                <div className="dn-actions">
                  {!notification.isRead ? (
                    <button type="button" className="dn-read-btn" onClick={() => handleRead(notification.notificationId)} disabled={isPending || pendingAll} aria-label="Mark notification as read">
                      {isPending ? 'Saving…' : <><Icon name="check" size={14} />Mark read</>}
                    </button>
                  ) : (
                    <span className="dn-read-state"><Icon name="check" size={13} />Read</span>
                  )}
                </div>
              </li>
            )
          })}
        </ul>
      )}
    </div>
  )
}
