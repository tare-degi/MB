import { useMemo, useState } from 'react'
import SelectDropdown from '../common/SelectDropdown.jsx'
import { AdminHeader, AdminIcon, AdminSidebar } from './AdminLayout.jsx'
import AdminDoctorDirectory from './AdminDoctorDirectory.jsx'
import { adminDoctorVerifications, buildVerificationCounts, verificationStatuses } from './adminDemoData.js'
import { demoDoctor, documentSlots, formatSubmissionDate, loadSubmissions, reviewDoctorSubmission } from '../../data/doctorSubmissions.js'
import './AdminDashboard.css'

// Doctor verification / approval (blueprint sections 12, 24, 32, 46, 52).
//
// Two queues are shown together in the existing doctor-management area:
//   1. The original sample applications (adminDoctorVerifications) — demo data
//      held in component state that resets on reload.
//   2. Real qualification submissions a doctor sent from
//      /doctor/qualifications — held in sessionStorage for this browser session.
//
// The project is frontend-only: there is no backend, database, or secure file
// store. Approving a submission here only changes the browser-session record; it
// does not verify a real licence, send a notification, or persist to a server.
// Only this admin area can write a reviewed state (reviewDoctorSubmission), so a
// doctor cannot approve their own submission.

const statusMeta = {
  PENDING: { label: 'Pending review', className: 'pending' },
  SUBMITTED: { label: 'Submitted', className: 'submitted' },
  UNDER_REVIEW: { label: 'Under review', className: 'under-review' },
  CHANGES_REQUESTED: { label: 'Changes requested', className: 'changes-requested' },
  APPROVED: { label: 'Approved', className: 'approved' },
  REJECTED: { label: 'Rejected', className: 'rejected' },
}
const decidableViewStatuses = ['PENDING', 'SUBMITTED', 'UNDER_REVIEW']
const statusOptions = [{ value: 'ALL', label: 'All statuses' }, ...verificationStatuses]

function initialsOf(name = '') {
  const parts = name.replace(/^Dr\.?\s*/i, '').trim().split(/\s+/).filter(Boolean)
  return parts.slice(0, 2).map(part => part[0]).join('').toUpperCase() || 'DR'
}

function formatToday() {
  return new Intl.DateTimeFormat('en', { month: 'short', day: 'numeric', year: 'numeric' }).format(new Date())
}

function formatBytes(bytes = 0) {
  if (bytes < 1024) return `${bytes} B`
  return `${Math.round(bytes / 1024)} KB`
}

// Turn a doctor-submitted qualification record into the row shape this page
// already renders. Sources are kept distinct with `source` so a decision can be
// routed to the right store.
function submissionToRecord(submission) {
  return {
    id: `SUB-${submission.doctorId}`,
    source: 'submission',
    doctorId: submission.doctorId,
    name: submission.doctorName || demoDoctor.name,
    specialty: submission.specialty || 'Unspecified',
    license: submission.licenseNumber || 'Not provided',
    experience: submission.yearsOfExperience || 0,
    location: submission.practiceLocation || 'Not provided',
    submitted: formatSubmissionDate(submission.submittedAt || submission.updatedAt),
    reviewed: submission.reviewedAt ? formatSubmissionDate(submission.reviewedAt) : '',
    status: submission.status,
    raw: submission,
  }
}

function StatusPill({ status }) {
  const meta = statusMeta[status] ?? statusMeta.PENDING
  return <span className={`doctor-status-pill ${meta.className}`}><i />{meta.label}</span>
}

function CountCard({ icon, label, value, note, tone }) {
  return <article className={`doctor-stat-card ${tone}`}><span className="doctor-stat-icon"><AdminIcon name={icon} size={19} /></span><span className="doctor-stat-label">{label}</span><strong>{value}</strong><span className="doctor-stat-note">{note}</span></article>
}

