import { useMemo, useState } from 'react'
import SelectDropdown from '../common/SelectDropdown.jsx'
import { AdminHeader, AdminIcon, AdminSidebar } from './AdminLayout.jsx'
import { loadDirectoryDoctors, isPendingVerification, isDoctorAccountInactive, specialtiesOf } from '../../data/doctorDirectory.js'
import { loadSubmissions } from '../../data/doctorSubmissions.js'
import './AdminDashboard.css'

// Admin specialist monitoring (read-only). Specialists are drawn from the SAME
// shared doctor directory (src/data/doctorDirectory.js) that powers the public
// directory, the patient booking flow, and the admin doctor verification page.
// This page does not create or modify any records; it only displays what already
// exists in the demo directory plus any doctors added in this browser session.
// Session-added doctors and submission-derived doctors are included automatically
// through loadDirectoryDoctors().

function initialsOf(name = '') {
  const parts = String(name).replace(/^Dr\.?\s*/i, '').trim().split(/\s+/).filter(Boolean)
  return parts.slice(0, 2).map(part => part[0]).join('').toUpperCase() || 'DR'
}

function formatStatusLabel(status) {
  const map = {
    AVAILABLE: 'Available',
    UNAVAILABLE: 'Unavailable',
    ON_LEAVE: 'On Leave',
    INACTIVE: 'Inactive',
    PENDING: 'Pending',
  }
  return map[status] ?? status
}

