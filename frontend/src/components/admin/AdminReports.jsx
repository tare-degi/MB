import { useMemo, useState } from 'react'
import SelectDropdown from '../common/SelectDropdown.jsx'
import { AdminHeader, AdminIcon, AdminSidebar } from './AdminLayout.jsx'
import { adminAppointments, adminPatients } from './adminDemoData.js'
import { loadDirectoryDoctors, specialtiesOf } from '../../data/doctorDirectory.js'
import { loadAppointments, formatAppointmentDateKey } from '../../data/appointments.js'
import './AdminDashboard.css'

// Admin reports (read-only). Reports are calculated from actual available records:
// - Platform demo appointments (adminAppointments)
// - Session-storage bookings (loadAppointments)
// - Patient demo list (adminPatients)
// - Doctor directory (loadDirectoryDoctors)
// No backend or database exists; charts and totals reflect only these demo sources.

const STATUS_ORDER = ['PENDING', 'CONFIRMED', 'COMPLETED', 'RESCHEDULED', 'CANCELLED', 'REJECTED', 'NO_SHOW']

const STATUS_LABELS = {
  PENDING: 'Pending',
  CONFIRMED: 'Confirmed',
  COMPLETED: 'Completed',
  RESCHEDULED: 'Rescheduled',
  CANCELLED: 'Cancelled',
  REJECTED: 'Rejected',
  NO_SHOW: 'No-show',
}

function toMonthKey(value) {
  const match = String(value || '').match(/^(\d{4})-(\d{2})/)
  if (match) return match[0]
  const parsed = new Date(String(value))
  if (Number.isNaN(parsed.getTime())) return ''
  return `${parsed.getFullYear()}-${String(parsed.getMonth() + 1).padStart(2, '0')}`
}

function formatMonth(value) {
  const match = String(value).match(/^(\d{4})-(\d{2})$/)
  if (!match) return String(value)
  return new Intl.DateTimeFormat('en', { month: 'short', year: 'numeric' }).format(new Date(Number(match[1]), Number(match[2]) - 1, 1))
}

function normalizeAppointment(record) {
  const isSession = Boolean(record.doctorId)
  return {
    id: record.id,
    reference: isSession ? (record.reference || record.id) : String(record.id),
    patient: record.patient || '',
    doctor: isSession ? (record.doctorName || '') : (record.doctor || ''),
    specialty: record.specialty || '',
    visitType: record.visitType || record.type || '',
    dateKey: toMonthKey(record.date),
    dateLabel: formatAppointmentDateKey(record.date),
    status: record.status || '',
  }
}

function StatCard({ icon, label, value, note, tone }) {
  return <article className={`doctor-stat-card ${tone}`}><span className="doctor-stat-icon"><AdminIcon name={icon} size={19} /></span><span className="doctor-stat-label">{label}</span><strong>{value}</strong><span className="doctor-stat-note">{note}</span></article>
}

function BarChart({ series, tone = 'green', showValues = true }) {
  const max = Math.max(...series.map(item => item.value), 1)
  return <div className={`admin-bar-chart admin-bar-chart--${tone}`} role="img" aria-label={series.map(item => `${item.label}: ${item.value}`).join(', ')}>
    {series.map(item => <div className="admin-bar" key={item.label}>
      {showValues && <span className="admin-bar-value">{item.value}</span>}
      <span className="admin-bar-track"><span className="admin-bar-fill" style={{ height: `${Math.max(Math.round((item.value / max) * 100), 4)}%` }} /></span>
      <span className="admin-bar-label">{item.label}</span>
    </div>)}
  </div>
}

function HBarChart({ series, tone = 'green', maxItems = 10, showValues = true }) {
  const sorted = [...series].sort((a, b) => b.value - a.value).slice(0, maxItems)
  const max = Math.max(...sorted.map(item => item.value), 1)
  return <div className="admin-hbar-chart" role="img" aria-label={sorted.map(item => `${item.label}: ${item.value}`).join(', ')}>
    {sorted.map(item => <div className="admin-hbar-row" key={item.label}>
      <span className="admin-hbar-label">{item.label}</span>
      <span className="admin-hbar-track"><span className={`admin-hbar-fill ${tone}`} style={{ width: `${Math.max(Math.round((item.value / max) * 100), 3)}%` }} /></span>
      {showValues && <span className="admin-hbar-value">{item.value}</span>}
    </div>)}
  </div>
}