function VerificationRow({ record, onReview }) {
  return <article className="doctor-appointment-card">
    <div className="doctor-appointment-main">
      <span className="doctor-patient-avatar" aria-hidden="true">{initialsOf(record.name)}</span>
      <div className="doctor-appointment-patient">
        <h3>{record.name}{record.source === 'submission' && <span className="admin-source-tag">Submitted</span>}</h3>
        <p>{record.specialty} · {record.experience} years experience</p>
      </div>
      <StatusPill status={record.status} />
    </div>
    <div className="doctor-appointment-meta">
      <span><AdminIcon name="file" size={15} />Licence {record.license}</span>
      <span><AdminIcon name="pin" size={15} />{record.location}</span>
      <span><AdminIcon name="calendar" size={15} />Submitted {record.submitted}</span>
      {record.reviewed && <span><AdminIcon name="check" size={15} />Reviewed {record.reviewed}</span>}
    </div>
    <div className="doctor-appointment-actions">
      <button type="button" className="doctor-action-secondary" onClick={() => onReview(record.id)}>Review details</button>
    </div>
  </article>
}

function SubmissionDocuments({ submission }) {
  return <div className="admin-credential-grid">
    {documentSlots.map(slot => {
      const file = submission.documents?.[slot.key]
      return <article className="admin-credential-card" key={slot.key}>
        <span className={`admin-credential-icon${file ? '' : ' missing'}`}><AdminIcon name={file ? 'check' : 'alert'} size={18} /></span>
        <div>
          <b>{slot.label}{slot.required && ' (required)'}</b>
          {file
            ? <p><a className="admin-document-link" href={file.dataUrl} target="_blank" rel="noreferrer">{file.name}</a> · {formatBytes(file.size)}</p>
            : <p>{slot.required ? 'Not attached by the doctor.' : 'Not provided.'}</p>}
        </div>
      </article>
    })}
  </div>
}

function ReviewView({ record, onBack, onRequestAction }) {
  const isSubmission = record.source === 'submission'
  const submission = record.raw
  const decidable = decidableViewStatuses.includes(record.status)
  const workExperience = isSubmission ? (submission.workExperience ?? []).filter(item => item.organization || item.role) : []
  return <section className="doctor-appointments-panel" aria-label={`Review ${record.name}`}>
    <button type="button" className="admin-review-back" onClick={onBack}><AdminIcon name="arrowLeft" size={15} />Back to doctor management</button>

    <div className="admin-review-head">
      <span className="doctor-patient-avatar admin-review-avatar" aria-hidden="true">{initialsOf(record.name)}</span>
      <div>
        <span className="patient-overline">{isSubmission ? 'QUALIFICATION SUBMISSION' : 'DOCTOR APPLICATION'}</span>
        <h2>{record.name}</h2>
        <div className="admin-review-sub"><StatusPill status={record.status} /><span>{record.specialty}</span><span>{record.experience} years experience</span></div>
      </div>
    </div>

    <p className="doctor-dialog-demo-note">{isSubmission ? 'Submitted by the doctor from the doctor area. Stored in this browser session only (no server); documents are browser data URLs, not securely stored files.' : 'Demo application record. These details are sample data for the admin preview — not a real doctor or a real credential.'}</p>

    <h3 className="admin-review-section-title">Application details</h3>
    <dl className="doctor-detail-list">
      <div><dt>Full name</dt><dd>{record.name}</dd></div>
      <div><dt>Specialty</dt><dd>{record.specialty}</dd></div>
      <div><dt>Licence number</dt><dd>{record.license}</dd></div>
      <div><dt>Years of experience</dt><dd>{record.experience} years</dd></div>
      <div><dt>Practice location</dt><dd>{record.location}</dd></div>
      <div><dt>Submitted</dt><dd>{record.submitted}</dd></div>
      {record.reviewed && <div><dt>Reviewed</dt><dd>{record.reviewed}</dd></div>}
      {isSubmission && <>
        <div><dt>Issuing authority</dt><dd>{submission.licenseAuthority || 'Not provided'}</dd></div>
        <div><dt>Licence expiry</dt><dd>{submission.licenseExpiry || 'Not provided'}</dd></div>
        <div className="doctor-detail-wide"><dt>Qualifications</dt><dd>{submission.qualifications || 'Not provided'}</dd></div>
        <div className="doctor-detail-wide"><dt>Education</dt><dd>{submission.degreeName || 'Not provided'} · {submission.degreeInstitution || 'Not provided'} ({submission.graduationYear || '—'})</dd></div>
        {submission.hasPostgraduate && <div className="doctor-detail-wide"><dt>Postgraduate</dt><dd>{submission.postgraduateDegree} · {submission.postgraduateInstitution} ({submission.postgraduateYear})</dd></div>}
        <div className="doctor-detail-wide"><dt>Work experience</dt><dd>{workExperience.length ? workExperience.map(item => `${item.role || 'Role'} — ${item.organization || 'Organisation'} (${item.startDate || '—'} to ${item.current ? 'present' : item.endDate || '—'})`).join('; ') : 'Not provided'}</dd></div>
      </>}
      {record.rejectionReason && <div className="doctor-detail-wide"><dt>Rejection reason</dt><dd>{record.rejectionReason}</dd></div>}
      {isSubmission && submission.adminNote && <div className="doctor-detail-wide"><dt>Latest admin note</dt><dd>{submission.adminNote}</dd></div>}
    </dl>

    <h3 className="admin-review-section-title">Credentials &amp; documents</h3>
    {isSubmission
      ? <SubmissionDocuments submission={submission} />
      : <div className="admin-credential-grid">
        <article className="admin-credential-card"><span className="admin-credential-icon"><AdminIcon name="file" size={18} /></span><div><b>Licence number on file</b><p>{record.license}</p></div></article>
        <article className="admin-credential-card"><span className="admin-credential-icon"><AdminIcon name="alert" size={18} /></span><div><b>Certificate document</b><p>No certificate file was uploaded with this demo application.</p></div></article>
      </div>}

    {decidable ? <div className="admin-review-actions">
      <div><b>Decision</b><p>{isSubmission ? 'Approving makes this doctor bookable (while their account is active). This is a browser-session preview — no real credential is verified.' : 'Approving or rejecting updates this demo record only. No licence is verified and nothing is saved.'}</p></div>
      <div className="admin-review-action-buttons">
        {record.status === 'SUBMITTED' && <button type="button" className="doctor-action-secondary" onClick={() => onRequestAction('review')}>Start review</button>}
        <button type="button" className="doctor-action-secondary" onClick={() => onRequestAction('changes')}>Request changes</button>
        <button type="button" className="doctor-action-danger" onClick={() => onRequestAction('reject')}>Reject</button>
        <button type="button" className="doctor-action-primary" onClick={() => onRequestAction('approve')}>Approve doctor</button>
      </div>
    </div> : <div className="admin-review-decision">
      <AdminIcon name={record.status === 'APPROVED' ? 'check' : record.status === 'CHANGES_REQUESTED' ? 'alert' : 'close'} size={18} />
      <span>{record.status === 'APPROVED'
        ? `Approved on ${record.reviewed}. The doctor is treated as verified while their account is active.`
        : record.status === 'CHANGES_REQUESTED'
          ? 'Changes were requested. Waiting for the doctor to update and resubmit.'
          : `Rejected on ${record.reviewed}. The doctor can update their details and resubmit.`}</span>
    </div>}
  </section>
}

