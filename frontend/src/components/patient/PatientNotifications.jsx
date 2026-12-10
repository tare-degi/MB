import { useCallback, useEffect, useMemo, useState } from 'react'
import {
  fetchPatientNotifications,
  fetchPatientUnreadCount,
  markAllPatientNotificationsRead,
  markPatientNotificationRead,
  notifyPatientNotificationsUpdated,
} from '../../api/patientNotifications.js'
import { useAuth } from '../../context/AuthContext.jsx'
import { Icon, PatientDashboardTopbar, PatientSidebar } from './PatientDashboard.jsx'
import './PatientNotifications.css'

const FILTERS = [
  { key: 'all', label: 'All' },
  { key: 'unread', label: 'Unread' },
  { key: 'offers', label: 'Offers' },
  { key: 'appointments', label: 'Appointments' },
]

function groupForType(type = '') {
  if (type === 'offer_published' || type === 'offer_booked') return 'offers'
  if (type === 'appointment_rescheduled') return 'appointments'
  return 'other'
}

function iconForType(type = '') {
  if (type === 'offer_published' || type === 'offer_booked' || type === 'appointment_rescheduled') {
    return 'calendar'
  }
  if (type === 'patient_registration_approved') return 'check'
  return 'bell'
}

function iconToneForType(type = '') {
  if (type === 'offer_published' || type === 'offer_booked') return 'appointments'
  if (type === 'appointment_rescheduled') return 'doctors'
  return 'system'
}

function linkForType(type = '') {
  if (type === 'offer_published') return { href: '/patient/offers', label: 'View offers' }
  if (type === 'offer_booked' || type === 'appointment_rescheduled') {
    return { href: '/patient/appointments', label: 'View appointments' }
  }
  if (type === 'patient_registration_approved' || type === 'patient_registration_rejected') {
    return { href: '/patient/clinic-registration', label: 'View clinic registration' }
  }
  return null
}

function formatTimestamp(value) {
  if (!value) return 'Date unavailable'
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return 'Date unavailable'
  return new Intl.DateTimeFormat('en', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  }).format(date)
}

