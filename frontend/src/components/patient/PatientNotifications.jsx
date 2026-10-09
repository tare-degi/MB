import { useMemo, useState } from 'react'
import SelectDropdown from '../common/SelectDropdown.jsx'
import { Icon, PatientDashboardTopbar, PatientSidebar } from './PatientDashboard.jsx'
import './PatientNotifications.css'

const categoryOptions = [
  { value: 'ALL', label: 'All notifications' },
  { value: 'APPOINTMENTS', label: 'Appointments' },
  { value: 'DOCTORS', label: 'Doctors' },
  { value: 'SYSTEM', label: 'System' },
]

const demoNotifications = [
  { id: 'n-1001', category: 'APPOINTMENTS', icon: 'check', title: 'Appointment confirmed', description: 'Your visit with Dr. Olivia Bennett is confirmed for Thursday, October 15 at 10:30 AM.', time: 'Today · 9:15 AM', read: false, action: 'View appointment', href: '/patient/appointments' },
  { id: 'n-1002', category: 'APPOINTMENTS', icon: 'calendar', title: 'Upcoming appointment reminder', description: 'Your appointment with Dr. James Wilson is in 2 days. Please arrive a few minutes early.', time: 'Yesterday · 4:30 PM', read: false, action: 'View appointments', href: '/patient/appointments' },
  { id: 'n-1003', category: 'APPOINTMENTS', icon: 'clock', title: 'Appointment time updated', description: 'Your visit with Dr. Daniel Kim was rescheduled to Monday, October 19 at 9:00 AM.', time: 'October 10 · 11:20 AM', read: true, action: 'View appointment', href: '/patient/appointments' },
  { id: 'n-1004', category: 'APPOINTMENTS', icon: 'close', title: 'Appointment cancelled', description: 'Your appointment with Dr. Aisha Patel on October 6 was cancelled.', time: 'October 5 · 2:45 PM', read: true, action: 'View appointments', href: '/patient/appointments' },
  { id: 'n-1005', category: 'APPOINTMENTS', icon: 'check', title: 'Appointment completed', description: 'Your visit with Dr. Sara Ahmed is marked complete. We hope your appointment went well.', time: 'September 28 · 12:10 PM', read: true, action: 'View appointments', href: '/patient/appointments' },
  { id: 'n-1006', category: 'DOCTORS', icon: 'doctors', title: 'A doctor you viewed has new availability', description: 'Dr. Michael Chen has opened additional appointment times this week.', time: 'September 25 · 8:00 AM', read: false, action: 'View doctor', href: '/doctors/6' },
  { id: 'n-1007', category: 'SYSTEM', icon: 'person', title: 'Keep your profile up to date', description: 'Review your contact details so they are ready when you manage your care.', time: 'September 20 · 10:05 AM', read: true, action: 'Review profile', href: '/patient/profile' },
]

const emailPreferenceGroups = [
  { key: 'appointmentUpdates', label: 'Appointment updates', description: 'Booked, confirmed, rejected, rescheduled, cancelled, and completed appointments.' },
  { key: 'appointmentReminders', label: 'Appointment reminders', description: 'Reminders about upcoming visits and what to expect.' },
  { key: 'doctorUpdates', label: 'Doctor updates', description: 'Important availability and care updates from doctors.' },
  { key: 'accountUpdates', label: 'Account and system updates', description: 'Important account, privacy, and system information.' },
]

function getPatientEmail() {
  try {
    const profile = JSON.parse(window.localStorage.getItem('carepoint-demo-patient-profile') || '{}')
    return profile.email || 'alex.morgan@example.com'
  } catch {
    return 'alex.morgan@example.com'
  }
}

function PreferenceSwitch({ checked, label, onChange, disabled = false }) {
  return <button type="button" className="patient-notification-switch" role="switch" aria-checked={checked} aria-label={label} disabled={disabled} onClick={() => onChange(!checked)}><span /></button>
}

function NotificationRecord({ notification, onRead }) {
  return <article className={`patient-notification-card${notification.read ? ' is-read' : ' is-unread'}`}>
    <button type="button" className="patient-notification-content" onClick={() => onRead(notification.id)} aria-label={`${notification.read ? 'Read' : 'Mark as read'} notification: ${notification.title}`} aria-pressed={notification.read}>
      <span className={`patient-notification-icon ${notification.category.toLowerCase()}`}><Icon name={notification.icon} size={19} /></span>
      <span className="patient-notification-copy"><span className="patient-notification-title">{notification.title}</span><span className="patient-notification-description">{notification.description}</span><span className="patient-notification-time">{notification.time}</span></span>
      {!notification.read && <span className="patient-notification-unread-dot" aria-label="Unread" />}
    </button>
    <div className="patient-notification-actions">
      <a href={notification.href} className="patient-notification-link" onClick={() => onRead(notification.id)}>{notification.action}<Icon name="arrow" size={14} /></a>
      {!notification.read && <button type="button" className="patient-notification-mark-read" onClick={() => onRead(notification.id)}>Mark as read</button>}
    </div>
  </article>
}