function SpecialistRow({ specialist, onViewDetails }) {
  const pending = isPendingVerification(specialist)
  const deactivated = isDoctorAccountInactive(specialist)
  const bookable = specialist.status === 'AVAILABLE' && !deactivated && !pending

  return <article className="doctor-appointment-card">
    <div className="doctor-appointment-main">
      <span className="doctor-patient-avatar" aria-hidden="true">{initialsOf(specialist.name)}</span>
      <div className="doctor-appointment-patient">
        <h3>{specialist.name}</h3>
        <p>{specialist.specialty} · {specialist.experience} years experience</p>
      </div>
      <div className="doctor-status-stack">
        <span className={`doctor-status-pill ${pending ? 'pending' : 'approved'}`}><i />{pending ? 'Verification pending' : 'Verified'}</span>
        <span className={`doctor-status-pill ${deactivated ? 'inactive' : 'active'}`}><i />{deactivated ? 'Account deactivated' : 'Account active'}</span>
      </div>
    </div>
    <div className="doctor-appointment-meta">
      <span><AdminIcon name="pin" size={15} />{specialist.location}</span>
      <span><AdminIcon name="clock" size={15} />{specialist.availability}</span>
      <span><AdminIcon name={bookable ? 'check' : 'alert'} size={15} />{bookable ? 'Bookable' : 'Not bookable'}</span>
      {specialist.addedByAdmin && <span><AdminIcon name="plus" size={15} />Added by admin</span>}
      {specialist.submittedByDoctor && <span><AdminIcon name="file" size={15} />Submitted by doctor</span>}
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

function SpecialistDetails({ specialist, onClose }) {
  const pending = isPendingVerification(specialist)
  const deactivated = isDoctorAccountInactive(specialist)
  const bookable = specialist.status === 'AVAILABLE' && !deactivated && !pending

  // Find the submission for additional details if this doctor was submitted
  const submissions = loadSubmissions().filter(s => s.status && s.status !== 'DRAFT')
  const submission = submissions.find(s => s.doctorId === specialist.id)

  return <div className="doctor-appointments-backdrop" onMouseDown={event => { if (event.target === event.currentTarget) onClose() }}>
    <section className="doctor-appointments-dialog" role="dialog" aria-modal="true" aria-labelledby="specialist-details-title" aria-describedby="specialist-details-note">
      <button type="button" className="doctor-dialog-close" onClick={onClose} aria-label="Close specialist details"><AdminIcon name="close" size={18} /></button>
      <span className="patient-overline">SPECIALIST PROFILE</span>
      <h2 id="specialist-details-title">{specialist.name}</h2>
      <p id="specialist-details-note" className="doctor-dialog-intro">Read-only specialist profile from the shared Carepoint directory. Verification and account actions remain in the Doctor Verification and Doctor Management sections.</p>
      <dl className="doctor-detail-list">
        <DetailRow label="Specialty" value={specialist.specialty} />
        <DetailRow label="Experience" value={`${specialist.experience} years`} />
        <DetailRow label="Location" value={specialist.location} />
        <DetailRow label="Clinic" value={specialist.clinic || '—'} />
        <DetailRow label="Verification" value={pending ? 'Verification pending' : 'Verified'} />
        <DetailRow label="Account status" value={deactivated ? 'Deactivated' : 'Active'} />
        <DetailRow label="Availability" value={specialist.availability} />
        <DetailRow label="Bookable" value={bookable ? 'Yes' : 'No'} />
        <DetailRow label="Directory status" value={formatStatusLabel(specialist.status)} />
        {specialist.rating && <DetailRow label="Rating" value={`${specialist.rating} (${specialist.reviewCount} reviews)`} />}
        {specialist.consultationFee && <DetailRow label="Consultation fee" value={specialist.consultationFee} wide />}
        {specialist.qualifications && <DetailRow label="Qualifications" value={specialist.qualifications} wide />}
        {specialist.bio && <DetailRow label="Bio" value={specialist.bio} wide />}
        {submission && (
          <>
            <DetailRow label="Submission status" value={submission.status} />
            {submission.reviewedAt && <DetailRow label="Reviewed" value={new Date(submission.reviewedAt).toLocaleDateString()} />}
            {submission.rejectionReason && <DetailRow label="Rejection reason" value={submission.rejectionReason} wide />}
          </>
        )}
      </dl>
      <p className="doctor-dialog-demo-note">Demo only. Specialist data comes from the shared directory (sample doctors + session-added + submissions). No backend is connected; this page cannot edit profiles, change qualifications, or modify account status.</p>
      <div className="doctor-dialog-actions"><button type="button" className="doctor-action-secondary" onClick={onClose}>Close</button></div>
    </section>
  </div>
}

export default function AdminSpecialists() {
  const [query, setQuery] = useState('')
  const [specialtyFilter, setSpecialtyFilter] = useState('ALL')
  const [verificationFilter, setVerificationFilter] = useState('ALL')
  const [accountFilter, setAccountFilter] = useState('ALL')
  const [selectedId, setSelectedId] = useState(null)

  const directoryDoctors = loadDirectoryDoctors()

  const specialtyOptions = useMemo(() => [
    { value: 'ALL', label: 'All specialties' },
    ...specialtiesOf(directoryDoctors).sort().map(value => ({ value, label: value })),
  ], [directoryDoctors])

  const verificationOptions = [
    { value: 'ALL', label: 'All verification' },
    { value: 'VERIFIED', label: 'Verified' },
    { value: 'PENDING', label: 'Verification pending' },
  ]

  const accountOptions = [
    { value: 'ALL', label: 'All accounts' },
    { value: 'ACTIVE', label: 'Account active' },
    { value: 'INACTIVE', label: 'Account deactivated' },
  ]

  const visibleSpecialists = useMemo(() => directoryDoctors.filter(specialist => {
    const matchesQuery = specialist.name.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase())
    const matchesSpecialty = specialtyFilter === 'ALL' || specialist.specialty === specialtyFilter
    const pending = isPendingVerification(specialist)
    const deactivated = isDoctorAccountInactive(specialist)
    const matchesVerification = verificationFilter === 'ALL'
      || (verificationFilter === 'PENDING' ? pending : !pending)
    const matchesAccount = accountFilter === 'ALL'
      || (accountFilter === 'ACTIVE' ? !deactivated : deactivated)
    return matchesQuery && matchesSpecialty && matchesVerification && matchesAccount
  }), [directoryDoctors, query, specialtyFilter, verificationFilter, accountFilter])

  const filtersActive = query.trim() !== '' || specialtyFilter !== 'ALL' || verificationFilter !== 'ALL' || accountFilter !== 'ALL'

  const clearFilters = () => {
    setQuery('')
    setSpecialtyFilter('ALL')
    setVerificationFilter('ALL')
    setAccountFilter('ALL')
  }

  const selectedSpecialist = directoryDoctors.find(s => s.id === selectedId) ?? null

  return <div className="patient-dashboard admin-dashboard">
    <AdminHeader />
    <div className="patient-dashboard-shell">
      <AdminSidebar activeSection="specialists" />
      <main className="patient-dashboard-main">
        <div className="patient-dashboard-heading">
          <div><span className="patient-overline">ADMIN · VIEW</span><h1>Specialists</h1><p>View medical specialists and their verification/account status. This page is read-only — qualification and account actions are in Doctor Verification and Doctor Management.</p></div>
        </div>
        <div className="doctor-demo-note"><span>DEMO</span> Specialists come from the shared Carepoint doctor directory (base sample doctors, doctors added by admin in this session, and doctor submissions). No backend or database is connected.</div>

        <section className="doctor-appointments-panel" aria-label="Specialist directory">
          <div className="doctor-appointments-toolbar">
            <div><h2>Specialist directory</h2><span>{visibleSpecialists.length} {visibleSpecialists.length === 1 ? 'specialist' : 'specialists'}</span></div>
            <label className="doctor-appointments-search"><span className="visually-hidden">Search specialists</span><AdminIcon name="search" size={17} /><input type="search" value={query} onChange={event => setQuery(event.target.value)} placeholder="Search specialist name" /></label>
            <div className="doctor-appointments-filter"><SelectDropdown label="Specialty" value={specialtyFilter} options={specialtyOptions} onChange={setSpecialtyFilter} /></div>
            <div className="doctor-appointments-filter"><SelectDropdown label="Verification" value={verificationFilter} options={verificationOptions} onChange={setVerificationFilter} /></div>
            <div className="doctor-appointments-filter"><SelectDropdown label="Account" value={accountFilter} options={accountOptions} onChange={setAccountFilter} /></div>
          </div>
          {visibleSpecialists.length
            ? <div className="doctor-appointment-list">{visibleSpecialists.map(specialist => <SpecialistRow key={specialist.id} specialist={specialist} onViewDetails={() => setSelectedId(specialist.id)} />)}</div>
            : <div className="doctor-empty-state"><AdminIcon name="person" size={22} /><b>No specialists match your search</b><p>Try a different name, specialty, verification status, or account status.</p>{filtersActive && <button type="button" className="doctor-action-secondary admin-empty-action" onClick={clearFilters}>Clear filters</button>}</div>}
        </section>

        <div className="page-return-area"><a className="page-return-button" href="/admin/dashboard">Back to Admin Dashboard</a></div>
      </main>
    </div>
    {selectedSpecialist && <SpecialistDetails specialist={selectedSpecialist} onClose={() => setSelectedId(null)} />}
  </div>
}