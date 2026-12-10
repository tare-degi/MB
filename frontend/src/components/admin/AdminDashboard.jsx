import { useCallback, useEffect, useState } from 'react'
import { AdminHeader, AdminIcon, AdminSidebar } from './AdminLayout.jsx'
import { fetchAdminDashboard } from '../../api/adminDashboard.js'
import { ApiRequestError } from '../../api/client.js'
import './AdminDashboard.css'

const DASHBOARD_MONTHS = 6

function StatCard({ icon, label, value, note, tone }) {
  return <article className={`doctor-stat-card ${tone}`}>
    <span className="doctor-stat-icon"><AdminIcon name={icon} size={19} /></span>
    <span className="doctor-stat-label">{label}</span>
    <strong>{value}</strong>
    <span className="doctor-stat-note">{note}</span>
  </article>
}

function BarChart({ series, tone = 'green' }) {
  const max = Math.max(...series.map(item => item.value), 1)
  return <div className={`admin-bar-chart admin-bar-chart--${tone}`} role="img" aria-label={series.map(item => `${item.label}: ${item.value}`).join(', ')}>
    {series.map(item => <div className="admin-bar" key={item.label}>
      <span className="admin-bar-value">{item.value}</span>
      <span className="admin-bar-track"><span className="admin-bar-fill" style={{ height: `${Math.max(Math.round((item.value / max) * 100), 4)}%` }} /></span>
      <span className="admin-bar-label">{item.label}</span>
    </div>)}
  </div>
}

function HBarChart({ series, tone = 'green' }) {
  const max = Math.max(...series.map(item => item.value), 1)
  return <div className="admin-hbar-chart" role="img" aria-label={series.map(item => `${item.label}: ${item.value}`).join(', ')}>
    {series.map(item => <div className="admin-hbar-row" key={item.label}>
      <span className="admin-hbar-label">{item.label}</span>
      <span className="admin-hbar-track"><span className={`admin-hbar-fill ${tone}`} style={{ width: `${Math.max(Math.round((item.value / max) * 100), 3)}%` }} /></span>
      <span className="admin-hbar-value">{item.value}</span>
    </div>)}
  </div>
}

function ChartCard({ title, note, children, empty = false, emptyMessage }) {
  return <article className="admin-chart-card">
    <div className="admin-chart-heading"><b>{title}</b><small>{note}</small></div>
    {empty
      ? <div className="admin-chart-empty"><AdminIcon name="chart" size={22} /><p>{emptyMessage}</p></div>
      : children}
  </article>
}

function QuickAction({ icon, title, description, href, tone = 'green' }) {
  return <a className={`admin-shortcut-card admin-shortcut-card--${tone}`} href={href}>
    <div className="admin-shortcut-header">
      <span className="admin-shortcut-icon">
        <AdminIcon name={icon} size={18} />
      </span>
      <span className="admin-shortcut-arrow" aria-hidden="true">
        <svg width="15" height="15" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
          <path d="M5 12h14M12 5l7 7-7 7" />
        </svg>
      </span>
    </div>
    <div className="admin-shortcut-content">
      <span className="admin-shortcut-title">{title}</span>
      <p className="admin-shortcut-description">{description}</p>
    </div>
  </a>
}

function formatMonth(month) {
  const match = String(month).match(/^(\d{4})-(\d{2})$/)
  if (!match) return String(month)
  return new Intl.DateTimeFormat('en', { month: 'short' }).format(
    new Date(Number(match[1]), Number(match[2]) - 1, 1),
  )
}

function formatDateTime(value) {
  if (!value) return '—'
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return String(value)
  return new Intl.DateTimeFormat('en', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
  }).format(date)
}

function formatScheduled(dateKey, time) {
  const match = String(dateKey || '').match(/^(\d{4})-(\d{2})-(\d{2})$/)
  if (!match) return '—'
  const date = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]))
  const dateLabel = new Intl.DateTimeFormat('en', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  }).format(date)
  const timeMatch = String(time || '').match(/^(\d{2}):(\d{2})/)
  if (!timeMatch) return dateLabel
  const timeLabel = new Intl.DateTimeFormat('en', {
    hour: 'numeric',
    minute: '2-digit',
  }).format(new Date(2000, 0, 1, Number(timeMatch[1]), Number(timeMatch[2])))
  return `${dateLabel} · ${timeLabel}`
}