function ChartCard({ title, note, children, legend }) {
  return <article className="admin-chart-card">
    <div className="admin-chart-heading">
      <b>{title}</b>
      <small>{note}</small>
    </div>
    {legend && <div className="admin-chart-legend">{legend}</div>}
    {children}
  </article>
}

function DataTable({ title, note, columns, rows, emptyMessage, keyField }) {
  if (!rows.length) {
    return <article className="admin-chart-card">
      <div className="admin-chart-heading"><b>{title}</b><small>{note}</small></div>
      <p className="admin-empty-table">{emptyMessage}</p>
    </article>
  }
  return <article className="admin-chart-card">
    <div className="admin-chart-heading"><b>{title}</b><small>{note}</small></div>
    <div className="admin-table-wrapper">
      <table className="admin-table">
        <thead><tr>{columns.map((c, i) => <th key={i}>{c}</th>)}</tr></thead>
        <tbody>
          {rows.map((row, i) => <tr key={keyField ? row[keyField] : i}>{row.map((cell, j) => <td key={j}>{cell}</td>)}</tr>)}
        </tbody>
      </table>
    </div>
  </article>
}

function Section({ label, title, children }) {
  return <section className="patient-section" aria-label={label}>
    <div className="patient-section-heading"><div><span className="patient-overline">{label}</span><h2>{title}</h2></div></div>
    {children}
  </section>
}

