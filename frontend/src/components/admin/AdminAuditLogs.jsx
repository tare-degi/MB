import { useMemo, useState } from 'react'
import SelectDropdown from '../common/SelectDropdown.jsx'
import { AdminHeader, AdminIcon, AdminSidebar } from './AdminLayout.jsx'
import { loadSubmissions } from '../../data/doctorSubmissions.js'
import { loadAccountStatusOverrides } from '../../data/doctorAccountStatus.js'
import { loadAddedDoctors, loadDirectoryDoctors } from '../../data/doctorDirectory.js'
import { loadAppointments } from '../../data/appointments.js'
import './AdminDashboard.css'

// Admin audit logs (read-only). This page derives activity records from
// existing Carepoint demo data sources:
//
// 1. Doctor qualification submissions (review history) — admin approvals,
//    rejections, change requests, and review starts.
// 2. Admin account-status overrides — deactivations and reactivations.
// 3. Admin-added doctors — when an administrator adds a doctor to the directory.
// 4. Session bookings — appointments created via the patient flow.
//
// This is a frontend-only demo: there is no backend audit trail, no persistent
// database, and no cryptographic integrity. Records only exist within the
// current browser session. Do not treat this as a real audit log.
// Do not expose passwords, tokens, or unnecessary sensitive patient information.

const ACTION_TYPES = [
  { value: 'ALL', label: 'All actions' },
  { value: 'APPROVE', label: 'Approve doctor' },
  { value: 'REJECT', label: 'Reject doctor' },
  { value: 'REQUEST_CHANGES', label: 'Request changes' },
  { value: 'START_REVIEW', label: 'Start review' },
  { value: 'DEACTIVATE', label: 'Deactivate account' },
  { value: 'REACTIVATE', label: 'Reactivate account' },
  { value: 'ADD_DOCTOR', label: 'Add doctor' },
  { value: 'BOOK_APPOINTMENT', label: 'Book appointment' },
]

const ROLE_TYPES = [
  { value: 'ALL', label: 'All roles' },
  { value: 'Admin', label: 'Admin' },
  { value: 'Doctor', label: 'Doctor' },
  { value: 'Patient', label: 'Patient' },
]

const OUTCOME_TYPES = [
  { value: 'ALL', label: 'All outcomes' },
  { value: 'SUCCESS', label: 'Success' },
  { value: 'REJECTED', label: 'Rejected' },
  { value: 'PENDING', label: 'Pending' },
]

function formatDateTime(isoString) {
  if (!isoString) return '—'
  const date = new Date(isoString)
  if (Number.isNaN(date.getTime())) return isoString
  return new Intl.DateTimeFormat('en', {
    month: 'short', day: 'numeric', year: 'numeric',
    hour: '2-digit', minute: '2-digit', hour12: true
  }).format(date)
}

function initialsOf(name = '') {
  const parts = String(name).trim().split(/\s+/).filter(Boolean)
  return parts.slice(0, 2).map(part => part[0]).join('').toUpperCase() || '—'
}

// Build audit events from existing data sources
function buildAuditEvents() {
  const events = []

  // 1. Doctor submission review history
  const submissions = loadSubmissions()
  submissions.forEach(submission => {
    const history = submission.reviewHistory || []
    history.forEach(entry => {
      events.push({
        id: `audit-${submission.id}-${entry.at}`,
        timestamp: entry.at,
        actor: 'Administrator',
        actorRole: 'Admin',
        action: entry.status,
        actionLabel: {
          APPROVED: 'Approved doctor',
          REJECTED: 'Rejected doctor',
          CHANGES_REQUESTED: 'Requested changes',
          UNDER_REVIEW: 'Started review',
        }[entry.status] || entry.status,
        resource: 'Doctor',
        resourceId: submission.doctorId,
        resourceName: submission.doctorName,
        outcome: entry.status === 'REJECTED' ? 'REJECTED' : 'SUCCESS',
        details: entry.note || 'No additional details',
        source: 'submission-review',
      })
    })

    // Also track submission submissions (doctor actions)
    if (submission.submittedAt) {
      events.push({
        id: `audit-${submission.id}-submitted`,
        timestamp: submission.submittedAt,
        actor: submission.doctorName,
        actorRole: 'Doctor',
        action: 'SUBMIT_QUALIFICATIONS',
        actionLabel: 'Submitted qualifications',
        resource: 'Doctor',
        resourceId: submission.doctorId,
        resourceName: submission.doctorName,
        outcome: 'PENDING',
        details: 'Qualifications submitted for admin review',
        source: 'submission-submit',
      })
    }
  })

  // 2. Account status overrides (deactivations/reactivations)
  const overrides = loadAccountStatusOverrides()
  const directoryDoctors = loadDirectoryDoctors()
  Object.entries(overrides).forEach(([doctorId, status]) => {
    const doctor = directoryDoctors.find(d => d.id === doctorId)
    events.push({
      id: `audit-account-${doctorId}-${status}`,
      timestamp: new Date().toISOString(), // Overrides don't store timestamps; approximate
      actor: 'Administrator',
      actorRole: 'Admin',
      action: status === 'INACTIVE' ? 'DEACTIVATE' : 'REACTIVATE',
      actionLabel: status === 'INACTIVE' ? 'Deactivated account' : 'Reactivated account',
      resource: 'Doctor',
      resourceId: doctorId,
      resourceName: doctor?.name || 'Unknown doctor',
      outcome: 'SUCCESS',
      details: status === 'INACTIVE'
        ? 'Account deactivated by admin. New bookings disabled.'
        : 'Account reactivated by admin. Booking restored (if credentials verified).',
      source: 'account-override',
    })
  })

  // 3. Admin-added doctors
  const addedDoctors = loadAddedDoctors()
  addedDoctors.forEach(doctor => {
    events.push({
      id: `audit-add-${doctor.id}`,
      timestamp: doctor.createdAt || new Date().toISOString(),
      actor: 'Administrator',
      actorRole: 'Admin',
      action: 'ADD_DOCTOR',
      actionLabel: 'Added doctor to directory',
      resource: 'Doctor',
      resourceId: doctor.id,
      resourceName: doctor.name,
      outcome: 'SUCCESS',
      details: `Added ${doctor.specialty} doctor with ${doctor.verification || 'PENDING'} verification`,
      source: 'doctor-add',
    })
  })

  // 4. Patient bookings (session bookings only)
  const sessionAppointments = loadAppointments()
  sessionAppointments.forEach(appt => {
    events.push({
      id: `audit-booking-${appt.id}`,
      timestamp: appt.createdAt,
      actor: appt.patient,
      actorRole: 'Patient',
      action: 'BOOK_APPOINTMENT',
      actionLabel: 'Booked appointment',
      resource: 'Appointment',
      resourceId: appt.id,
      resourceName: `${appt.doctorName || appt.doctorId} - ${appt.date}`,
      outcome: 'PENDING',
      details: `Booked with ${appt.doctorName || 'doctor'} for ${appt.date} at ${appt.time}`,
      source: 'booking',
    })
  })

  // Sort by timestamp descending (newest first)
  return events.sort((a, b) => new Date(b.timestamp) - new Date(a.timestamp))
}