function initialsOf(name = '') {
  return String(name).trim().split(/\s+/).filter(Boolean).slice(0, 2)
    .map(part => part[0]).join('').toUpperCase() || '—'
}

function dashboardErrorMessage(error) {
  if (error instanceof ApiRequestError && error.status === 401) {
    return 'Your administrator session has expired. Sign in again to view the dashboard.'
  }
  return error?.message || 'Carepoint could not retrieve the dashboard data.'
}

function DashboardLoading() {
  return <section className="admin-dashboard-state" aria-live="polite" aria-busy="true">
    <span className="admin-dashboard-spinner" aria-hidden="true" />
    <b>Loading platform data</b>
    <p>Reading the latest counts and activity from Carepoint.</p>
  </section>
}

function DashboardError({ message, onRetry, retrying }) {
  return <section className="admin-dashboard-state admin-dashboard-state--error" role="alert">
    <span><AdminIcon name="alert" size={22} /></span>
    <b>Dashboard data could not be loaded</b>
    <p>{message}</p>
    <button type="button" className="doctor-action-secondary" onClick={onRetry} disabled={retrying}>
      {retrying ? 'Retrying…' : 'Try again'}
    </button>
  </section>
}

function RecentActivity({ activity }) {
  const { appointments, registrations } = activity

  return <div className="admin-activity-grid">
    <article className="admin-chart-card admin-activity-card">
      <div className="admin-chart-heading">
        <b>Recent appointments</b>
        <small>{appointments.length ? `Latest ${appointments.length}` : 'No records'}</small>
      </div>
      {appointments.length
        ? <div className="admin-activity-list">
          {appointments.map(appointment => <div className="admin-activity-item" key={appointment.id}>
            <span className="doctor-patient-avatar" aria-hidden="true">{initialsOf(appointment.patientName)}</span>
            <div className="admin-activity-copy">
              <b>{appointment.patientName}</b>
              <small>with Dr. {appointment.doctorName}{appointment.specialtyName ? ` · ${appointment.specialtyName}` : ''}</small>
              <small>{appointment.reference} · {formatScheduled(appointment.scheduledDate, appointment.scheduledTime)}</small>
            </div>
            <span className={`doctor-status-pill ${appointment.status}`}><i />{appointment.statusLabel}</span>
          </div>)}
        </div>
        : <div className="admin-chart-empty"><AdminIcon name="calendar" size={22} /><p>No appointments have been recorded yet.</p></div>}
    </article>

    <article className="admin-chart-card admin-activity-card">
      <div className="admin-chart-heading">
        <b>Recent registrations</b>
        <small>{registrations.length ? `Latest ${registrations.length}` : 'No records'}</small>
      </div>
      {registrations.length
        ? <div className="admin-activity-list">
          {registrations.map(registration => <div className="admin-activity-item" key={registration.id}>
            <span className="doctor-patient-avatar" aria-hidden="true">{initialsOf(registration.name)}</span>
            <div className="admin-activity-copy">
              <b>{registration.name}</b>
              <small>{registration.email}</small>
              <small>{registration.roleLabel} · joined {formatDateTime(registration.createdAt)}</small>
            </div>
            <span className={`admin-activity-role admin-activity-role--${registration.role}`}>{registration.roleLabel}</span>
          </div>)}
        </div>
        : <div className="admin-chart-empty"><AdminIcon name="person" size={22} /><p>No patient or doctor registrations yet.</p></div>}
    </article>
  </div>
}

