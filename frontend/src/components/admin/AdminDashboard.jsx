import { AdminHeader, AdminIcon, AdminSidebar } from './AdminLayout.jsx'
import { adminCharts, buildAdminStats, buildDoctorActivity } from './adminDemoData.js'
import { formatSubmissionDate, loadSubmissions } from '../../data/doctorSubmissions.js'
import './AdminDashboard.css'

function StatCard({ icon, label, value, note, tone }) {
  return <article className={`doctor-stat-card ${tone}`}><span className="doctor-stat-icon"><AdminIcon name={icon} size={19} /></span><span className="doctor-stat-label">{label}</span><strong>{value}</strong><span className="doctor-stat-note">{note}</span></article>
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

function ChartCard({ title, note, children }) {
  return <article className="admin-chart-card"><div className="admin-chart-heading"><b>{title}</b><small>{note}</small></div>{children}</article>
}

function QuickAction({ icon, title, description, href }) {
  return <a className="doctor-quick-action" href={href}><span><AdminIcon name={icon} size={18} /></span><b>{title}</b><small>{description}</small></a>
}

// Visible dashboard alert for doctor qualification submissions, read live from
// the shared session-storage store (src/data/doctorSubmissions.js). It appears
// only when a doctor has actually submitted something this browser session and
// updates whenever the admin makes a decision. There is no backend, so this is
// not real-time and does not push while the admin is on another page — it is
// refreshed the next time the dashboard renders.
function SubmissionAlert({ submissions }) {
  const awaitingReview = submissions.filter(submission => submission.status === 'SUBMITTED' || submission.status === 'UNDER_REVIEW')
  const awaitingDoctor = submissions.filter(submission => submission.status === 'CHANGES_REQUESTED')
  if (!awaitingReview.length && !awaitingDoctor.length) return null
  const open = [...awaitingReview, ...awaitingDoctor]
  const newest = open.sort((a, b) => String(b.submittedAt || '').localeCompare(String(a.submittedAt || '')))[0]
  return <section className="admin-submission-alert" aria-label="Doctor qualification submissions awaiting review">
    <span className="admin-submission-alert-icon"><AdminIcon name="shield" size={20} /></span>
    <div className="admin-submission-alert-copy">
      <b>{awaitingReview.length ? `${awaitingReview.length} qualification ${awaitingReview.length === 1 ? 'submission' : 'submissions'} awaiting your review` : 'Waiting on doctors to resubmit'}</b>
      <p>Qualification submissions arrive here from the doctor area. Open each one to inspect credentials and documents, then approve, reject, or request changes.</p>
      {newest && <small>Latest: {newest.doctorName}{formatSubmissionDate(newest.submittedAt || newest.updatedAt) !== 'Not available' && ` · submitted ${formatSubmissionDate(newest.submittedAt || newest.updatedAt)}`}{awaitingDoctor.length ? ` · ${awaitingDoctor.length} waiting on doctor changes` : ''}</small>}
    </div>
    <a className="doctor-action-primary admin-submission-alert-action" href="/admin/doctors">Review submissions</a>
  </section>
}

export default function AdminDashboard({ doctors = [] }) {
  const stats = buildAdminStats(doctors)
  const doctorActivity = buildDoctorActivity(doctors)
  const submissions = loadSubmissions().filter(submission => submission.status && submission.status !== 'DRAFT')

  const statCards = [
    { icon: 'person', label: 'Total patients', value: stats.totalPatients, note: 'Registered accounts', tone: 'green' },
    { icon: 'doctors', label: 'Total doctors', value: stats.totalDoctors, note: 'In the directory', tone: 'blue' },
    { icon: 'check', label: 'Active doctors', value: stats.activeDoctors, note: 'Available now', tone: 'purple' },
    { icon: 'clock', label: 'Unavailable doctors', value: stats.unavailableDoctors, note: `${stats.onLeaveDoctors} on leave`, tone: 'peach' },
    { icon: 'bell', label: 'Pending doctors', value: stats.pendingDoctors, note: 'Awaiting review', tone: 'green' },
    { icon: 'calendar', label: 'Total appointments', value: stats.totalAppointments, note: 'Across the platform', tone: 'blue' },
    { icon: 'check', label: 'Completed appointments', value: stats.completedAppointments, note: 'Visits finished', tone: 'purple' },
    { icon: 'close', label: 'Cancelled appointments', value: stats.cancelledAppointments, note: 'Cancelled bookings', tone: 'peach' },
    { icon: 'grid', label: 'Total specialties', value: stats.totalSpecialties, note: 'Treatment categories', tone: 'green' },
  ]

  return <div className="patient-dashboard admin-dashboard" id="admin-dashboard">
    <AdminHeader />
    <div className="patient-dashboard-shell">
      <AdminSidebar activeSection="dashboard" />
      <main className="patient-dashboard-main">
        <div className="patient-dashboard-heading">
          <div><span className="patient-overline">ADMIN CONTROL CENTER</span><h1>Platform overview</h1><p>Monitor doctors, patients, appointments, and specialties across Carepoint.</p></div>
          <a className="patient-primary-action" href="/admin/doctors"><AdminIcon name="doctors" size={16} /> Manage doctors</a>
        </div>
        <div className="doctor-demo-note"><span>DEMO</span> Sample platform numbers and charts are shown for preview. No backend is connected, so nothing here is persisted or real.</div>

        <SubmissionAlert submissions={submissions} />

        <section className="patient-section" aria-label="Platform summary">
          <div className="patient-section-heading"><div><span className="patient-overline">AT A GLANCE</span><h2>Key numbers</h2></div></div>
          <div className="doctor-stat-grid">{statCards.map(card => <StatCard key={card.label} {...card} />)}</div>
        </section>

        <section className="patient-section" aria-label="Analytics">
          <div className="patient-section-heading"><div><span className="patient-overline">TRENDS</span><h2>Analytics</h2></div><span className="doctor-section-count">6 month view</span></div>
          <div className="admin-chart-grid">
            <ChartCard title="Appointments over time" note="Last 6 months"><BarChart series={adminCharts.appointmentsOverTime} tone="blue" /></ChartCard>
            <ChartCard title="New patients" note="Last 6 months"><BarChart series={adminCharts.newPatients} tone="green" /></ChartCard>
            <ChartCard title="New doctors" note="Last 6 months"><BarChart series={adminCharts.newDoctors} tone="peach" /></ChartCard>
            <ChartCard title="Appointment status" note="All time"><HBarChart series={adminCharts.appointmentStatus} tone="green" /></ChartCard>
            <ChartCard title="Popular specialties" note="By bookings"><HBarChart series={adminCharts.popularSpecialties} tone="blue" /></ChartCard>
            <ChartCard title="Active vs inactive doctors" note="Directory status"><HBarChart series={doctorActivity} tone="purple" /></ChartCard>
          </div>
        </section>

        <section className="patient-section" aria-label="Admin shortcuts">
          <div className="patient-section-heading"><div><span className="patient-overline">SHORTCUTS</span><h2>Manage Carepoint</h2></div></div>
          <div className="doctor-quick-grid">
            <QuickAction icon="doctors" title="Manage doctors" description="Review submissions, approve, and control doctor status" href="/admin/doctors" />
            <QuickAction icon="person" title="Manage patients" description="Review accounts and appointments" href="/admin/patients" />
            <QuickAction icon="calendar" title="Appointments" description="Oversee every booking" href="/admin/appointments" />
            <QuickAction icon="grid" title="Specialties" description="Manage treatment categories" href="/admin/specialties" />
          </div>
        </section>
      </main>
    </div>
  </div>
}
