import { useMemo, useState } from 'react'
import SelectDropdown from '../common/SelectDropdown.jsx'
import { AdminHeader, AdminIcon, AdminSidebar } from './AdminLayout.jsx'
import { adminPatients } from './adminDemoData.js'
import { loadDirectoryDoctors, isPendingVerification, isDoctorAccountInactive } from '../../data/doctorDirectory.js'
import './AdminDashboard.css'

// Admin user management (read-only). Users are aggregated from existing
// Carepoint data sources: the patient demo list (adminPatients), the shared
// doctor directory (loadDirectoryDoctors), and the demo admin account.
// No backend or database exists — this is a frontend-only preview.

const ADMIN_USER = {
  id: 'ADMIN-001',
  name: 'Administrator',
  email: 'admin@carepoint.demo',
  role: 'Admin',
  status: 'ACTIVE',
  joined: 'Jan 1, 2026',
  avatar: 'AD',
}

function initialsOf(name = '') {
  const parts = String(name).replace(/^Dr\.?\s*/i, '').trim().split(/\s+/).filter(Boolean)
  return parts.slice(0, 2).map(part => part[0]).join('').toUpperCase() || 'US'
}

function formatStatusLabel(status) {
  const map = {
    ACTIVE: 'Active',
    INACTIVE: 'Inactive',
    AVAILABLE: 'Available',
    UNAVAILABLE: 'Unavailable',
    ON_LEAVE: 'On Leave',
    PENDING: 'Pending',
    VERIFIED: 'Verified',
  }
  return map[status] ?? status
}

function normalizePatient(patient) {
  return {
    id: patient.id,
    name: patient.name,
    email: patient.email,
    role: 'Patient',
    status: patient.status,
    joined: patient.joined,
    avatar: initialsOf(patient.name),
    details: {
      'Patient ID': patient.id,
      Name: patient.name,
      Email: patient.email,
      Role: 'Patient',
      'Account status': patient.status,
      Joined: patient.joined,
    },
  }
}

function normalizeDoctor(doctor) {
  const pending = isPendingVerification(doctor)
  const deactivated = isDoctorAccountInactive(doctor)
  const accountStatus = deactivated ? 'INACTIVE' : 'ACTIVE'
  const displayStatus = deactivated ? 'INACTIVE' : (doctor.status === 'INACTIVE' ? 'INACTIVE' : 'ACTIVE')
  const verification = pending ? 'PENDING' : 'VERIFIED'
  const joined = doctor.addedByAdmin ? 'Added by admin' : (doctor.submittedByDoctor ? 'Submitted by doctor' : 'Directory member')

  return {
    id: doctor.id,
    name: doctor.name,
    email: doctor.email || '—',
    role: 'Doctor',
    status: displayStatus,
    verification,
    accountStatus,
    availability: doctor.availability,
    specialty: doctor.specialty,
    joined,
    avatar: initialsOf(doctor.name),
    details: {
      'Doctor ID': doctor.id,
      Name: doctor.name,
      Email: doctor.email || '—',
      Role: 'Doctor',
      Specialty: doctor.specialty,
      Experience: doctor.experience ? `${doctor.experience} years` : '—',
      Location: doctor.location,
      'Account status': accountStatus === 'ACTIVE' ? 'Active' : 'Deactivated',
      'Verification': pending ? 'Verification pending' : 'Verified',
      Availability: doctor.availability,
      'Directory status': formatStatusLabel(doctor.status),
      Joined: joined,
    },
  }
}

const adminUserRecord = {
  id: ADMIN_USER.id,
  name: ADMIN_USER.name,
  email: ADMIN_USER.email,
  role: 'Admin',
  status: 'ACTIVE',
  joined: ADMIN_USER.joined,
  avatar: ADMIN_USER.avatar,
  details: {
    'Admin ID': ADMIN_USER.id,
    Name: ADMIN_USER.name,
    Email: ADMIN_USER.email,
    Role: 'Admin',
    'Account status': 'Active',
    Joined: ADMIN_USER.joined,
  },
}

