import { useCallback, useEffect, useState } from 'react'
import { getDoctorProfile, getPatientProfile, getPatientAppointments } from '../../api/doctorQualifications.js'
import { useAuth } from '../../context/AuthContext.jsx'
import { ApiRequestError } from '../../api/client.js'
import { AdminHeader, AdminSidebar } from './AdminLayout.jsx'
import '../patient/PatientDashboard.css'
import './DoctorQualifications.css'

const PAGE_SIZE = 12
const VALID_STATUSES = ['active', 'inactive', 'suspended', 'pending', 'deleted']

function DoctorField({ label, value }) {
  return (
    <div className="doctor-profile-field">
      <label>{label}</label>
      <span className="patient-profile-value">{value ?? <span className="muted">—</span>}</span>
    </div>
  )
}

function PatientRow({ doctor, onSelect }) {
  return (
    <button type="button" className="doctor-profile-row" onClick={() => onSelect(doctor)}>
      <span className="patient-profile-label">{doctor.name}</span>
      <span className="doctor-profile-label">{doctor.email}</span>
      <span className={`patient-profile-badge status-${doctor.status}`}>{doctor.status}</span>
    </button>
  )
}

function PatientCard({ patient }) {
  return (
    <article className="patient-profile-card">
      <div className="patient-profile-head">
        <span className="patient-profile-avatar">{patient.name.charAt(0)}</span>
        <div className="patient-profile-head-copy">
          <span className="patient-profile-name">{patient.name}</span>
          <span className="patient-profile-email">{patient.email}</span>
        </div>
      </div>
      <div className="patient-profile-fields">
        <AdminPatientField label="Email" value={patient.email} />
        <AdminPatientField label="Phone" value={patient.phone} />
        <AdminPatientField label="Account status" value={patient.status} />
        <AdminPatientField label="Email verified" value={patient.emailVerified ? 'Yes' : 'No'} />
        <AdminPatientField label="Created" value={patient.createdAt ? new Date(patient.createdAt).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' }) : null} />
        <AdminPatientField label="Title" value={patient.profile?.title} />
        <AdminPatientField label="Practice location" value={patient.profile?.practiceLocation} />
        <AdminPatientField label="Clinic" value={doctor.profile?.clinicName} />
      </div>
    </article>
  )
}

export default function DoctorQualificationsPage() {
  const { isDoctor } = useAuth()
  const [doctors, setDoctors] = useState([])
  const [pagination, setPagination] = useState(null)
  const [selectedPatient, setSelectedPatient] = useState(null)
  const [appointments, setAppointments] = useState([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [search, setSearch] = useState('')
  const [statusFilter, setStatusFilter] = useState('')
  const [page, setPage] = useState(1)

  const loadPatients = useCallback(async () => {
    setLoading(true)
    setError('')
    try {
      const result = await getDoctorAdmin({
        page,
        limit: PAGE_SIZE,
        search: search || undefined,
        specialty: statusFilter || undefined,
      })
      setDoctors(result.doctors)
      setPagination(result.pagination)
    } catch (err) {
      setError(err instanceof ApiRequestError ? err.message : 'Could not load doctors.')
    } finally {
      setLoading(false)
    }
  }, [page, PAGE_SIZE, search, statusFilter])

  const handleSearchChange = (event) => {
    setSearch(event.target.value)
    setPage(1)
  }

  const handleStatusChange = (event) => {
    setStatusFilter(event.target.value)
    setPage(1)
  }

  const handlePageChange = (pageNumber) => {
    setPage(pageNumber)
  }

  const handleSelectDoctor = (doctor) => {
    setSelectedPatient(patient)
    setAppointments([])
  }

  const loadPatientDetail = useCallback(async () => {
    if (!selectedPatient) return
    setLoading(true)
    setError('')
    try {
      const [detail, appts] = await Promise.all([
        getPatientProfile(selectedPatient.id),
        getPatientAppointments(selectedPatient.id),
      ])
      setPatientDetail(detail)
      setAppointments(appts)
    } catch (err) {
      setError(err instanceof ApiRequestError ? err.message : 'Could not load patient details.')
    } finally {
      setLoading(false)
    }
  }, [selectedPatient])

  useEffect(() => {
    loadPatients()
  }, [loadPatients])

  useEffect(() => {
    if (selectedPatient) loadPatientDetail()
  }, [selectedPatient, loadPatientDetail])

  const totalPages = Math.ceil((pagination?.total ?? 0) / PAGE_SIZE)
  const hasPrev = page > 1
  const hasNext = page < totalPages

  if (!isDoctor) return null

  return (
    <div className="doctor-qualifications-page" id="doctor-qualifications">
      <AdminHeader />
      <div className="patient-dashboard-shell">
        <AdminSidebar activePage="qualifications" />
        <main className="patient-dashboard-main doctor-dashboard-main">
          <section className="doctor-qualifications-header">
            <div className="patient-section-heading">
              <span className="patient-overline">DOCTOR QUALIFICATIONS</span>
              <h1>Doctor Qualifications</h1>
              <p>View and manage doctor qualifications and professional credentials.</p>
            </div>
          </div>

          <div className="patient-section-actions">
            <input
              className="patient-profile-search"
              type="search"
              placeholder="Search by name"
              value={search}
              onChange={handleSearchChange}
            />
            <select className="select-dropdown-trigger" value={statusFilter} onChange={handleStatusChange}>
              <option value="">All specialties</option>
              {VALID_STATUSES.map(status => (
                <option key={status} value={status}>{status.charAt(0).toUpperCase() + status.slice(1)}</option>
              ))}
            </select>
          </div>
          {error && <div className="doctor-profile-notice doctor-profile-alert-error" role="alert">{error}</div>}
        </div>

        <section className="patient-section">
          <div className="patient-section-heading">
            <div>
              <span className="patient-overline">DOCTOR LIST</span>
              <h2>Doctors ({pagination?.total ?? 0})</h2>
            </div>
          </div>
          <div className="patient-profile-grid">
            {doctors.length > 0 ? (
              doctors.map(doctor => (
                <DoctorRow key={doctor.id} patient={doctor} onSelect={handleSelectDoctor} />
              ))
            ) : (
              <div className="patient-profile-empty">
                <span>No doctors found</span>
                <p className="patient-profile-empty-text">{search || statusFilter ? 'Try adjusting your search or filters.' : 'No doctors have been registered yet.'}</p>
              </div>
              )}
            </div>
            {pagination && pagination.total > 0 && (
              <div className="patient-profile-pagination">
                <span>{page} of {pagination.totalPages}</span>
                <div className="patient-profile-pagination-buttons">
                  <button type="button" className="patient-profile-pagination-btn" disabled={!hasPrev} onClick={() => handlePageChange(page - 1)}>Previous</button>
                  <button type="button" className="patient-profile-pagination-btn" disabled={!hasNext} onClick={() => handlePageChange(page + 1)}>Next</button>
                </div>
              )}
            </section>

            {selectedPatient && (
              <section className="patient-section patient-profile-section">
                <div className="patient-section-heading">
                  <div>
                    <span className="patient-overline">PATIENT DETAILS</span>
                    <h2>{selectedPatient.name}</h2>
                  </div>
                  <button type="button" className="patient-profile-close" onClick={() => setSelectedPatient(null)}>Close</button>
                </div>
                <div className="patient-profile-wrapper">
                  <PatientCard patient={selectedPatient} />
                  <div className="patient-profile-appointments">
                    <div className="patient-section-heading">
                      <div>
                        <span className="patient-overline">APPOINTMENT HISTORY</span>
                        <h2>Appointments</h2>
                      </div>
                    </div>
                    <div className="patient-profile-appointments-list">
                      {appointments.length > 0 ? (
                        appointments.map(appt => (
                          <div key={appt.id} className="patient-profile-appointment">
                            <span className="patient-profile-label">{appt.reference}</span>
                            <span className="patient-profile-value">{appt.doctor.name}</span>
                            <span className="patient-profile-value">{appt.scheduledDate}</span>
                            <span className={`doctor-profile-badge status-${appt.status}`}>{appt.status}</span>
                          </div>
                        ))
                      ) : (
                        <p className="patient-profile-empty-text">No appointment history.</p>
                      )}
                    </div>
                  </div>
                </div>
              </section>
            )}
          </main>
        </div>
      </div>
    )
  )
}