function DecisionDialog({ action, record, reason, onReasonChange, reasonError, onCancel, onConfirm }) {
  if (!action || !record) return null
  const isApprove = action === 'approve'
  const isChanges = action === 'changes'
  const isReview = action === 'review'
  const requiresReason = !isApprove && !isReview
  const title = isApprove ? 'Approve this doctor?' : isChanges ? 'Request changes?' : isReview ? 'Start reviewing?' : 'Reject this application?'
  const overline = isApprove ? 'APPROVE APPLICATION' : isChanges ? 'REQUEST CHANGES' : isReview ? 'START REVIEW' : 'REJECT APPLICATION'
  const confirmLabel = isApprove ? 'Confirm approval' : isChanges ? 'Send change request' : isReview ? 'Mark under review' : 'Confirm rejection'
  return <div className="doctor-appointments-backdrop" onMouseDown={event => { if (event.target === event.currentTarget) onCancel() }}>
    <section className="doctor-appointments-dialog" role="dialog" aria-modal="true" aria-labelledby="verification-decision-title" aria-describedby="verification-decision-note">
      <button type="button" className="doctor-dialog-close" onClick={onCancel} aria-label="Close confirmation"><AdminIcon name="close" size={18} /></button>
      <span className="patient-overline">{overline}</span>
      <h2 id="verification-decision-title">{title}</h2>
      <p className="doctor-dialog-intro" id="verification-decision-note">{isApprove ? <>{record.name} will be marked <b>approved</b> and become bookable while active.</> : isChanges ? <>{record.name} will be asked to update their submission.</> : isReview ? <>{record.name}&rsquo;s submission will be marked <b>under review</b>.</> : <>{record.name} will be marked <b>rejected</b>.</>}</p>
      <dl className="doctor-detail-list admin-decision-summary">
        <div><dt>Specialty</dt><dd>{record.specialty}</dd></div>
        <div><dt>Licence number</dt><dd>{record.license}</dd></div>
      </dl>
      {requiresReason && <label className="doctor-dialog-field">{isChanges ? 'What needs to change? (required)' : 'Rejection reason (required)'}<textarea value={reason} onChange={event => onReasonChange(event.target.value)} rows="3" aria-invalid={Boolean(reasonError)} aria-describedby={reasonError ? 'verification-reason-error' : undefined} placeholder={isChanges ? 'Explain what the doctor should correct' : 'Explain why this application is being rejected'} required /></label>}
      {reasonError && <span className="doctor-dialog-error" id="verification-reason-error" role="alert">{reasonError}</span>}
      <p className="doctor-dialog-demo-note">Demo only. No real credential is checked, no notification is sent, and this decision is not saved to a server.</p>
      <div className="doctor-dialog-actions"><button type="button" className="doctor-action-secondary" onClick={onCancel}>Cancel</button><button type="button" className={isApprove ? 'doctor-action-primary' : isChanges || isReview ? 'doctor-action-secondary' : 'doctor-action-danger'} onClick={onConfirm}>{confirmLabel}</button></div>
    </section>
  </div>
}