function UserRow({ user, onViewDetails }) {
  const statusClass = user.status === 'ACTIVE' || user.status === 'Active' ? 'active' : 'inactive'
  const statusLabel = user.status === 'ACTIVE' || user.status === 'Active' ? 'Active' : 'Inactive'
  const roleLabel = user.role
  const verificationLabel = user.verification ? ` · ${user.verification === 'VERIFIED' ? 'Verified' : 'Verification pending'}` : ''

  return <article className="doctor-appointment-card">
    <div className="doctor-appointment-main">
      <span className="doctor-patient-avatar" aria-hidden="true">{user.avatar}</span>
      <div className="doctor-appointment-patient">
        <h3>{user.name}</h3>
        <p>{roleLabel}{verificationLabel}</p>
      </div>
      <span className={`doctor-status-pill ${statusClass}`}><i />{statusLabel}</span>
    </div>
    <div className="doctor-appointment-meta">
      <span><AdminIcon name="file" size={15} />{user.id}</span>
      <span><AdminIcon name="mail" size={15} />{user.email}</span>
      {user.specialty && <span><AdminIcon name="grid" size={15} />{user.specialty}</span>}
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

function UserDetails({ user, onClose }) {
  return <div className="doctor-appointments-backdrop" onMouseDown={event => { if (event.target === event.currentTarget) onClose() }}>
    <section className="doctor-appointments-dialog" role="dialog" aria-modal="true" aria-labelledby="user-details-title" aria-describedby="user-details-note">
      <button type="button" className="doctor-dialog-close" onClick={onClose} aria-label="Close user details"><AdminIcon name="close" size={18} /></button>
      <span className="patient-overline">USER PROFILE</span>
      <h2 id="user-details-title">{user.name}</h2>
      <p id="user-details-note" className="doctor-dialog-intro">Read-only user profile from Carepoint data sources. Account actions for patients and doctors remain in their respective management sections.</p>
      <dl className="doctor-detail-list">
        {Object.entries(user.details).map(([label, value]) => (
          <DetailRow key={label} label={label} value={value} wide={typeof value === 'string' && value.length > 50} />
        ))}
      </dl>
      <p className="doctor-dialog-demo-note">Demo only. User data comes from the patient demo list, the shared doctor directory, and the demo admin account. No backend or database is connected.</p>
      <div className="doctor-dialog-actions"><button type="button" className="doctor-action-secondary" onClick={onClose}>Close</button></div>
    </section>
  </div>
}

export default function AdminUsers() {
  const [query, setQuery] = useState('')
  const [roleFilter, setRoleFilter] = useState('ALL')
  const [statusFilter, setStatusFilter] = useState('ALL')
  const [selectedId, setSelectedId] = useState(null)

  const doctors = loadDirectoryDoctors()
  const normalizedPatients = useMemo(() => adminPatients.map(normalizePatient), [])
  const normalizedDoctors = useMemo(() => doctors.map(normalizeDoctor), [doctors])
  const allUsers = useMemo(() => [adminUserRecord, ...normalizedPatients, ...normalizedDoctors], [normalizedPatients, normalizedDoctors])

  const roleOptions = useMemo(() => [
    { value: 'ALL', label: 'All roles' },
    { value: 'Patient', label: 'Patient' },
    { value: 'Doctor', label: 'Doctor' },
    { value: 'Admin', label: 'Admin' },
  ], [])

  const statusOptions = useMemo(() => {
    const statuses = [...new Set(allUsers.map(u => u.status).filter(Boolean))]
    return [
      { value: 'ALL', label: 'All statuses' },
      ...statuses.sort().map(value => ({ value, label: formatStatusLabel(value) })),
    ]
  }, [allUsers])

  const filteredUsers = useMemo(() => {
    const term = query.trim().toLowerCase()
    return allUsers.filter(user => {
      const matchesQuery = !term || user.name.toLowerCase().includes(term) || user.email.toLowerCase().includes(term) || user.id.toLowerCase().includes(term)
      const matchesRole = roleFilter === 'ALL' || user.role === roleFilter
      const matchesStatus = statusFilter === 'ALL' || user.status === statusFilter
      return matchesQuery && matchesRole && matchesStatus
    })
  }, [allUsers, query, roleFilter, statusFilter])

  const filtersActive = query.trim() !== '' || roleFilter !== 'ALL' || statusFilter !== 'ALL'

  const clearFilters = () => {
    setQuery('')
    setRoleFilter('ALL')
    setStatusFilter('ALL')
  }

  const selectedUser = allUsers.find(u => u.id === selectedId) ?? null

  return <div className="patient-dashboard admin-dashboard">
    <AdminHeader />
    <div className="patient-dashboard-shell">
      <AdminSidebar activeSection="users" />
      <main className="patient-dashboard-main">
        <div className="patient-dashboard-heading">
          <div><span className="patient-overline">ADMIN · MANAGE</span><h1>Users</h1><p>View all accounts across patients, doctors, and administrators. This page is read-only.</p></div>
        </div>
        <div className="doctor-demo-note"><span>DEMO</span> User records are aggregated from the patient demo list, the shared doctor directory (including session-added and submission-derived doctors), and the demo admin account. No backend or database is connected.</div>

        <section className="doctor-appointments-panel" aria-label="User accounts">
          <div className="doctor-appointments-toolbar">
            <div><h2>User accounts</h2><span>{filteredUsers.length} {filteredUsers.length === 1 ? 'user' : 'users'}</span></div>
            <label className="doctor-appointments-search"><span className="visually-hidden">Search users</span><AdminIcon name="search" size={17} /><input type="search" value={query} onChange={event => setQuery(event.target.value)} placeholder="Search name, email, or ID" /></label>
            <div className="doctor-appointments-filter"><SelectDropdown label="Role" value={roleFilter} options={roleOptions} onChange={setRoleFilter} /></div>
            <div className="doctor-appointments-filter"><SelectDropdown label="Status" value={statusFilter} options={statusOptions} onChange={setStatusFilter} /></div>
          </div>
          {filteredUsers.length
            ? <div className="doctor-appointment-list">{filteredUsers.map(user => <UserRow key={user.id} user={user} onViewDetails={() => setSelectedId(user.id)} />)}</div>
            : <div className="doctor-empty-state"><AdminIcon name="person" size={22} /><b>No users match your search</b><p>Try a different name, email, ID, role, or status.</p>{filtersActive && <button type="button" className="doctor-action-secondary admin-empty-action" onClick={clearFilters}>Clear filters</button>}</div>}
        </section>

        <div className="page-return-area"><a className="page-return-button" href="/admin/dashboard">Back to Admin Dashboard</a></div>
      </main>
    </div>
    {selectedUser && <UserDetails user={selectedUser} onClose={() => setSelectedId(null)} />}
  </div>
}