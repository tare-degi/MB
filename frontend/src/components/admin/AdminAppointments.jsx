import { useMemo, useState } from 'react'
import SelectDropdown from '../common/SelectDropdown.jsx'
import { AdminHeader, AdminIcon, AdminSidebar } from './AdminLayout.jsx'
import { adminAppointments } from './adminDemoData.js'
import { formatAppointmentDateKey, loadAppointments } from '../../data/appointments.js'
import './AdminDashboard.css'

// Admin appointment monitoring (read-only). Records come from the SAME shared
// appointment store the patient and doctor workflows use
// (src/data/appointments.js), plus the platform demo list the admin dashboard
// already counts (adminAppointments in adminDemoData.js) — so this page shows
// every appointment record available to the current application without
// inventing any. Session bookings only appear when they were actually saved by
// the patient flow in this browser tab.
//
// This is strictly read-only monitoring: administrators can view, search,
// filter, and inspect records and see summary statistics, but there are no
// handlers here that create, edit, reschedule, cancel, accept/reject, complete,
// or change a booking. Those actions exist only in the patient and doctor
// workflows, and nothing on this page writes to the shared store.

const STATUS_ORDER = ['PENDING', 'CONFIRMED', 'COMPLETED', 'RESCHEDULED', 'CANCELLED', 'REJECTED', 'NO_SHOW']

const statusMeta = {
  PENDING: { label: 'Pending', className: 'pending' },
  CONFIRMED: { label: 'Confirmed', className: 'approved' },
  COMPLETED: { label: 'Completed', className: 'active' },
  RESCHEDULED: { label: 'Rescheduled', className: 'under-review' },
  CANCELLED: { label: 'Cancelled', className: 'changes-requested' },
  REJECTED: { label: 'Rejected', className: 'inactive' },
  NO_SHOW: { label: 'No-show', className: 'inactive' },
}

function initialsOf(name = '') {
  const parts = String(name).trim().split(/\s+/).filter(Boolean)
  return parts.slice(0, 2).map(part => part[0]).join('').toUpperCase() || '—'
}

function toDateKey(value) {
  const match = String(value || '').match(/^(\d{4})-(\d{2})-(\d{2})$/)
  if (match) return String(value)
  const parsed = new Date(String(value))
  if (Number.isNaN(parsed.getTime())) return ''
  return `${parsed.getFullYear()}-${String(parsed.getMonth() + 1).padStart(2, '0')}-${String(parsed.getDate()).padStart(2, '0')}`
}

function formatDate(value) {
  const key = toDateKey(value)
  if (!key) return String(value || '—')
  return formatAppointmentDateKey(key)
}

function monthLabel(value) {
  const match = String(value).match(/^(\d{4})-(\d{2})$/)
  if (!match) return String(value)
  return new Intl.DateTimeFormat('en', { month: 'long', year: 'numeric' }).format(new Date(Number(match[1]), Number(match[2]) - 1, 1))
}

// Bring the two existing sources into one common shape. Demo records carry the
// platform's display fields; shared-store bookings carry doctorId/doctorName,
// reference, visit type, and reason. Only fields that exist are surfaced.
function normalizeRecord(record) {
  const isSession = Boolean(record.doctorId)
  return {
    id: record.id,
    reference: isSession ? (record.reference || record.id) : String(record.id),
    patient: record.patient || '',
    doctor: isSession ? (record.doctorName || '') : (record.doctor || ''),
    specialty: record.specialty || '',
    visitType: record.visitType || record.type || '',
    reason: record.reason || '',
    booked: record.booked || '',
    dateKey: toDateKey(record.date),
    dateLabel: formatDate(record.date),
    time: record.time || '',
    status: record.status || '',
  }
}

function StatCard({ icon, label, value, note, tone }) {
  return <article className={`doctor-stat-card ${tone}`}><span className="doctor-stat-icon"><AdminIcon name={icon} size={19} /></span><span className="doctor-stat-label">{label}</span><strong>{value}</strong><span className="doctor-stat-note">{note}</span></article>
}

function AppointmentRow({ record, onViewDetails }) {
  const meta = statusMeta[record.status] ?? { label: record.status || 'Unknown', className: 'inactive' }
  return <article className="doctor-appointment-card">
    <div className="doctor-appointment-main">
      <span className="doctor-patient-avatar" aria-hidden="true">{initialsOf(record.patient)}</span>
      <div className="doctor-appointment-patient">
        <h3>{record.patient}</h3>
        <p>{record.doctor || '—'}{record.specialty ? ` · ${record.specialty}` : ''}</p>
      </div>
      <span className={`doctor-status-pill ${meta.className}`}><i />{meta.label}</span>
    </div>
    <div className="doctor-appointment-meta">
      <span><AdminIcon name="file" size={15} />{record.reference}</span>
      <span><AdminIcon name="calendar" size={15} />{record.dateLabel}{record.time ? ` · ${record.time}` : ''}</span>
      {record.visitType && <span><AdminIcon name="clock" size={15} />{record.visitType}</span>}
    </div>
    <div className="doctor-appointment-actions">
      <button type="button" className="doctor-action-secondary" onClick={onViewDetails}>View details</button>
    </div>
  </article>
}