export default function AdminDashboard() {
  const [dashboard, setDashboard] = useState(null)
  const [loading, setLoading] = useState(true)
  const [retrying, setRetrying] = useState(false)
  const [error, setError] = useState('')

  useEffect(() => {
    let active = true

    fetchAdminDashboard({ months: DASHBOARD_MONTHS })
      .then(result => {
        if (active) setDashboard(result)
      })
      .catch(requestError => {
        if (active) setError(dashboardErrorMessage(requestError))
      })
      .finally(() => {
        if (active) setLoading(false)
      })

    return () => {
      active = false
    }
  }, [])

  const retryDashboard = useCallback(async () => {
    setRetrying(true)
    setError('')

    try {
      const result = await fetchAdminDashboard({ months: DASHBOARD_MONTHS })
      setDashboard(result)
    } catch (requestError) {
      setError(dashboardErrorMessage(requestError))
    } finally {
      setRetrying(false)
    }
  }, [])

  const summary = dashboard?.summary
  const charts = dashboard?.charts
  const pendingDoctors = summary?.pendingDoctors ?? 0

  const statCards = summary ? [
    { icon: 'person', label: 'Total patients', value: summary.totalPatients, note: 'Registered, excluding deleted', tone: 'green' },
    { icon: 'doctors', label: 'Total doctors', value: summary.totalDoctors, note: 'Doctor profiles', tone: 'blue' },
    { icon: 'check', label: 'Active doctors', value: summary.activeDoctors, note: 'Approved and bookable now', tone: 'purple' },
    { icon: 'clock', label: 'Unavailable doctors', value: summary.unavailableDoctors, note: `${summary.onLeaveDoctors} on leave`, tone: 'peach' },
    { icon: 'bell', label: 'Pending doctors', value: summary.pendingDoctors, note: 'Awaiting approval', tone: 'green' },
    { icon: 'calendar', label: 'Total appointments', value: summary.totalAppointments, note: 'All recorded bookings', tone: 'blue' },
    { icon: 'check', label: 'Completed appointments', value: summary.completedAppointments, note: 'Visits finished', tone: 'purple' },
    { icon: 'close', label: 'Cancelled appointments', value: summary.cancelledAppointments, note: 'Cancelled bookings', tone: 'peach' },
    { icon: 'grid', label: 'Total specialties', value: summary.totalSpecialties, note: 'Catalogue entries', tone: 'green' },
  ] : []

  const appointmentSeries = charts?.appointmentsOverTime.map(item => ({
    label: formatMonth(item.month),
    value: item.value,
  })) ?? []
  const patientSeries = charts?.newPatients.map(item => ({
    label: formatMonth(item.month),
    value: item.value,
  })) ?? []
  const doctorSeries = charts?.newDoctors.map(item => ({
    label: formatMonth(item.month),
    value: item.value,
  })) ?? []
  const statusSeries = charts?.appointmentStatus.filter(item => item.value > 0) ?? []
  const specialtySeries = charts?.popularSpecialties.filter(item => item.value > 0) ?? []
  const availabilitySeries = charts?.doctorAvailability.filter(item => item.value > 0) ?? []

  return <div className="patient-dashboard admin-dashboard" id="admin-dashboard">
    <AdminHeader />
    <div className="patient-dashboard-shell">
      <AdminSidebar activeSection="dashboard" />
      <main className="patient-dashboard-main">
        <div className="patient-dashboard-heading">
          <div>
            <span className="patient-overline">ADMIN CONTROL CENTER</span>
            <h1>Platform overview</h1>
            <p>Live counts, trends, and recent activity from Carepoint's database.</p>
          </div>
          <a className="patient-primary-action" href="/admin/doctors"><AdminIcon name="doctors" size={16} /> Manage doctors</a>
        </div>

        {loading && !dashboard
          ? <DashboardLoading />
          : error && !dashboard
            ? <DashboardError message={error} onRetry={retryDashboard} retrying={retrying} />
            : dashboard && <>
              {error && <div className="admin-dashboard-inline-error" role="status">{error}</div>}

              <div className="admin-dashboard-freshness">
                <span>Live data</span>
                <small>Updated {formatDateTime(dashboard.generatedAt)} · {dashboard.periodMonths} month view</small>
              </div>

              {pendingDoctors > 0 && <section className="admin-attention" aria-label="Doctors awaiting approval">
                <span className="admin-attention-icon"><AdminIcon name="shield" size={20} /></span>
                <div>
                  <b>{pendingDoctors} doctor {pendingDoctors === 1 ? 'profile is' : 'profiles are'} awaiting approval</b>
                  <p>Review submitted profiles and credentials before they become bookable on Carepoint.</p>
                </div>
                <a className="doctor-action-primary" href="/admin/doctors">Review doctors</a>
              </section>}

              <section className="patient-section" aria-label="Platform summary">
                <div className="patient-section-heading">
                  <div><span className="patient-overline">AT A GLANCE</span><h2>Key numbers</h2></div>
                  <span className="doctor-section-count">Live database</span>
                </div>
                <div className="doctor-stat-grid">{statCards.map(card => <StatCard key={card.label} {...card} />)}</div>
              </section>

              <section className="patient-section" aria-label="Analytics">
                <div className="patient-section-heading">
                  <div><span className="patient-overline">TRENDS</span><h2>Analytics</h2></div>
                  <span className="doctor-section-count">{dashboard.periodMonths} month view</span>
                </div>
                <div className="admin-chart-grid">
                  <ChartCard
                    title="Appointments over time"
                    note="Scheduled appointments by month"
                    empty={appointmentSeries.every(item => item.value === 0)}
                    emptyMessage="No appointments are scheduled in this period."
                  >
                    <BarChart series={appointmentSeries} tone="blue" />
                  </ChartCard>
                  <ChartCard
                    title="New patients"
                    note="Registrations by month"
                    empty={patientSeries.every(item => item.value === 0)}
                    emptyMessage="No patient registrations were recorded in this period."
                  >
                    <BarChart series={patientSeries} tone="green" />
                  </ChartCard>
                  <ChartCard
                    title="New doctors"
                    note="Registrations by month"
                    empty={doctorSeries.every(item => item.value === 0)}
                    emptyMessage="No doctor registrations were recorded in this period."
                  >
                    <BarChart series={doctorSeries} tone="peach" />
                  </ChartCard>
                  <ChartCard
                    title="Appointment status"
                    note="All recorded appointments"
                    empty={!summary.totalAppointments}
                    emptyMessage="No appointments have been recorded yet."
                  >
                    <HBarChart series={statusSeries} tone="green" />
                  </ChartCard>
                  <ChartCard
                    title="Popular specialties"
                    note="Appointments by specialty"
                    empty={!specialtySeries.length}
                    emptyMessage="No specialty booking data is available yet."
                  >
                    <HBarChart series={specialtySeries} tone="blue" />
                  </ChartCard>
                  <ChartCard
                    title="Doctor availability"
                    note="Directory status"
                    empty={!summary.totalDoctors}
                    emptyMessage="No doctor profiles have been created yet."
                  >
                    <HBarChart series={availabilitySeries} tone="purple" />
                  </ChartCard>
                </div>
              </section>

              <section className="patient-section" aria-label="Recent activity">
                <div className="patient-section-heading">
                  <div><span className="patient-overline">LATEST</span><h2>Recent activity</h2></div>
                  <span className="doctor-section-count">Latest 6 records</span>
                </div>
                <RecentActivity activity={dashboard.recentActivity} />
              </section>

              <section className="patient-section admin-shortcuts-section" aria-label="Admin shortcuts">
                <div className="patient-section-heading">
                  <div><span className="patient-overline">SHORTCUTS</span><h2>Manage Carepoint</h2></div>
                </div>
                <div className="admin-shortcuts-grid">
                  <QuickAction icon="doctors" title="Manage doctors" description="Review submissions, approve, and control doctor status." href="/admin/doctors" tone="green" />
                  <QuickAction icon="person" title="Manage patients" description="Review accounts and appointment history." href="/admin/patients" tone="blue" />
                  <QuickAction icon="calendar" title="Appointments" description="Oversee every booking." href="/admin/appointments" tone="peach" />
                  <QuickAction icon="grid" title="Specialists" description="Review specialists and directory status." href="/admin/specialists" tone="purple" />
                </div>
              </section>
            </>}
      </main>
    </div>
  </div>
}
