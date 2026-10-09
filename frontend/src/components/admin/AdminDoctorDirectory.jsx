import { useMemo, useState } from 'react'
import SelectDropdown from '../common/SelectDropdown.jsx'
import { AdminIcon } from './AdminLayout.jsx'
import { isPendingVerification, isDoctorAccountInactive, loadDirectoryDoctors } from '../../data/doctorDirectory.js'
import { setAccountStatusOverride } from '../../data/doctorAccountStatus.js'

// Admin-side doctor list. It reads the SAME shared source as the public
// directory (src/data/doctorDirectory.js), so deactivating or reactivating a
// doctor here is reflected on /doctors, the doctor's profile, and the booking
// flow through the shared store — the list below is refreshed from that store
// after every status change.
//
// Account status is separate from qualification approval: these actions only
// switch the account switch. They never approve, reject, or change a pending
// qualification submission, and a deactivated account stops new bookings
// immediately even while the doctor is marked AVAILABLE.

function initialsOf(name = '') {
  const parts = name.replace(/^Dr\.?\s*/i, '').trim().split(/\s+/).filter(Boolean)
  return parts.slice(0, 2).map(part => part[0]).join('').toUpperCase() || 'DR'
}

function DirectoryRow({ doctor, onStatusAction }) {
  const pending = isPendingVerification(doctor)
  const deactivated = isDoctorAccountInactive(doctor)
  return <article className="doctor-appointment-card">
    <div className="doctor-appointment-main">
      <span className="doctor-patient-avatar" aria-hidden="true">{initialsOf(doctor.name)}</span>
      <div className="doctor-appointment-patient">
        <h3>{doctor.name}</h3>
        <p>{doctor.specialty} · {doctor.experience} years experience</p>
      </div>
      <div className="doctor-status-stack">
        <span className={`doctor-status-pill ${pending ? 'pending' : 'approved'}`}><i />{pending ? 'Verification pending' : 'Verified'}</span>
        <span className={`doctor-status-pill ${deactivated ? 'inactive' : 'active'}`}><i />{deactivated ? 'Account deactivated' : 'Account active'}</span>
      </div>
    </div>
    <div className="doctor-appointment-meta">
      <span><AdminIcon name="pin" size={15} />{doctor.location}</span>
      <span><AdminIcon name="clock" size={15} />{doctor.availability}</span>
      {doctor.email && <span><AdminIcon name="file" size={15} />{doctor.email}</span>}
      {doctor.addedByAdmin && <span><AdminIcon name="plus" size={15} />Added by admin</span>}
    </div>
    <div className="doctor-appointment-actions">
      <a className="doctor-action-secondary admin-link-action" href={`/doctors/${doctor.id}`}>View profile</a>
      <button type="button" className={deactivated ? 'doctor-action-primary' : 'doctor-action-danger'} onClick={() => onStatusAction({ doctor, action: deactivated ? 'reactivate' : 'deactivate' })}>{deactivated ? 'Reactivate account' : 'Deactivate account'}</button>
    </div>
  </article>
}

function StatusConfirmDialog({ target, onCancel, onConfirm }) {
  if (!target) return null
  const isDeactivate = target.action === 'deactivate'
  return <div className="doctor-appointments-backdrop" onMouseDown={event => { if (event.target === event.currentTarget) onCancel() }}>
    <section className="doctor-appointments-dialog" role="dialog" aria-modal="true" aria-labelledby="account-status-title" aria-describedby="account-status-note">
      <button type="button" className="doctor-dialog-close" onClick={onCancel} aria-label="Close confirmation"><AdminIcon name="close" size={18} /></button>
      <span className="patient-overline">{isDeactivate ? 'DEACTIVATE ACCOUNT' : 'REACTIVATE ACCOUNT'}</span>
      <h2 id="account-status-title">{isDeactivate ? 'Deactivate this account?' : 'Reactivate this account?'}</h2>
      <p className="doctor-dialog-intro" id="account-status-note">{isDeactivate
        ? <>Deactivating <b>{target.doctor.name}</b> disables new bookings immediately in this demo. Their qualifications and verification status are unchanged.</>
        : <>Reactivating <b>{target.doctor.name}</b> restores their account status. It does not approve a pending, rejected, or unverified submission.</>}</p>
      <dl className="doctor-detail-list admin-decision-summary">
        <div><dt>Specialty</dt><dd>{target.doctor.specialty}</dd></div>
        <div><dt>Verification</dt><dd>{isPendingVerification(target.doctor) ? 'Verification pending' : 'Verified'}</dd></div>
      </dl>
      {isDeactivate && <p className="doctor-dialog-demo-note">Existing appointments are NOT cancelled or changed automatically — this frontend demo does not manage appointment changes.</p>}
      <p className="doctor-dialog-demo-note">Demo only. This change is stored in this browser session and is not saved to a server.</p>
      <div className="doctor-dialog-actions"><button type="button" className="doctor-action-secondary" onClick={onCancel}>Cancel</button><button type="button" className={isDeactivate ? 'doctor-action-danger' : 'doctor-action-primary'} onClick={onConfirm}>{isDeactivate ? 'Deactivate account' : 'Reactivate account'}</button></div>
    </section>
  </div>
}