function DetailRow({ label, value, wide }) {
  if (!value) return null
  return <div className={wide ? 'doctor-detail-wide' : undefined}><dt>{label}</dt><dd>{value}</dd></div>
}

function AppointmentDetails({ record, onClose }) {
  const meta = statusMeta[record.status] ?? { label: record.status || 'Unknown', className: 'inactive' }
  return <div className="doctor-appointments-backdrop" onMouseDown={event => { if (event.target === event.currentTarget) onClose() }}>
    <section className="doctor-appointments-dialog" role="dialog" aria-modal="true" aria-labelledby="appointment-details-title" aria-describedby="appointment-details-note">
      <button type="button" className="doctor-dialog-close" onClick={onClose} aria-label="Close appointment details"><AdminIcon name="close" size={18} /></button>
      <span className="patient-overline">APPOINTMENT DETAILS</span>
      <h2 id="appointment-details-title">{record.reference}</h2>
      <span className={`doctor-status-pill ${meta.className}`}><i />{meta.label}</span>
      <p id="appointment-details-note" className="doctor-dialog-intro">Read-only record across Carepoint. Booking actions stay in the patient and doctor workflows.</p>
      <dl className="doctor-detail-list">
        <DetailRow label="Reference" value={record.reference} />
        <DetailRow label="Patient" value={record.patient} />
        <DetailRow label="Doctor" value={record.doctor} />
        <DetailRow label="Specialty" value={record.specialty} />
        <DetailRow label="Date" value={record.dateLabel} />
        <DetailRow label="Time" value={record.time} />
        <DetailRow label="Visit type" value={record.visitType} />
        <DetailRow label="Status" value={meta.label} />
        <DetailRow label="Reason" value={record.reason} wide />
        <DetailRow label="Booked" value={record.booked ? formatDate(record.booked) : ''} />
      </dl>
      <p className="doctor-dialog-demo-note">Demo only. Appointment records are sample data or browser-session bookings — no database or backend is connected, and this page cannot create or modify any booking.</p>
      <div className="doctor-dialog-actions"><button type="button" className="doctor-action-secondary" onClick={onClose}>Close</button></div>
    </section>
  </div>
}