export default function AdminReports() {
  const [rangeFilter, setRangeFilter] = useState('ALL')
  const [specialtyFilter, setSpecialtyFilter] = useState('ALL')
  const [doctorFilter, setDoctorFilter] = useState('ALL')

  // Load all data sources
  const doctors = loadDirectoryDoctors()
  const sessionAppointments = useMemo(() => loadAppointments(), [])
  const allAppointments = useMemo(() => [
    ...adminAppointments.map(normalizeAppointment),
    ...sessionAppointments.map(normalizeAppointment)
  ].filter(a => a.id && a.dateKey), [sessionAppointments])

  // Build date range options from available data
  const rangeOptions = useMemo(() => {
    const months = [...new Set(allAppointments.map(a => a.dateKey).filter(Boolean))].sort()
    return [
      { value: 'ALL', label: 'All time' },
      ...months.map(value => ({ value, label: formatMonth(value) }))
    ]
  }, [allAppointments])

  // Specialties from appointments + directory
  const specialtyOptions = useMemo(() => {
    const specs = [...new Set([...allAppointments.map(a => a.specialty).filter(Boolean), ...specialtiesOf(doctors)])].sort()
    return [{ value: 'ALL', label: 'All specialties' }, ...specs.map(value => ({ value, label: value }))]
  }, [allAppointments, doctors])

  // Doctors from appointments + directory
  const doctorOptions = useMemo(() => {
    const docs = [...new Set([...allAppointments.map(a => a.doctor).filter(Boolean), ...doctors.map(d => d.name)])].sort()
    return [{ value: 'ALL', label: 'All doctors' }, ...docs.map(value => ({ value, label: value }))]
  }, [allAppointments, doctors])

  // Filtered appointments
  const filteredAppointments = useMemo(() => allAppointments.filter(a => {
    const matchesRange = rangeFilter === 'ALL' || a.dateKey === rangeFilter
    const matchesSpecialty = specialtyFilter === 'ALL' || a.specialty === specialtyFilter
    const matchesDoctor = doctorFilter === 'ALL' || a.doctor === doctorFilter
    return matchesRange && matchesSpecialty && matchesDoctor
  }), [allAppointments, rangeFilter, specialtyFilter, doctorFilter])

  // Summary stats (calculated from actual records)
  const stats = useMemo(() => {
    const total = filteredAppointments.length
    const byStatus = STATUS_ORDER.reduce((acc, s) => {
      acc[s] = filteredAppointments.filter(a => a.status === s).length
      return acc
    }, {})
    const byMonth = filteredAppointments.reduce((acc, a) => {
      if (a.dateKey) acc[a.dateKey] = (acc[a.dateKey] || 0) + 1
      return acc
    }, {})
    const byDoctor = filteredAppointments.reduce((acc, a) => {
      if (a.doctor) acc[a.doctor] = (acc[a.doctor] || 0) + 1
      return acc
    }, {})
    const bySpecialty = filteredAppointments.reduce((acc, a) => {
      if (a.specialty) acc[a.specialty] = (acc[a.specialty] || 0) + 1
      return acc
    }, {})
    return { total, byStatus, byMonth, byDoctor, bySpecialty }
  }, [filteredAppointments])

  // Patient/doctor totals from actual records
  const patientCount = adminPatients.length
  const doctorCount = doctors.length

  // Summary cards
  const summaryCards = [
    { icon: 'calendar', label: 'Total appointments', value: stats.total, note: 'In current filter', tone: 'blue' },
    { icon: 'person', label: 'Total patients', value: patientCount, note: 'Registered accounts', tone: 'green' },
    { icon: 'doctors', label: 'Total doctors', value: doctorCount, note: 'In directory', tone: 'purple' },
    { icon: 'check', label: 'Completed', value: stats.byStatus.COMPLETED || 0, note: 'Visits finished', tone: 'purple' },
    { icon: 'close', label: 'Cancelled', value: stats.byStatus.CANCELLED || 0, note: 'Cancelled bookings', tone: 'peach' },
    { icon: 'clock', label: 'Pending', value: stats.byStatus.PENDING || 0, note: 'Awaiting confirmation', tone: 'peach' },
  ]

  // Chart series
  const statusSeries = Object.entries(stats.byStatus)
    .filter(([,v]) => v > 0)
    .map(([label, value]) => ({ label: STATUS_LABELS[label] || label, value }))

  const monthSeries = Object.entries(stats.byMonth)
    .sort(([a],[b]) => a.localeCompare(b))
    .map(([label, value]) => ({ label: formatMonth(label), value }))

  const specialtySeries = Object.entries(stats.bySpecialty)
    .sort(([,a],[,b]) => b - a)
    .slice(0, 10)
    .map(([label, value]) => ({ label, value }))

  const doctorSeries = Object.entries(stats.byDoctor)
    .sort(([,a],[,b]) => b - a)
    .slice(0, 10)
    .map(([label, value]) => ({ label, value }))

  // Table data
  const statusRows = statusSeries.map(({ label, value }) => [label, value])
  const specialtyRows = specialtySeries.map(({ label, value }) => [label, value])
  const doctorRows = doctorSeries.map(({ label, value }) => [label, value])
  const monthRows = monthSeries.map(({ label, value }) => [label, value])

  const filtersActive = rangeFilter !== 'ALL' || specialtyFilter !== 'ALL' || doctorFilter !== 'ALL'

  const clearFilters = () => {
    setRangeFilter('ALL')
    setSpecialtyFilter('ALL')
    setDoctorFilter('ALL')
  }

  return <div className="patient-dashboard admin-dashboard">
    <AdminHeader />
    <div className="patient-dashboard-shell">
      <AdminSidebar activeSection="reports" />
      <main className="patient-dashboard-main">
        <div className="patient-dashboard-heading">
          <div><span className="patient-overline">ADMIN · ANALYTICS</span><h1>Reports</h1><p>Platform-wide reporting based on available demo data. All totals calculated from actual records.</p></div>
        </div>
        <div className="doctor-demo-note"><span>DEMO</span> Reports use the platform demo appointments ({adminAppointments.length} records), session bookings ({sessionAppointments.length} in this browser tab), patient demo list ({adminPatients.length}), and the shared doctor directory ({doctors.length}). No backend or database is connected.</div>

        {/* Filter toolbar */}
        <section className="doctor-appointments-panel" aria-label="Report filters">
          <div className="doctor-appointments-toolbar">
            <div><h2>Report filters</h2><span>{filteredAppointments.length} {filteredAppointments.length === 1 ? 'appointment' : 'appointments'} in range</span></div>
            <div className="doctor-appointments-filter"><SelectDropdown label="Date range" value={rangeFilter} options={rangeOptions} onChange={setRangeFilter} /></div>
            <div className="doctor-appointments-filter"><SelectDropdown label="Specialty" value={specialtyFilter} options={specialtyOptions} onChange={setSpecialtyFilter} /></div>
            <div className="doctor-appointments-filter"><SelectDropdown label="Doctor" value={doctorFilter} options={doctorOptions} onChange={setDoctorFilter} /></div>
          </div>
          {filtersActive && <button type="button" className="doctor-action-secondary admin-empty-action" onClick={clearFilters}>Clear filters</button>}
        </section>

        {/* Summary cards */}
        <Section label="AT A GLANCE" title="Key metrics">
          <div className="doctor-stat-grid">{summaryCards.map(card => <StatCard key={card.label} {...card} />)}</div>
        </Section>

        {/* Charts - Visual Overview */}
        <Section label="TRENDS" title="Appointment analytics">
          <div className="admin-chart-grid">
            <ChartCard
              title="Appointments by status"
              note="Distribution of appointment statuses in current filter"
              legend={<div className="admin-chart-legend-items">{statusSeries.map(({ label, value }) => <span key={label} className="admin-legend-item"><span className="admin-legend-dot" style={{ background: '#bcd98a' }}></span><span>{label} <strong>{value}</strong></span></span>)}</div>}
            >
              <HBarChart series={statusSeries} tone="green" />
            </ChartCard>
            <ChartCard
              title="Appointments over time"
              note="Monthly appointment volume (months with data)"
              legend={<div className="admin-chart-legend-items"><span className="admin-legend-item"><span className="admin-legend-dot" style={{ background: '#cfe0ee' }}></span><span>Each bar = one month</span></span></div>}
            >
              <BarChart series={monthSeries} tone="blue" />
            </ChartCard>
            <ChartCard
              title="Top specialties"
              note="Specialties by appointment count (top 10)"
              legend={<div className="admin-chart-legend-items"><span className="admin-legend-item"><span className="admin-legend-dot" style={{ background: '#cfe0ee' }}></span><span>Bar length = appointment count</span></span></div>}
            >
              <HBarChart series={specialtySeries} tone="blue" />
            </ChartCard>
            <ChartCard
              title="Top doctors"
              note="Doctors by appointment count (top 10)"
              legend={<div className="admin-chart-legend-items"><span className="admin-legend-item"><span className="admin-legend-dot" style={{ background: '#ddd2f0' }}></span><span>Bar length = appointment count</span></span></div>}
            >
              <HBarChart series={doctorSeries} tone="purple" />
            </ChartCard>
          </div>
        </Section>

        {/* Detailed breakdown tables */}
        <Section label="DETAILS" title="Breakdown tables">
          <div className="admin-chart-grid">
            <DataTable
              title="By status"
              note="Number of appointments per status"
              columns={['Status', 'Appointments']}
              rows={statusRows}
              emptyMessage="No status data in current filter"
            />
            <DataTable
              title="By specialty"
              note="Appointments per specialty"
              columns={['Specialty', 'Appointments']}
              rows={specialtyRows}
              emptyMessage="No specialty data in current filter"
            />
          </div>
          <div className="admin-chart-grid">
            <DataTable
              title="By doctor"
              note="Appointments per doctor (top 20)"
              columns={['Doctor', 'Appointments']}
              rows={doctorRows}
              emptyMessage="No doctor data in current filter"
            />
            <DataTable
              title="By month"
              note="Monthly appointment volume"
              columns={['Month', 'Appointments']}
              rows={monthRows}
              emptyMessage="No monthly data in current filter"
            />
          </div>
        </Section>

        <div className="page-return-area"><a className="page-return-button" href="/admin/dashboard">Back to Admin Dashboard</a></div>
      </main>
    </div>
  </div>
}