export default function AdminDoctorDirectory({ doctors = [] }) {
  const [directoryDoctors, setDirectoryDoctors] = useState(doctors)
  const [query, setQuery] = useState('')
  const [specialtyFilter, setSpecialtyFilter] = useState('ALL')
  const [verificationFilter, setVerificationFilter] = useState('ALL')
  const [statusTarget, setStatusTarget] = useState(null)
  const [notice, setNotice] = useState('')

  const specialtyOptions = useMemo(() => {
    const names = [...new Set(directoryDoctors.map(doctor => doctor.specialty))].sort()
    return [{ value: 'ALL', label: 'All specialties' }, ...names]
  }, [directoryDoctors])

  const verificationOptions = [
    { value: 'ALL', label: 'All verification' },
    { value: 'VERIFIED', label: 'Verified' },
    { value: 'PENDING', label: 'Verification pending' },
  ]

  const visibleDoctors = useMemo(() => directoryDoctors.filter(doctor => {
    const matchesQuery = doctor.name.toLocaleLowerCase().includes(query.trim().toLocaleLowerCase())
    const matchesSpecialty = specialtyFilter === 'ALL' || doctor.specialty === specialtyFilter
    const matchesVerification = verificationFilter === 'ALL'
      || (verificationFilter === 'PENDING' ? isPendingVerification(doctor) : !isPendingVerification(doctor))
    return matchesQuery && matchesSpecialty && matchesVerification
  }), [directoryDoctors, query, specialtyFilter, verificationFilter])

  const filtersActive = query.trim() !== '' || specialtyFilter !== 'ALL' || verificationFilter !== 'ALL'
  const clearFilters = () => { setQuery(''); setSpecialtyFilter('ALL'); setVerificationFilter('ALL') }

  const confirmStatusChange = () => {
    if (!statusTarget) return
    const { doctor, action } = statusTarget
    try {
      if (action === 'deactivate') {
        setAccountStatusOverride(doctor.id, 'INACTIVE')
        setNotice(`${doctor.name} was deactivated. Booking is disabled until the account is reactivated. Existing appointments were NOT changed — this demo does not manage appointments.`)
      } else {
        setAccountStatusOverride(doctor.id, 'ACTIVE')
        setNotice(`${doctor.name} was reactivated. Reactivation does not approve a pending, rejected, or unverified submission.`)
      }
      setDirectoryDoctors(loadDirectoryDoctors())
    } catch {
      setNotice('That status change could not be saved to this browser session. Please try again.')
    }
    setStatusTarget(null)
  }

  return <section className="doctor-appointments-panel" aria-label="Doctor directory">
    <div className="doctor-appointments-toolbar">
      <div><h2>Doctor directory</h2><span>{visibleDoctors.length} {visibleDoctors.length === 1 ? 'doctor' : 'doctors'}</span></div>
      <label className="doctor-appointments-search"><span className="visually-hidden">Search by doctor name</span><AdminIcon name="search" size={17} /><input type="search" value={query} onChange={event => setQuery(event.target.value)} placeholder="Search doctor name" /></label>
      <div className="doctor-appointments-filter"><SelectDropdown label="Specialty" value={specialtyFilter} options={specialtyOptions} onChange={setSpecialtyFilter} /></div>
      <div className="doctor-appointments-filter"><SelectDropdown label="Verification" value={verificationFilter} options={verificationOptions} onChange={setVerificationFilter} /></div>
    </div>
    {notice && <div className="doctor-action-message" role="status">{notice}<button type="button" aria-label="Dismiss message" onClick={() => setNotice('')}>×</button></div>}
    {visibleDoctors.length
      ? <div className="doctor-appointment-list">{visibleDoctors.map(doctor => <DirectoryRow key={doctor.id} doctor={doctor} onStatusAction={setStatusTarget} />)}</div>
      : <div className="doctor-empty-state"><AdminIcon name="search" size={22} /><b>No doctors match your search</b><p>Try a different name, specialty, or verification status.</p>{filtersActive && <button type="button" className="doctor-action-secondary admin-empty-action" onClick={clearFilters}>Clear filters</button>}</div>}
    <StatusConfirmDialog target={statusTarget} onCancel={() => setStatusTarget(null)} onConfirm={confirmStatusChange} />
  </section>
}