export default function AdminAppointments() {
  const [query, setQuery] = useState('')
  const [statusFilter, setStatusFilter] = useState('ALL')
  const [monthFilter, setMonthFilter] = useState('ALL')
  const [doctorFilter, setDoctorFilter] = useState('ALL')
  const [patientFilter, setPatientFilter] = useState('ALL')
  const [selectedId, setSelectedId] = useState(null)

  const records = useMemo(() => {
    const demo = adminAppointments.map(normalizeRecord)
    const session = loadAppointments().map(normalizeRecord)
    return [...demo, ...session]
      .filter(record => record.id)
      .sort((a, b) => (a.dateKey + a.time).localeCompare(b.dateKey + b.time))
  }, [])

  const statusOptions = useMemo(() => [
    { value: 'ALL', label: 'All statuses' },
    ...STATUS_ORDER.filter(status => records.some(record => record.status === status)).map(status => ({ value: status, label: statusMeta[status].label })),
  ], [records])

  const monthOptions = useMemo(() => {
    const months = [...new Set(records.map(record => record.dateKey.slice(0, 7)).filter(Boolean))].sort((a, b) => b.localeCompare(a))
    return [
      { value: 'ALL', label: 'All dates' },
      ...months.map(value => ({ value, label: monthLabel(value) })),
    ]
  }, [records])

  const doctorOptions = useMemo(() => [
    { value: 'ALL', label: 'All doctors' },
    ...[...new Set(records.map(record => record.doctor).filter(Boolean))].sort().map(value => ({ value, label: value })),
  ], [records])

  const patientOptions = useMemo(() => [
    { value: 'ALL', label: 'All patients' },
    ...[...new Set(records.map(record => record.patient).filter(Boolean))].sort().map(value => ({ value, label: value })),
  ], [records])

  const filteredRecords = useMemo(() => {
    const term = query.trim().toLowerCase()
    return records.filter(record => {
      const matchesTerm = !term || record.reference.toLowerCase().includes(term) || record.patient.toLowerCase().includes(term) || record.doctor.toLowerCase().includes(term)
      const matchesStatus = statusFilter === 'ALL' || record.status === statusFilter
      const matchesMonth = monthFilter === 'ALL' || record.dateKey.startsWith(monthFilter)
      const matchesDoctor = doctorFilter === 'ALL' || record.doctor === doctorFilter
      const matchesPatient = patientFilter === 'ALL' || record.patient === patientFilter
      return matchesTerm && matchesStatus && matchesMonth && matchesDoctor && matchesPatient
    })
  }, [records, query, statusFilter, monthFilter, doctorFilter, patientFilter])

  // Every summary number is derived from the actual records — nothing is
  // hardcoded. "Accepted" follows the existing status convention: a booking the
  // doctor has confirmed (CONFIRMED). "Cancelled" is included because the data
  // supports it (CANCELLED records exist).
  const summary = useMemo(() => ({
    total: records.length,
    pending: records.filter(record => record.status === 'PENDING').length,
    accepted: records.filter(record => record.status === 'CONFIRMED' || record.status === 'ACCEPTED').length,
    completed: records.filter(record => record.status === 'COMPLETED').length,
    cancelled: records.filter(record => record.status === 'CANCELLED').length,
  }), [records])

  const selectedRecord = records.find(record => record.id === selectedId) ?? null
  const filtersActive = Boolean(query.trim()) || statusFilter !== 'ALL' || monthFilter !== 'ALL' || doctorFilter !== 'ALL' || patientFilter !== 'ALL'

  const summaryCards = [
    { icon: 'calendar', label: 'Total appointments', value: summary.total, note: 'Across the platform', tone: 'blue' },
    { icon: 'clock', label: 'Pending', value: summary.pending, note: 'Awaiting confirmation', tone: 'peach' },
    { icon: 'check', label: 'Accepted', value: summary.accepted, note: 'Confirmed bookings', tone: 'green' },
    { icon: 'check', label: 'Completed', value: summary.completed, note: 'Visits finished', tone: 'purple' },
    { icon: 'close', label: 'Cancelled', value: summary.cancelled, note: 'Cancelled bookings', tone: 'green' },
  ]

  return <div className="patient-dashboard admin-dashboard">
    <AdminHeader />
    <div className="patient-dashboard-shell">
      <AdminSidebar activeSection="appointments" />
      <main className="patient-dashboard-main">
        <div className="patient-dashboard-heading">
          <div><span className="patient-overline">ADMIN · MANAGE</span><h1>Appointments</h1><p>Monitor every appointment across Carepoint. This page is read-only — no booking can be created or changed here.</p></div>
        </div>
        <div className="doctor-demo-note"><span>DEMO</span> Appointment records are sample platform data plus any appointments booked in this browser session (shared store). No backend or database is connected, and this view only monitors — it cannot create, edit, reschedule, cancel, or complete bookings.</div>

        <section className="patient-section" aria-label="Appointment monitoring summary">
          <div className="patient-section-heading"><div><span className="patient-overline">AT A GLANCE</span><h2>Appointment summary</h2></div><span className="doctor-section-count">Calculated from records</span></div>
          <div className="doctor-stat-grid">{summaryCards.map(card => <StatCard key={card.label} {...card} />)}</div>
        </section>

        <section className="doctor-appointments-panel" aria-label="Appointment records">
          <div className="doctor-appointments-toolbar">
            <div><h2>Appointment records</h2><span>{filteredRecords.length} {filteredRecords.length === 1 ? 'appointment' : 'appointments'}</span></div>
            <label className="doctor-appointments-search"><span className="visually-hidden">Search appointments</span><AdminIcon name="search" size={17} /><input type="search" value={query} onChange={event => setQuery(event.target.value)} placeholder="Search reference, patient or doctor" /></label>
            <div className="doctor-appointments-filter"><SelectDropdown label="Status" value={statusFilter} options={statusOptions} onChange={setStatusFilter} /></div>
            <div className="doctor-appointments-filter"><SelectDropdown label="Date" value={monthFilter} options={monthOptions} onChange={setMonthFilter} /></div>
            <div className="doctor-appointments-filter"><SelectDropdown label="Doctor" value={doctorFilter} options={doctorOptions} onChange={setDoctorFilter} /></div>
            <div className="doctor-appointments-filter"><SelectDropdown label="Patient" value={patientFilter} options={patientOptions} onChange={setPatientFilter} /></div>
          </div>
          {filteredRecords.length
            ? <div className="doctor-appointment-list">{filteredRecords.map(record => <AppointmentRow key={record.id} record={record} onViewDetails={() => setSelectedId(record.id)} />)}</div>
            : <div className="doctor-empty-state"><AdminIcon name="calendar" size={22} /><b>No appointments match your search</b><p>Try a different reference, patient, doctor, status, or date.</p>{filtersActive && <button type="button" className="doctor-action-secondary admin-empty-action" onClick={() => { setQuery(''); setStatusFilter('ALL'); setMonthFilter('ALL'); setDoctorFilter('ALL'); setPatientFilter('ALL') }}>Clear filters</button>}</div>}
        </section>

        <div className="page-return-area"><a className="page-return-button" href="/admin/dashboard">Back to Admin Dashboard</a></div>
      </main>
    </div>
    {selectedRecord && <AppointmentDetails record={selectedRecord} onClose={() => setSelectedId(null)} />}
  </div>
}