export default function PatientNotifications() {
  const { isPatient } = useAuth()
  const [notifications, setNotifications] = useState([])
  const [unreadCount, setUnreadCount] = useState(0)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [filter, setFilter] = useState('all')
  const [pendingId, setPendingId] = useState(null)
  const [pendingAll, setPendingAll] = useState(false)

  const loadNotifications = useCallback(async ({ quiet = false } = {}) => {
    if (!isPatient) return
    if (!quiet) setLoading(true)
    setError('')
    try {
      const [list, count] = await Promise.all([
        fetchPatientNotifications({ limit: 100 }),
        fetchPatientUnreadCount(),
      ])
      setNotifications(list)
      setUnreadCount(count)
    } catch (err) {
      setError(err?.message || 'Could not load your notifications.')
    } finally {
      if (!quiet) setLoading(false)
    }
  }, [isPatient])

  useEffect(() => {
    if (!isPatient) return undefined
    let active = true
    Promise.all([
      fetchPatientNotifications({ limit: 100 }),
      fetchPatientUnreadCount(),
    ])
      .then(([list, count]) => {
        if (!active) return
        setNotifications(list)
        setUnreadCount(count)
        setError('')
      })
      .catch(err => {
        if (active) setError(err?.message || 'Could not load your notifications.')
      })
      .finally(() => {
        if (active) setLoading(false)
      })
    return () => { active = false }
  }, [isPatient])

  const handleMarkRead = useCallback(async (notificationId) => {
    if (!notificationId || pendingId || pendingAll) return
    setPendingId(notificationId)
    setError('')
    try {
      const result = await markPatientNotificationRead(notificationId)
      setNotifications(current => current.map(item => (
        item.notificationId === notificationId
          ? { ...item, readAt: result.readAt, isRead: true }
          : item
      )))
      const nextCount = await fetchPatientUnreadCount()
      setUnreadCount(nextCount)
      notifyPatientNotificationsUpdated()
    } catch (err) {
      setError(err?.message || 'Could not mark notification as read.')
    } finally {
      setPendingId(null)
    }
  }, [pendingAll, pendingId])

  const handleMarkAllRead = useCallback(async () => {
    if (pendingAll || pendingId || unreadCount === 0) return
    setPendingAll(true)
    setError('')
    try {
      await markAllPatientNotificationsRead()
      const nowIso = new Date().toISOString()
      setNotifications(current => current.map(item => (
        item.isRead ? item : { ...item, readAt: item.readAt ?? nowIso, isRead: true }
      )))
      const nextCount = await fetchPatientUnreadCount()
      setUnreadCount(nextCount)
      notifyPatientNotificationsUpdated()
    } catch (err) {
      setError(err?.message || 'Could not mark all notifications as read.')
    } finally {
      setPendingAll(false)
    }
  }, [pendingAll, pendingId, unreadCount])

  const visible = useMemo(() => notifications.filter(item => {
    if (filter === 'unread') return !item.isRead
    if (filter === 'all') return true
    return groupForType(item.type) === filter
  }), [filter, notifications])

  return (
    <div className="patient-dashboard patient-notifications-page">
      <PatientDashboardTopbar />
      <div className="patient-dashboard-shell">
        <PatientSidebar activePage="notifications" />
        <main className="patient-dashboard-main patient-notifications-main" aria-live="polite">
          <header className="patient-notifications-heading">
            <div>
              <span className="patient-overline">YOUR CARE UPDATES</span>
              <div className="patient-notifications-title-row">
                <h1>Notifications</h1>
                {unreadCount > 0 && (
                  <span className="patient-notifications-unread-total">
                    {unreadCount} unread
                  </span>
                )}
              </div>
              <p>Updates about your appointment offers, bookings, and rescheduled visits.</p>
            </div>
            <button
              type="button"
              className="patient-notifications-mark-all"
              onClick={handleMarkAllRead}
              disabled={loading || pendingAll || Boolean(pendingId) || unreadCount === 0}
            >
              {pendingAll ? 'Marking all read…' : 'Mark all as read'}
            </button>
          </header>

          <section className="patient-notifications-panel" aria-label="Patient notifications">
            <div className="patient-notifications-toolbar">
              <div>
                <h2>Inbox</h2>
                <span>{notifications.length} total</span>
              </div>
              <div className="patient-notifications-tabs" role="tablist" aria-label="Filter notifications">
                {FILTERS.map(item => (
                  <button
                    key={item.key}
                    type="button"
                    role="tab"
                    aria-selected={filter === item.key}
                    className={`patient-notifications-tab${filter === item.key ? ' is-active' : ''}`}
                    onClick={() => setFilter(item.key)}
                  >
                    {item.label}
                  </button>
                ))}
              </div>
            </div>

            {error && (
              <div className="patient-notifications-error" role="alert">
                <span>{error}</span>
                <button type="button" className="patient-notification-mark-read" onClick={() => loadNotifications()}>
                  Try again
                </button>
              </div>
            )}

            {loading ? (
              <div className="patient-notifications-empty" role="status">
                <span><Icon name="bell" size={24} /></span>
                <h2>Loading notifications…</h2>
                <p>Fetching your latest Carepoint updates.</p>
              </div>
            ) : visible.length === 0 ? (
              <div className="patient-notifications-empty">
                <span><Icon name="bell" size={24} /></span>
                <h2>{filter === 'unread' && notifications.length > 0 ? 'All caught up' : 'No notifications yet'}</h2>
                <p>
                  {filter === 'unread' && notifications.length > 0
                    ? 'You have no unread notifications right now.'
                    : 'Updates about your appointment offers and bookings will appear here.'}
                </p>
              </div>
            ) : (
              <div className="patient-notifications-list">
                {visible.map(item => {
                  const actionLink = linkForType(item.type)
                  const isBusy = pendingId === item.notificationId
                  return (
                    <article
                      key={item.notificationId}
                      className={`patient-notification-card${item.isRead ? '' : ' is-unread'}`}
                    >
                      <div className="patient-notification-content">
                        <span className={`patient-notification-icon ${iconToneForType(item.type)}`}>
                          <Icon name={iconForType(item.type)} size={20} />
                        </span>
                        <div className="patient-notification-copy">
                          <span className="patient-notification-title">{item.title}</span>
                          <span className="patient-notification-description">{item.message}</span>
                          <span className="patient-notification-time">{formatTimestamp(item.createdAt)}</span>
                        </div>
                        {!item.isRead && (
                          <span className="patient-notification-unread-dot" aria-label="Unread" />
                        )}
                      </div>
                      <div className="patient-notification-actions">
                        {actionLink && (
                          <a href={actionLink.href} className="patient-notification-link">
                            {actionLink.label}
                          </a>
                        )}
                        {!item.isRead && (
                          <button
                            type="button"
                            className="patient-notification-mark-read"
                            onClick={() => handleMarkRead(item.notificationId)}
                            disabled={isBusy || pendingAll || Boolean(pendingId)}
                          >
                            {isBusy ? 'Marking…' : 'Mark as read'}
                          </button>
                        )}
                      </div>
                    </article>
                  )
                })}
              </div>
            )}
          </section>
        </main>
      </div>
    </div>
  )
}