function AuditRow({ event, onViewDetails }) {
  const outcomeClass = {
    SUCCESS: 'active',
    REJECTED: 'inactive',
    PENDING: 'pending',
  }[event.outcome] || 'pending'

  return <article className="doctor-appointment-card">
    <div className="doctor-appointment-main">
      <span className="doctor-patient-avatar" aria-hidden="true">{initialsOf(event.actor)}</span>
      <div className="doctor-appointment-patient">
        <h3>{event.actor}</h3>
        <p>{event.actionLabel} · {event.resource}: {event.resourceName}</p>
      </div>
      <span className={`doctor-status-pill ${outcomeClass}`}><i />{event.outcome}</span>
    </div>
    <div className="doctor-appointment-meta">
      <span><AdminIcon name="file" size={15} />{event.id}</span>
      <span><AdminIcon name="calendar" size={15} />{formatDateTime(event.timestamp)}</span>
      <span><AdminIcon name="shield" size={15} />{event.actorRole}</span>
    </div>
    <div className="doctor-appointment-actions">
      <button type="button" className="doctor-action-secondary" onClick={onViewDetails}>View details</button>
    </div>
  </article>
}

function DetailRow({ label, value, wide }) {
  if (!value && value !== 0) return null
  return <div className={wide ? 'doctor-detail-wide' : undefined}><dt>{label}</dt><dd>{value}</dd></div>
}

function AuditDetails({ event, onClose }) {
  const outcomeClass = {
    SUCCESS: 'active',
    REJECTED: 'inactive',
    PENDING: 'pending',
  }[event.outcome] || 'pending'

  return <div className="doctor-appointments-backdrop" onMouseDown={e => { if (e.target === e.currentTarget) onClose() }}>
    <section className="doctor-appointments-dialog" role="dialog" aria-modal="true" aria-labelledby="audit-details-title" aria-describedby="audit-details-note">
      <button type="button" className="doctor-dialog-close" onClick={onClose} aria-label="Close audit details"><AdminIcon name="close" size={18} /></button>
      <span className="patient-overline">AUDIT LOG ENTRY</span>
      <h2 id="audit-details-title">{event.actionLabel}</h2>
      <span className={`doctor-status-pill ${outcomeClass}`}><i />{event.outcome}</span>
      <p id="audit-details-note" className="doctor-dialog-intro">Read-only audit record. This is demo data from the current browser session only.</p>
      <dl className="doctor-detail-list">
        <DetailRow label="Event ID" value={event.id} />
        <DetailRow label="Timestamp" value={formatDateTime(event.timestamp)} />
        <DetailRow label="Actor" value={event.actor} />
        <DetailRow label="Actor role" value={event.actorRole} />
        <DetailRow label="Action" value={event.action} />
        <DetailRow label="Action label" value={event.actionLabel} />
        <DetailRow label="Resource" value={event.resource} />
        <DetailRow label="Resource ID" value={event.resourceId} />
        <DetailRow label="Resource name" value={event.resourceName} />
        <DetailRow label="Outcome" value={event.outcome} />
        <DetailRow label="Details" value={event.details} wide />
        <DetailRow label="Source" value={event.source} />
      </dl>
      <p className="doctor-dialog-demo-note">Demo only. Audit records are derived from the current browser session's demo data (doctor submissions, account overrides, admin-added doctors, and patient bookings). No backend or persistent audit trail exists. This page is read-only and cannot modify logs.</p>
      <div className="doctor-dialog-actions"><button type="button" className="doctor-action-secondary" onClick={onClose}>Close</button></div>
    </section>
  </div>
}

