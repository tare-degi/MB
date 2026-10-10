import { useMemo, useState } from 'react'
import SelectDropdown from '../common/SelectDropdown.jsx'
import { AdminHeader, AdminIcon, AdminSidebar } from './AdminLayout.jsx'
import { adminAppointments, adminPatients } from './adminDemoData.js'
import './AdminDashboard.css'

// Admin patient management (read-only). Patients and their appointment history
// come from the existing demo lists in adminDemoData.js — the SAME records the
// admin dashboard already counts — so nothing here is invented for this page.
// The project is frontend-only: there is no backend or database, the records are
// sample data for the preview, and no action on this page writes or changes
// anything. Viewing a patient only opens a read-only profile summary.

const statusOptions = [
  { value: 'ALL', label: 'All statuses' },
  { value: 'ACTIVE', label: 'Active' },
  { value: 'INACTIVE', label: 'Inactive' },
]

function initialsOf(name = '') {
  const parts = name.replace(/^Dr\.?\s*/i, '').trim().split(/\s+/).filter(Boolean)
  return parts.slice(0, 2).map(part => part[0]).join('').toUpperCase() || 'PT'
}

function PatientRow({ patient, onViewDetails }) {
  return <article className="doctor-appointment-card">
    <div className="doctor-appointment-main">
      <span className="doctor-patient-avatar" aria-hidden="true">{initialsOf(patient.name)}</span>
      <div className="doctor-appointment-patient">
        <h3>{patient.name}</h3>
        <p>{patient.email}</p>
      </div>
      <span className={`doctor-status-pill ${patient.status === 'ACTIVE' ? 'active' : 'inactive'}`}><i />{patient.status === 'ACTIVE' ? 'Active' : 'Inactive'}</span>
    </div>
    <div className="doctor-appointment-meta">
      <span><AdminIcon name="calendar" size={15} />Joined {patient.joined}</span>
      <span><AdminIcon name="person" size={15} />{patient.id}</span>
    </div>
    <div className="doctor-appointment-actions">
      <button type="button" className="doctor-action-secondary" onClick={onViewDetails}>View details</button>
    </div>
  </article>
}

function PatientDetails({ patient, onClose }) {
  const history = adminAppointments.filter(appointment => appointment.patient === patient.name)
  return <div className="doctor-appointments-backdrop" onMouseDown={event => { if (event.target === event.currentTarget) onClose() }}>
    <section className="doctor-appointments-dialog" role="dialog" aria-modal="true" aria-labelledby="patient-details-title" aria-describedby="patient-details-note">
      <button type="button" className="doctor-dialog-close" onClick={onClose} aria-label="Close patient details"><AdminIcon name="close" size={18} /></button>
      <span className="patient-overline">PATIENT PROFILE</span>
      <h2 id="patient-details-title">{patient.name}</h2>
      <p id="patient-details-note" className="doctor-dialog-intro">Read-only account summary and appointment history for this browser-session demo.</p>
      <dl className="doctor-detail-list">
        <div><dt>Patient ID</dt><dd>{patient.id}</dd></div>
        <div><dt>Name</dt><dd>{patient.name}</dd></div>
        <div><dt>Email</dt><dd>{patient.email}</dd></div>
        <div><dt>Status</dt><dd>{patient.status}</dd></div>
      </dl>
      <h3 className="admin-review-section-title">Appointment history ({history.length})</h3>
      {history.length
        ? <dl className="doctor-detail-list">
            {history.map(appointment => <div className="doctor-detail-wide" key={appointment.id}><dt>{appointment.date} at {appointment.time} · {appointment.status}</dt><dd>{appointment.doctor} — {appointment.specialty}</dd></div>)}
          </dl>
        : <p className="doctor-dialog-demo-note">No appointment history is available for this patient in the demo data.</p>}
      <p className="doctor-dialog-demo-note">Demo only. Patient records and appointments are sample data — no database or backend is connected, and this view cannot edit, delete, or change any account.</p>
      <div className="doctor-dialog-actions"><button type="button" className="doctor-action-secondary" onClick={onClose}>Close</button></div>
    </section>
  </div>
}

export default function AdminPatients() {
  const [query, setQuery] = useState('')
  const [statusFilter, setStatusFilter] = useState('ALL')
  const [selectedPatientId, setSelectedPatientId] = useState(null)

  const filteredPatients = useMemo(() => adminPatients.filter(patient => {
    const term = query.trim().toLowerCase()
    const matchesQuery = !term || patient.name.toLowerCase().includes(term) || patient.email.toLowerCase().includes(term) || patient.id.toLowerCase().includes(term)
    const matchesStatus = statusFilter === 'ALL' || patient.status === statusFilter
    return matchesQuery && matchesStatus
  }), [query, statusFilter])

  const filtersActive = Boolean(query.trim()) || statusFilter !== 'ALL'
  const selectedPatient = adminPatients.find(patient => patient.id === selectedPatientId) ?? null

  return <div className="patient-dashboard admin-dashboard">
    <AdminHeader />
    <div className="patient-dashboard-shell">
      <AdminSidebar activeSection="patients" />
      <main className="patient-dashboard-main">
        <div className="patient-dashboard-heading">
          <div><span className="patient-overline">ADMIN · MANAGE</span><h1>Patients</h1><p>Review patient accounts and their appointment history. This page is read-only.</p></div>
        </div>
        <div className="doctor-demo-note"><span>DEMO</span> Patient records and appointment history are sample data for the admin preview. There is no backend or database, and this view does not edit, delete, or change accounts.</div>

        <section className="doctor-appointments-panel" aria-label="Patient accounts">
          <div className="doctor-appointments-toolbar">
            <div><h2>Patient accounts</h2><span>{filteredPatients.length} {filteredPatients.length === 1 ? 'patient' : 'patients'}</span></div>
            <label className="doctor-appointments-search"><span className="visually-hidden">Search patients</span><AdminIcon name="search" size={17} /><input type="search" value={query} onChange={event => setQuery(event.target.value)} placeholder="Search name, email or ID" /></label>
            <div className="doctor-appointments-filter"><SelectDropdown label="Status" value={statusFilter} options={statusOptions} onChange={setStatusFilter} /></div>
          </div>
          {filteredPatients.length
            ? <div className="doctor-appointment-list">{filteredPatients.map(patient => <PatientRow key={patient.id} patient={patient} onViewDetails={() => setSelectedPatientId(patient.id)} />)}</div>
            : <div className="doctor-empty-state"><AdminIcon name="person" size={22} /><b>No patients match your search</b><p>Try a different name, email, ID, or status.</p>{filtersActive && <button type="button" className="doctor-action-secondary admin-empty-action" onClick={() => { setQuery(''); setStatusFilter('ALL') }}>Clear filters</button>}</div>}
        </section>

        <div className="page-return-area"><a className="page-return-button" href="/admin/dashboard">Back to Admin Dashboard</a></div>
      </main>
    </div>
    {selectedPatient && <PatientDetails patient={selectedPatient} onClose={() => setSelectedPatientId(null)} />}
  </div>
}