export default function PatientNotifications() {
  const [notifications, setNotifications] = useState(demoNotifications)
  const [category, setCategory] = useState('ALL')
  const [emailPreferences, setEmailPreferences] = useState({ enabled: true, appointmentUpdates: true, appointmentReminders: true, doctorUpdates: true, accountUpdates: true })
  const patientEmail = useMemo(() => getPatientEmail(), [])
  const unreadCount = useMemo(() => notifications.filter(notification => !notification.read).length, [notifications])
  const visibleNotifications = useMemo(() => notifications.filter(notification => category === 'ALL' || notification.category === category), [notifications, category])

  const markAsRead = id => setNotifications(current => current.map(notification => notification.id === id ? { ...notification, read: true } : notification))
  const markAllAsRead = () => setNotifications(current => current.map(notification => ({ ...notification, read: true })))
  const setEmailEnabled = enabled => setEmailPreferences(current => ({ ...current, enabled }))
  const setEmailCategory = (key, enabled) => setEmailPreferences(current => ({ ...current, [key]: enabled }))

  return <div className="patient-dashboard patient-notifications-page">
    <PatientDashboardTopbar />
    <div className="patient-dashboard-shell">
      <PatientSidebar activePage="notifications" />
      <main className="patient-dashboard-main patient-notifications-main">
        <header className="patient-notifications-heading">
          <div><span className="patient-overline">YOUR CARE UPDATES</span><div className="patient-notifications-title-row"><h1>Notifications</h1><span className="patient-notifications-unread-total">{unreadCount} unread</span></div><p>Stay up to date with appointments, doctors, and your Carepoint account.</p></div>
          {unreadCount > 0 && <button type="button" className="patient-notifications-mark-all" onClick={markAllAsRead}>Mark all as read</button>}
        </header>

        <section className="patient-notification-preferences" aria-labelledby="patient-notification-preferences-title">
          <div className="patient-notification-preferences-heading"><div><span className="patient-overline">STAY INFORMED</span><h2 id="patient-notification-preferences-title">Notification Preferences</h2><p>Choose which important updates you would like Carepoint to email.</p></div></div>
          <div className="patient-notification-email-address"><span className="patient-notification-email-icon"><Icon name="person" size={17} /></span><span><small>Email address on your profile</small><b>{patientEmail}</b></span><a href="/patient/profile">Manage profile</a></div>
          <div className="patient-notification-preference-row patient-notification-master-row"><span><b>Email Notifications</b><small>Receive important Carepoint appointment and account updates by email.</small></span><PreferenceSwitch checked={emailPreferences.enabled} label="Email Notifications" onChange={setEmailEnabled} /></div>
          <div className="patient-notification-category-preferences">{emailPreferenceGroups.map(group => <div className="patient-notification-preference-row" key={group.key}><span><b>{group.label}</b><small>{group.description}</small></span><PreferenceSwitch checked={emailPreferences[group.key]} label={group.label} disabled={!emailPreferences.enabled} onChange={enabled => setEmailCategory(group.key, enabled)} /></div>)}</div>
          <p className="patient-notification-email-note">These demo preferences do not send email. Email delivery will require backend and email service integration.</p>
        </section>

        <section className="patient-notifications-panel" aria-label="Patient notifications">
          <div className="patient-notifications-toolbar"><div><h2>Inbox</h2><span>{unreadCount} unread {unreadCount === 1 ? 'notification' : 'notifications'}</span></div><div className="patient-notifications-filter"><SelectDropdown label="Filter notifications" value={category} options={categoryOptions} onChange={setCategory} /></div></div>
          <p className="patient-notifications-demo"><span>DEMO</span> Sample notifications are shown for preview. Changes apply for this session.</p>
          {visibleNotifications.length ? <div className="patient-notifications-list">{visibleNotifications.map(notification => <NotificationRecord key={notification.id} notification={notification} onRead={markAsRead} />)}</div> : <div className="patient-notifications-empty"><span><Icon name="bell" size={24} /></span><h2>No notifications here</h2><p>There are no {categoryOptions.find(option => option.value === category)?.label.toLowerCase()} to show right now. New updates will appear here.</p></div>}
        </section>
      </main>
    </div>
  </div>
}