export default function AdminAuditLogs() {
  const [query, setQuery] = useState('')
  const [actionFilter, setActionFilter] = useState('ALL')
  const [roleFilter, setRoleFilter] = useState('ALL')
  const [outcomeFilter, setOutcomeFilter] = useState('ALL')
  const [selectedId, setSelectedId] = useState(null)

  const allEvents = useMemo(() => buildAuditEvents(), [])
  const hasEvents = allEvents.length > 0

  const filteredEvents = useMemo(() => {
    const term = query.trim().toLowerCase()
    return allEvents.filter(event => {
      const matchesTerm = !term ||
        event.actor.toLowerCase().includes(term) ||
        event.actionLabel.toLowerCase().includes(term) ||
        event.resourceName.toLowerCase().includes(term) ||
        event.resourceId.toLowerCase().includes(term) ||
        event.details.toLowerCase().includes(term) ||
        event.id.toLowerCase().includes(term)
      const matchesAction = actionFilter === 'ALL' || event.action === actionFilter
      const matchesRole = roleFilter === 'ALL' || event.actorRole === roleFilter
      const matchesOutcome = outcomeFilter === 'ALL' || event.outcome === outcomeFilter
      return matchesTerm && matchesAction && matchesRole && matchesOutcome
    })
  }, [allEvents, query, actionFilter, roleFilter, outcomeFilter])

  const filtersActive = query.trim() !== '' || actionFilter !== 'ALL' || roleFilter !== 'ALL' || outcomeFilter !== 'ALL'

  const clearFilters = () => {
    setQuery('')
    setActionFilter('ALL')
    setRoleFilter('ALL')
    setOutcomeFilter('ALL')
  }

  const selectedEvent = allEvents.find(e => e.id === selectedId) ?? null

  return <div className="patient-dashboard admin-dashboard">
    <AdminHeader />
    <div className="patient-dashboard-shell">
      <AdminSidebar activeSection="audit-logs" />
      <main className="patient-dashboard-main">
        <div className="patient-dashboard-heading">
          <div><span className="patient-overline">ADMIN · SECURITY</span><h1>Audit Logs</h1><p>View recorded administrator and user activity. This page is read-only.</p></div>
        </div>
        <div className="doctor-demo-note"><span>DEMO</span> Audit records are derived from the current browser session's demo data (doctor qualification reviews, account status changes, admin-added doctors, and patient bookings). No persistent audit trail or backend exists. This page cannot modify or delete log entries.</div>

        <section className="doctor-appointments-panel" aria-label="Audit log records">
          <div className="doctor-appointments-toolbar">
            <div><h2>Activity records</h2><span>{filteredEvents.length} {filteredEvents.length === 1 ? 'record' : 'records'}</span></div>
            <label className="doctor-appointments-search"><span className="visually-hidden">Search audit logs</span><AdminIcon name="search" size={17} /><input type="search" value={query} onChange={e => setQuery(e.target.value)} placeholder="Search actor, action, resource, or details" /></label>
            <div className="doctor-appointments-filter"><SelectDropdown label="Action" value={actionFilter} options={ACTION_TYPES} onChange={setActionFilter} /></div>
            <div className="doctor-appointments-filter"><SelectDropdown label="Actor role" value={roleFilter} options={ROLE_TYPES} onChange={setRoleFilter} /></div>
            <div className="doctor-appointments-filter"><SelectDropdown label="Outcome" value={outcomeFilter} options={OUTCOME_TYPES} onChange={setOutcomeFilter} /></div>
          </div>
          {hasEvents
            ? filteredEvents.length
              ? <div className="doctor-appointment-list">{filteredEvents.map(event => <AuditRow key={event.id} event={event} onViewDetails={() => setSelectedId(event.id)} />)}</div>
              : <div className="doctor-empty-state"><AdminIcon name="shield" size={22} /><b>No records match your search</b><p>Try a different actor, action, role, outcome, or date.</p>{filtersActive && <button type="button" className="doctor-action-secondary admin-empty-action" onClick={clearFilters}>Clear filters</button>}</div>
            : <div className="doctor-empty-state"><AdminIcon name="shield" size={22} /><b>No audit records available</b><p>Audit records are generated when administrators review doctor qualifications, change account statuses, add doctors, or when patients book appointments in this browser session. No records have been created yet.</p></div>}
        </section>

        <div className="page-return-area"><a className="page-return-button" href="/admin/dashboard">Back to Admin Dashboard</a></div>
      </main>
    </div>
    {selectedEvent && <AuditDetails event={selectedEvent} onClose={() => setSelectedId(null)} />}
  </div>
}