export default function AdminDoctorVerification({ doctors = [] }) {
  const [records, setRecords] = useState(adminDoctorVerifications)
  const [submissions, setSubmissions] = useState(() => loadSubmissions())
  const [query, setQuery] = useState('')
  const [statusFilter, setStatusFilter] = useState('ALL')
  const [specialtyFilter, setSpecialtyFilter] = useState('ALL')
  const [selectedId, setSelectedId] = useState(null)
  const [notice, setNotice] = useState('')
  const [decision, setDecision] = useState(null)
  const [reason, setReason] = useState('')
  const [reasonError, setReasonError] = useState('')

  const submissionRecords = useMemo(() => submissions.filter(submission => submission.status && submission.status !== 'DRAFT').map(submissionToRecord), [submissions])
  const allRecords = useMemo(() => [...submissionRecords, ...records], [submissionRecords, records])
  const counts = useMemo(() => buildVerificationCounts(allRecords), [allRecords])
  const selectedRecord = allRecords.find(record => record.id === selectedId) ?? null
  const decisionRecord = allRecords.find(record => record.id === decision?.id) ?? null

  const specialtyOptions = useMemo(() => {
    const names = [...new Set(allRecords.map(record => record.specialty))].sort()
    return [{ value: 'ALL', label: 'All specialties' }, ...names]
  }, [allRecords])

  const visibleRecords = useMemo(() => allRecords.filter(record => {
    const matchesStatus = statusFilter === 'ALL' || record.status === statusFilter
    const matchesSpecialty = specialtyFilter === 'ALL' || record.specialty === specialtyFilter
    const matchesQuery = record.name.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase())
    return matchesStatus && matchesSpecialty && matchesQuery
  }), [allRecords, statusFilter, specialtyFilter, query])

  const filtersActive = query.trim() !== '' || statusFilter !== 'ALL' || specialtyFilter !== 'ALL'
  const clearFilters = () => { setQuery(''); setStatusFilter('ALL'); setSpecialtyFilter('ALL') }

  const openDecision = type => { setDecision({ type, id: selectedId }); setReason(''); setReasonError('') }
  const closeDecision = () => { setDecision(null); setReason(''); setReasonError('') }

  const confirmDecision = () => {
    if (!decision) return
    const target = allRecords.find(record => record.id === decision.id)
    if ((decision.type === 'reject' || decision.type === 'changes') && !reason.trim()) {
      setReasonError(decision.type === 'changes' ? 'Explain what the doctor should update.' : 'Enter a reason for rejecting this application.')
      return
    }

    if (target?.source === 'submission') {
      const mapped = { approve: 'APPROVE', reject: 'REJECT', changes: 'REQUEST_CHANGES', review: 'START_REVIEW' }[decision.type]
      try {
        reviewDoctorSubmission(target.doctorId, mapped, reason.trim())
        setSubmissions(loadSubmissions())
        setNotice(`${target.name}'s qualification submission was updated to "${{ APPROVE: 'approved', REJECT: 'rejected', REQUEST_CHANGES: 'changes requested', START_REVIEW: 'under review' }[mapped]}". This is a browser-session preview only.`)
      } catch {
        setNotice('That submission could not be updated. It may have been removed from this browser session.')
      }
      closeDecision()
      setSelectedId(null)
      return
    }

    const approved = decision.type === 'approve'
    setRecords(current => current.map(record => record.id === decision.id ? {
      ...record,
      status: decision.type === 'changes' ? 'CHANGES_REQUESTED' : approved ? 'APPROVED' : 'REJECTED',
      reviewed: formatToday(),
      rejectionReason: approved ? undefined : decision.type === 'reject' ? reason.trim() : record.rejectionReason,
    } : record))
    setNotice(`${target?.name ?? 'The doctor'} was marked ${decision.type === 'changes' ? 'changes requested' : approved ? 'approved' : 'rejected'} in this demo. No credential was verified and nothing was saved to a server.`)
    closeDecision()
    setSelectedId(null)
  }

  return <div className="patient-dashboard admin-dashboard" id="admin-dashboard">
    <AdminHeader />
    <div className="patient-dashboard-shell">
      <AdminSidebar activeSection="doctors" />
      <main className="patient-dashboard-main">
        <div className="patient-dashboard-heading">
          <div><span className="patient-overline">ADMIN · MANAGE</span><h1>Doctor management</h1><p>Review submitted qualifications and documents, then approve, reject, or request changes.</p></div>
        </div>
        <div className="doctor-demo-note"><span>DEMO</span> Verification is a preview only. There is no backend, so no licence is checked, no email is sent, and sample decisions reset on reload. Doctor-submitted records live in this browser session only.</div>

        {notice && <div className="doctor-action-message" role="status">{notice}<button type="button" aria-label="Dismiss message" onClick={() => setNotice('')}>×</button></div>}

        {selectedRecord ? <ReviewView record={selectedRecord} onBack={() => setSelectedId(null)} onRequestAction={openDecision} /> : <>
          <AdminDoctorDirectory doctors={doctors} />

          <section className="doctor-stat-grid doctor-appointments-stats" aria-label="Verification summary">
            <CountCard icon="clock" label="Pending review" value={counts.pending} note="Awaiting a decision or update" tone="peach" />
            <CountCard icon="check" label="Approved" value={counts.approved} note="Accepted applications" tone="green" />
            <CountCard icon="close" label="Rejected" value={counts.rejected} note="Declined applications" tone="purple" />
            <CountCard icon="doctors" label="Total in queue" value={counts.total} note={`${counts.changesRequested} awaiting doctor changes`} tone="blue" />
          </section>

          <section className="doctor-appointments-panel" aria-label="Doctor applications">
            <div className="doctor-appointments-toolbar">
              <div><h2>Applications &amp; submissions</h2><span>{visibleRecords.length} {visibleRecords.length === 1 ? 'record' : 'records'}</span></div>
              <label className="doctor-appointments-search"><span className="visually-hidden">Search by doctor name</span><AdminIcon name="search" size={17} /><input type="search" value={query} onChange={event => setQuery(event.target.value)} placeholder="Search doctor name" /></label>
              <div className="doctor-appointments-filter"><SelectDropdown label="Specialty" value={specialtyFilter} options={specialtyOptions} onChange={setSpecialtyFilter} /></div>
              <div className="doctor-appointments-filter"><SelectDropdown label="Status" value={statusFilter} options={statusOptions} onChange={setStatusFilter} /></div>
            </div>
            {visibleRecords.length
              ? <div className="doctor-appointment-list">{visibleRecords.map(record => <VerificationRow key={record.id} record={record} onReview={setSelectedId} />)}</div>
              : <div className="doctor-empty-state"><AdminIcon name="search" size={22} /><b>No records match your search</b><p>Try a different name, specialty, or status.</p>{filtersActive && <button type="button" className="doctor-action-secondary admin-empty-action" onClick={clearFilters}>Clear filters</button>}</div>}
          </section>
        </>}

        <div className="page-return-area"><a className="page-return-button" href="/admin/dashboard">Back to Admin Dashboard</a></div>
      </main>
    </div>
    <DecisionDialog action={decision?.type ?? null} record={decisionRecord} reason={reason} onReasonChange={setReason} reasonError={reasonError} onCancel={closeDecision} onConfirm={confirmDecision} />
  </div>
}
