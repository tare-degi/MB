import { useCallback, useEffect, useState } from 'react'
import { getAdminPatients, getPatientProfile, getPatientAppointments } from '../../api/adminPatients.js'
import { useAuth } from '../../context/AuthContext.jsx'
import { ApiRequestError } from '../../api/client.js'
import { AdminHeader, AdminSidebar } from './AdminLayout.jsx'
import '../patient/PatientDashboard.css'
import './AdminUsers.css'

const PAGE_SIZE = 12
const VALID_STATUSES = ['active', 'inactive', 'suspended', 'pending', 'deleted']

function AdminUserField({ label, value }) {
  return (
    <div className="patient-profile-field">
      <label>{label}</label>
      <span className="patient-profile-value">{value ?? <span className="muted">—</span>}</span>
    </div>
  )
}

function UserRow({ user, onSelect }) {
  const displayName = user.name || [user.firstName, user.lastName].filter(Boolean).join(' ') || user.email
  return (
    <button type="button" className="doctor-profile-row" onClick={() => onSelect(user)}>
      <span className="patient-profile-label">{displayName}</span>
      <span className="patient-profile-label">{user.email}</span>
      <span className={`patient-profile-badge status-${user.status}`}>{user.status}</span>
    </button>
  )
}

function UserCard({ user }) {
  const displayName = user.name || [user.firstName, user.lastName].filter(Boolean).join(' ') || user.email
  return (
    <article className="patient-profile-card">
      <div className="patient-profile-head">
        <span className="patient-profile-avatar">{(displayName || 'U').charAt(0).toUpperCase()}</span>
        <div className="patient-profile-head-copy">
          <span className="patient-profile-name">{displayName}</span>
          <span className="patient-profile-email">{user.email}</span>
        </div>
      </div>
      <div className="patient-profile-fields">
        <AdminUserField label="Email" value={user.email} />
        <AdminUserField label="Phone" value={user.phone} />
        <AdminUserField label="Account status" value={user.status} />
        <AdminUserField label="Email verified" value={user.emailVerified ? 'Yes' : 'No'} />
        <AdminUserField
          label="Created"
          value={user.createdAt ? new Date(user.createdAt).toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' }) : null}
        />
        {user.dateOfBirth && <AdminUserField label="Date of birth" value={user.dateOfBirth} />}
        {user.gender && <AdminUserField label="Gender" value={user.gender} />}
        {user.address && <AdminUserField label="Address" value={user.address} />}
      </div>
    </article>
  )
}

export default function AdminUsers() {
  const { isAdmin, isSuperAdmin } = useAuth()
  const [users, setUsers] = useState([])
  const [pagination, setPagination] = useState(null)
  const [selectedUser, setSelectedUser] = useState(null)
  const [userDetail, setUserDetail] = useState(null)
  const [appointments, setAppointments] = useState([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [search, setSearch] = useState('')
  const [statusFilter, setStatusFilter] = useState('')
  const [page, setPage] = useState(1)

  const loadUsers = useCallback(async () => {
    setError('')
    try {
      const result = await getAdminPatients({
        page,
        limit: PAGE_SIZE,
        search: search || undefined,
        status: statusFilter || undefined,
      })
      setUsers(result.patients)
      setPagination(result.pagination)
    } catch (err) {
      if (err instanceof ApiRequestError && (err.status === 404 || err.status === 503)) {
        setError('User management API is currently offline on this server. User directory data will become available when the patient admin service is enabled in Phase 2.')
      } else if (err instanceof ApiRequestError) {
        setError(err.message)
      } else {
        setError('Could not load user accounts.')
      }
    } finally {
      setLoading(false)
    }
  }, [page, search, statusFilter])

  const handleSearchChange = (event) => {
    setSearch(event.target.value)
    setPage(1)
  }

  const handleStatusChange = (event) => {
    setStatusFilter(event.target.value)
    setPage(1)
  }

  const handlePageChange = (pageNumber) => {
    setLoading(true)
    setPage(pageNumber)
  }

  const handleSelectUser = (user) => {
    setSelectedUser(user)
    setUserDetail(null)
    setAppointments([])
  }

  const loadUserDetail = useCallback(async () => {
    if (!selectedUser?.id) return
    setError('')
    try {
      const [detail, appts] = await Promise.all([
        getPatientProfile(selectedUser.id),
        getPatientAppointments(selectedUser.id),
      ])
      setUserDetail(detail)
      setAppointments(appts?.appointments || appts || [])
    } catch (err) {
      setError(err instanceof ApiRequestError ? err.message : 'Could not load user details.')
    } finally {
      setLoading(false)
    }
  }, [selectedUser])

  useEffect(() => {
    loadUsers()
  }, [loadUsers])

  useEffect(() => {
    if (selectedUser) loadUserDetail()
  }, [selectedUser, loadUserDetail])

  const totalPages = Math.ceil((pagination?.total ?? 0) / PAGE_SIZE)
  const hasPrev = page > 1
  const hasNext = page < totalPages

  if (!isAdmin && !isSuperAdmin) return null

  return (
    <div className="patient-dashboard admin-dashboard" id="admin-users">
      <AdminHeader />
      <div className="patient-dashboard-shell">
        <AdminSidebar activeSection="users" />
        <main className="patient-dashboard-main admin-dashboard-main">
          <div className="patient-dashboard-heading">
            <div>
              <span className="patient-overline">ADMIN · MANAGE</span>
              <h1>User Management</h1>
              <p>View registered accounts, profile details, and account status.</p>
            </div>
            <div className="patient-section-actions">
              <input
                className="patient-profile-search"
                type="search"
                placeholder="Search by name or email"
                value={search}
                onChange={handleSearchChange}
              />
              <select className="select-dropdown-trigger" value={statusFilter} onChange={handleStatusChange}>
                <option value="">All account statuses</option>
                {VALID_STATUSES.map(status => (
                  <option key={status} value={status}>{status.charAt(0).toUpperCase() + status.slice(1)}</option>
                ))}
              </select>
            </div>
          </div>

          {error && <div className="doctor-profile-alert doctor-profile-alert-error" role="alert">{error}</div>}

          {loading && (
            <div className="patient-profile-empty">
              <span>Loading user accounts…</span>
            </div>
          )}

          {!loading && (
            <>
              <section className="patient-section">
            <div className="patient-section-heading">
              <div>
                <span className="patient-overline">USER DIRECTORY</span>
                <h2>Accounts ({pagination?.total ?? users.length})</h2>
              </div>
            </div>
            <div className="patient-profile-grid">
              {users.length > 0 ? (
                users.map(user => (
                  <UserRow key={user.id} user={user} onSelect={handleSelectUser} />
                ))
              ) : (
                <div className="patient-profile-empty">
                  <span>No users found</span>
                  <p className="patient-profile-empty-text">
                    {search || statusFilter ? 'Try adjusting your search or filters.' : 'No user accounts available.'}
                  </p>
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
              </div>
            )}
          </section>

          {selectedUser && (
            <section className="patient-section patient-profile-section">
              <div className="patient-section-heading">
                <div>
                  <span className="patient-overline">USER DETAILS</span>
                  <h2>{selectedUser.name || [selectedUser.firstName, selectedUser.lastName].filter(Boolean).join(' ') || selectedUser.email}</h2>
                </div>
                <button type="button" className="patient-profile-close" onClick={() => setSelectedUser(null)}>Close</button>
              </div>
              <div className="patient-profile-wrapper">
                <UserCard user={userDetail ?? selectedUser} />
                {appointments.length > 0 && (
                  <div className="patient-profile-appointments">
                    <div className="patient-section-heading">
                      <div>
                        <span className="patient-overline">APPOINTMENT HISTORY</span>
                        <h2>Appointments</h2>
                      </div>
                    </div>
                    <div className="patient-profile-appointments-list">
                      {appointments.map(appt => (
                        <div key={appt.id} className="patient-profile-appointment">
                          <span className="patient-profile-label">{appt.reference}</span>
                          <span className="patient-profile-value">{appt.doctorName || appt.doctor?.name || 'Doctor'}</span>
                          <span className="patient-profile-value">{appt.scheduledDate}</span>
                          <span className={`patient-profile-badge status-${appt.status}`}>{appt.status}</span>
                        </div>
                      ))}
                    </div>
                  </div>
                )}
              </div>
            </section>
          )}
          </>)}
        </main>
      </div>
    </div>
  )
}
