import { useCallback, useEffect, useState } from 'react'
import { AdminHeader, AdminSidebar, AdminIcon } from './AdminLayout.jsx'
import {
  fetchDoctorAdmin,
  fetchDoctorProfile,
  updateDoctorStatus,
  reviewDoctorApproval,
  updateDoctorDirectoryStatus,
} from '../../api/doctorAdmin.js'
import { apiGet, ApiRequestError } from '../../api/client.js'
import { useAuth } from '../../context/AuthContext.jsx'
import './AdminDoctors.css'

const PAGE_SIZE = 12

function formatDate(val) {
  if (!val) return '—'
  const d = new Date(val)
  if (Number.isNaN(d.getTime())) return '—'
  return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })
}

function formatDateTime(val) {
  if (!val) return '—'
  const d = new Date(val)
  if (Number.isNaN(d.getTime())) return '—'
  return `${d.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })} at ${d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`
}

function StatusBadge({ type, value }) {
  if (!value) return <span className="admin-badge">—</span>
  const v = String(value).toLowerCase()

  if (type === 'approval') {
    const isApp = v === 'approved'
    const isRej = v === 'rejected'
    const label = isApp ? 'Approved' : isRej ? 'Rejected' : 'Pending Review'
    const cls = isApp ? 'approval-approved' : isRej ? 'approval-rejected' : 'approval-pending'
    return (
      <span className={`admin-badge ${cls}`}>
        <span className="admin-badge-dot" />
        {label}
      </span>
    )
  }

  if (type === 'account') {
    const isAct = v === 'active'
    const isSusp = v === 'suspended'
    const label = isAct ? 'Active' : isSusp ? 'Suspended' : 'Inactive'
    const cls = isAct ? 'account-active' : isSusp ? 'account-suspended' : 'account-inactive'
    return (
      <span className={`admin-badge ${cls}`}>
        <span className="admin-badge-dot" />
        {label}
      </span>
    )
  }

  if (type === 'directory') {
    const isAvail = v === 'available'
    const isLeave = v === 'on_leave'
    const label = isAvail ? 'Available' : isLeave ? 'On Leave' : 'Unavailable'
    const cls = isAvail ? 'directory-available' : isLeave ? 'directory-on_leave' : 'directory-unavailable'
    return (
      <span className={`admin-badge ${cls}`}>
        <span className="admin-badge-dot" />
        {label}
      </span>
    )
  }

  return <span className="admin-badge">{v}</span>
}

export default function AdminDoctorDirectory({
  embedded = false,
  forcedApprovalStatus = null,
  onDataLoaded = null,
} = {}) {
  const { isAdmin, isSuperAdmin } = useAuth()
  const [doctors, setDoctors] = useState([])
  const [pagination, setPagination] = useState(null)
  const [selectedDoctor, setSelectedDoctor] = useState(null)
  const [doctorDetail, setDoctorDetail] = useState(null)
  const [loadingDetail, setLoadingDetail] = useState(false)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [notice, setNotice] = useState('')

  // Search, filter, and sort state
  const [search, setSearch] = useState('')
  const [specialtyFilter, setSpecialtyFilter] = useState('')
  const [accountStatusFilter, setAccountStatusFilter] = useState('all')
  const [approvalStatusFilter, setApprovalStatusFilter] = useState(forcedApprovalStatus || 'all')
  const [directoryStatusFilter, setDirectoryStatusFilter] = useState('all')
  const [sortBy, setSortBy] = useState('created_at')
  const [sortOrder, setSortOrder] = useState('desc')
  const [page, setPage] = useState(1)

  // Live dynamic specialties from database
  const [specialties, setSpecialties] = useState([])

  // Modal dialog states
  const [reviewDialog, setReviewDialog] = useState({ open: false, type: 'approve', notes: '', error: '', submitting: false })
  const [statusDialog, setStatusDialog] = useState({ open: false, nextStatus: 'active', submitting: false, error: '' })
  const [directoryDialog, setDirectoryDialog] = useState({ open: false, nextStatus: 'available', submitting: false, error: '' })

  useEffect(() => {
    if (forcedApprovalStatus) {
      setApprovalStatusFilter(forcedApprovalStatus)
      setPage(1)
    }
  }, [forcedApprovalStatus])

  // Load live specialties catalogue
  useEffect(() => {
    let active = true
    async function loadSpecialties() {
      try {
        const list = await apiGet('/api/specialties')
        if (active && Array.isArray(list)) {
          setSpecialties(list)
        }
      } catch {
        // Fall back gracefully
      }
    }
    loadSpecialties()
    return () => { active = false }
  }, [])

  // Load real doctor records from backend
  const loadDoctors = useCallback(async () => {
    setError('')
    setLoading(true)
    try {
      const result = await fetchDoctorAdmin({
        page,
        limit: PAGE_SIZE,
        search: search.trim() || undefined,
        specialty: specialtyFilter || undefined,
        status: accountStatusFilter !== 'all' ? accountStatusFilter : undefined,
        approvalStatus: approvalStatusFilter !== 'all' ? approvalStatusFilter : undefined,
        directoryStatus: directoryStatusFilter !== 'all' ? directoryStatusFilter : undefined,
        sortBy,
        sortOrder,
      })
      setDoctors(result.doctors)
      setPagination(result.pagination)
      if (typeof onDataLoaded === 'function') {
        onDataLoaded(result)
      }
    } catch (err) {
      setError(err instanceof ApiRequestError ? err.message : 'Could not retrieve doctors from the server.')
    } finally {
      setLoading(false)
    }
  }, [page, search, specialtyFilter, accountStatusFilter, approvalStatusFilter, directoryStatusFilter, sortBy, sortOrder, onDataLoaded])

  useEffect(() => {
    loadDoctors()
  }, [loadDoctors])

  // Load comprehensive profile details when a doctor is selected
  const loadDoctorDetail = useCallback(async (doctorId) => {
    if (!doctorId) return
    setLoadingDetail(true)
    try {
      const detail = await fetchDoctorProfile(doctorId)
      setDoctorDetail(detail)
    } catch (err) {
      setError(err instanceof ApiRequestError ? err.message : 'Could not load doctor details.')
    } finally {
      setLoadingDetail(false)
    }
  }, [])

  const handleSelectDoctor = (doc) => {
    setSelectedDoctor(doc)
    setDoctorDetail(null)
    loadDoctorDetail(doc.id)
  }

  const handleCloseDetail = () => {
    setSelectedDoctor(null)
    setDoctorDetail(null)
  }

  // Real review workflow (Approve / Reject)
  const handleOpenReview = (type) => {
    setReviewDialog({
      open: true,
      type,
      notes: (doctorDetail ?? selectedDoctor)?.profile?.approvalNotes || '',
      error: '',
      submitting: false,
    })
  }

  const handleConfirmReview = async () => {
    const target = doctorDetail ?? selectedDoctor
    if (!target) return

    if (reviewDialog.type === 'rejected' && !reviewDialog.notes.trim()) {
      setReviewDialog(d => ({ ...d, error: 'A specific rejection reason or required change is required.' }))
      return
    }

    setReviewDialog(d => ({ ...d, submitting: true, error: '' }))
    try {
      const updated = await reviewDoctorApproval(target.id, {
        approvalStatus: reviewDialog.type,
        approvalNotes: reviewDialog.notes.trim() || null,
      })
      setDoctorDetail(updated)
      setSelectedDoctor(updated)
      setNotice(`Dr. ${target.name} has been successfully ${reviewDialog.type === 'approved' ? 'approved' : 'rejected'}.`)
      setReviewDialog({ open: false, type: 'approve', notes: '', error: '', submitting: false })
      loadDoctors()
    } catch (err) {
      setReviewDialog(d => ({
        ...d,
        submitting: false,
        error: err instanceof ApiRequestError ? err.message : 'Failed to save approval decision.',
      }))
    }
  }

  // Real account status management (Active / Inactive / Suspended)
  const handleOpenStatus = () => {
    const current = (doctorDetail ?? selectedDoctor)?.status || 'active'
    setStatusDialog({
      open: true,
      nextStatus: current === 'active' ? 'inactive' : 'active',
      submitting: false,
      error: '',
    })
  }

  const handleConfirmStatus = async () => {
    const target = doctorDetail ?? selectedDoctor
    if (!target) return

    setStatusDialog(d => ({ ...d, submitting: true, error: '' }))
    try {
      const updated = await updateDoctorStatus(target.id, statusDialog.nextStatus)
      setDoctorDetail(updated)
      setSelectedDoctor(updated)
      setNotice(`Account status for Dr. ${target.name} updated to ${statusDialog.nextStatus}.`)
      setStatusDialog({ open: false, nextStatus: 'active', submitting: false, error: '' })
      loadDoctors()
    } catch (err) {
      setStatusDialog(d => ({
        ...d,
        submitting: false,
        error: err instanceof ApiRequestError ? err.message : 'Failed to update account status.',
      }))
    }
  }

  // Real directory availability management (Available / Unavailable / On leave)
  const handleOpenDirectory = () => {
    const current = (doctorDetail ?? selectedDoctor)?.profile?.directoryStatus || 'available'
    setDirectoryDialog({
      open: true,
      nextStatus: current === 'available' ? 'unavailable' : 'available',
      submitting: false,
      error: '',
    })
  }

  const handleConfirmDirectory = async () => {
    const target = doctorDetail ?? selectedDoctor
    if (!target) return

    setDirectoryDialog(d => ({ ...d, submitting: true, error: '' }))
    try {
      const updated = await updateDoctorDirectoryStatus(target.id, directoryDialog.nextStatus)
      setDoctorDetail(updated)
      setSelectedDoctor(updated)
      setNotice(`Directory status for Dr. ${target.name} updated to ${directoryDialog.nextStatus}.`)
      setDirectoryDialog({ open: false, nextStatus: 'available', submitting: false, error: '' })
      loadDoctors()
    } catch (err) {
      setDirectoryDialog(d => ({
        ...d,
        submitting: false,
        error: err instanceof ApiRequestError ? err.message : 'Failed to update directory status.',
      }))
    }
  }

  // Count active filters
  const activeFilterCount = [
    Boolean(search.trim()),
    Boolean(specialtyFilter),
    accountStatusFilter !== 'all',
    !forcedApprovalStatus && approvalStatusFilter !== 'all',
    directoryStatusFilter !== 'all',
  ].filter(Boolean).length

  const clearAllFilters = () => {
    setSearch('')
    setSpecialtyFilter('')
    setAccountStatusFilter('all')
    if (!forcedApprovalStatus) setApprovalStatusFilter('all')
    setDirectoryStatusFilter('all')
    setSortBy('created_at')
    setSortOrder('desc')
    setPage(1)
  }

  const activeDoc = doctorDetail ?? selectedDoctor
  const totalPages = pagination?.totalPages ?? Math.ceil((pagination?.total ?? 0) / PAGE_SIZE)
  const hasPrev = page > 1
  const hasNext = page < totalPages

  if (!isAdmin && !isSuperAdmin) return null

  const content = (
    <div className="admin-doctors-root">
      {notice && (
        <div className="doctor-action-message" role="status" style={{ margin: 0 }}>
          <span>{notice}</span>
          <button type="button" aria-label="Dismiss notice" onClick={() => setNotice('')}>×</button>
        </div>
      )}

      {error && (
        <div className="doctor-profile-alert is-error" role="alert" style={{ margin: 0 }}>
          <span>{error}</span>
        </div>
      )}

      {/* Filter and search toolbar */}
      <section className="admin-doctors-toolbar" aria-label="Search and filter doctors">
        <div className="admin-doctors-toolbar-main">
          <div className="admin-doctors-search-wrapper">
            <span className="admin-doctors-search-icon" aria-hidden="true">
              <AdminIcon name="search" size={16} />
            </span>
            <input
              className="admin-doctors-search-input"
              type="search"
              placeholder="Search by doctor name, email…"
              value={search}
              onChange={(e) => { setSearch(e.target.value); setPage(1) }}
              aria-label="Search doctors"
            />
            {search && (
              <button
                type="button"
                className="admin-doctors-search-clear"
                onClick={() => { setSearch(''); setPage(1) }}
                aria-label="Clear search"
              >
                ×
              </button>
            )}
          </div>

          <select
            className="admin-doctors-select"
            value={specialtyFilter}
            onChange={(e) => { setSpecialtyFilter(e.target.value); setPage(1) }}
            aria-label="Filter by specialty"
          >
            <option value="">All Specialties</option>
            {specialties.map((s) => (
              <option key={s.id} value={s.name}>{s.name}</option>
            ))}
          </select>

          {!forcedApprovalStatus && (
            <select
              className="admin-doctors-select"
              value={approvalStatusFilter}
              onChange={(e) => { setApprovalStatusFilter(e.target.value); setPage(1) }}
              aria-label="Filter by approval status"
            >
              <option value="all">All Approval States</option>
              <option value="pending">Pending Review</option>
              <option value="approved">Approved</option>
              <option value="rejected">Rejected</option>
            </select>
          )}

          <select
            className="admin-doctors-select"
            value={accountStatusFilter}
            onChange={(e) => { setAccountStatusFilter(e.target.value); setPage(1) }}
            aria-label="Filter by account status"
          >
            <option value="all">All Account States</option>
            <option value="active">Active Accounts</option>
            <option value="inactive">Inactive Accounts</option>
            <option value="suspended">Suspended Accounts</option>
          </select>

          <select
            className="admin-doctors-select"
            value={directoryStatusFilter}
            onChange={(e) => { setDirectoryStatusFilter(e.target.value); setPage(1) }}
            aria-label="Filter by directory status"
          >
            <option value="all">All Directory States</option>
            <option value="available">Available (Public)</option>
            <option value="unavailable">Unavailable</option>
            <option value="on_leave">On Leave</option>
          </select>

          <select
            className="admin-doctors-select"
            value={`${sortBy}-${sortOrder}`}
            onChange={(e) => {
              const [k, ord] = e.target.value.split('-')
              setSortBy(k)
              setSortOrder(ord)
              setPage(1)
            }}
            aria-label="Sort doctors"
          >
            <option value="created_at-desc">Newest Registered</option>
            <option value="created_at-asc">Oldest Registered</option>
            <option value="name-asc">Doctor Name (A–Z)</option>
            <option value="name-desc">Doctor Name (Z–A)</option>
            <option value="status-asc">Account Status</option>
            <option value="approval_status-asc">Approval Status</option>
          </select>

          <div className="admin-doctors-filter-actions">
            {activeFilterCount > 0 && (
              <>
                <span className="admin-doctors-active-pill">
                  {activeFilterCount} {activeFilterCount === 1 ? 'filter' : 'filters'} active
                </span>
                <button
                  type="button"
                  className="admin-doctors-reset-btn"
                  onClick={clearAllFilters}
                >
                  Reset all
                </button>
              </>
            )}
          </div>
        </div>
      </section>

      {/* Main Doctors Table Surface */}
      <section className="admin-doctors-table-card" aria-label="Doctors Directory Table">
        <div className="admin-doctors-table-header-bar">
          <h2 className="admin-doctors-table-title">
            <span>Registered Practitioners</span>
            <span className="admin-doctors-table-count">
              {pagination?.total ?? doctors.length} {pagination?.total === 1 ? 'doctor' : 'doctors'}
            </span>
          </h2>
          <div style={{ display: 'flex', gap: 8, alignItems: 'center' }}>
            <button
              type="button"
              className="admin-doctors-action-btn ghost"
              style={{ height: 32, fontSize: 12 }}
              onClick={loadDoctors}
              title="Refresh list"
            >
              Refresh
            </button>
          </div>
        </div>

        {loading ? (
          <div className="admin-doctors-empty">
            <div className="admin-doctors-empty-icon" aria-hidden="true">
              <AdminIcon name="clock" size={24} />
            </div>
            <h3 className="admin-doctors-empty-title">Loading doctors…</h3>
            <p className="admin-doctors-empty-text">Retrieving live clinical governance records from PostgreSQL.</p>
          </div>
        ) : doctors.length > 0 ? (
          <div className="admin-doctors-table-responsive">
            <table className="admin-doctors-table">
              <thead>
                <tr>
                  <th scope="col">Doctor &amp; Contact</th>
                  <th scope="col">Specialty</th>
                  <th scope="col">Approval Status</th>
                  <th scope="col">Account</th>
                  <th scope="col">Directory</th>
                  <th scope="col">Registered</th>
                  <th scope="col" style={{ textAlign: 'right' }}>Actions</th>
                </tr>
              </thead>
              <tbody>
                {doctors.map((doctor) => {
                  const primarySpec = doctor.specialties?.find(s => s.isPrimary) || doctor.specialties?.[0]
                  const otherSpecs = doctor.specialties?.filter(s => s !== primarySpec) || []
                  const isSelected = selectedDoctor?.id === doctor.id

                  return (
                    <tr
                      key={doctor.id}
                      className={`clickable ${isSelected ? 'selected' : ''}`}
                      onClick={() => handleSelectDoctor(doctor)}
                    >
                      <td>
                        <div className="admin-doctors-identity-cell">
                          <div className="admin-doctors-avatar" aria-hidden="true">
                            {doctor.profile?.photoUrl ? (
                              <img src={doctor.profile.photoUrl} alt="" className="admin-doctors-avatar-img" />
                            ) : (
                              (doctor.name || 'D').charAt(0).toUpperCase()
                            )}
                          </div>
                          <div className="admin-doctors-identity-text">
                            <span className="admin-doctors-name">
                              {doctor.name}
                              {doctor.emailVerified && (
                                <span title="Email verified" style={{ color: '#4a682f', fontSize: 11 }}>✓</span>
                              )}
                            </span>
                            <span className="admin-doctors-email">{doctor.email}</span>
                            {doctor.phone && <span className="admin-doctors-phone">{doctor.phone}</span>}
                          </div>
                        </div>
                      </td>

                      <td>
                        <div className="admin-doctors-spec-cell">
                          {primarySpec ? (
                            <span className="admin-doctors-primary-spec">
                              ★ {primarySpec.name}
                            </span>
                          ) : (
                            <span style={{ color: '#8c9684', fontSize: '12px' }}>Unassigned</span>
                          )}
                          {otherSpecs.length > 0 && (
                            <span className="admin-doctors-more-spec" title={otherSpecs.map(s => s.name).join(', ')}>
                              +{otherSpecs.length}
                            </span>
                          )}
                        </div>
                      </td>

                      <td>
                        <StatusBadge type="approval" value={doctor.profile?.approvalStatus || 'pending'} />
                      </td>

                      <td>
                        <StatusBadge type="account" value={doctor.status} />
                      </td>

                      <td>
                        <StatusBadge type="directory" value={doctor.profile?.directoryStatus || 'available'} />
                      </td>

                      <td style={{ color: '#6d7867', fontSize: '13px' }}>
                        {formatDate(doctor.createdAt)}
                      </td>

                      <td style={{ textAlign: 'right' }}>
                        <button
                          type="button"
                          className="admin-doctors-row-btn"
                          onClick={(e) => {
                            e.stopPropagation()
                            handleSelectDoctor(doctor)
                          }}
                        >
                          Inspect
                        </button>
                      </td>
                    </tr>
                  )
                })}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="admin-doctors-empty">
            <div className="admin-doctors-empty-icon" aria-hidden="true">
              <AdminIcon name="search" size={24} />
            </div>
            <h3 className="admin-doctors-empty-title">No doctors match your criteria</h3>
            <p className="admin-doctors-empty-text">
              {activeFilterCount > 0
                ? 'Try clearing active filters or searching for another doctor name or email.'
                : 'No doctor accounts currently exist in the PostgreSQL database.'}
            </p>
            {activeFilterCount > 0 && (
              <button
                type="button"
                className="admin-doctors-action-btn secondary"
                onClick={clearAllFilters}
              >
                Clear all filters
              </button>
            )}
          </div>
        )}

        {/* Bounded Server Pagination Bar */}
        {pagination && pagination.total > 0 && (
          <div className="admin-doctors-pagination">
            <span>
              Showing Page <strong>{page}</strong> of <strong>{totalPages || 1}</strong> &bull; {pagination.total} records total
            </span>
            <div className="admin-doctors-pagination-btns">
              <button
                type="button"
                className="admin-doctors-pg-btn"
                disabled={!hasPrev || loading}
                onClick={() => setPage(p => Math.max(1, p - 1))}
              >
                &larr; Previous
              </button>
              <button
                type="button"
                className="admin-doctors-pg-btn"
                disabled={!hasNext || loading}
                onClick={() => setPage(p => p + 1)}
              >
                Next &rarr;
              </button>
            </div>
          </div>
        )}
      </section>

      {/* Doctor Profile Inspector (Modern Slide-Over Drawer) */}
      {selectedDoctor && (
        <div
          className="admin-drawer-backdrop"
          onMouseDown={(e) => { if (e.target === e.currentTarget) handleCloseDetail() }}
          role="dialog"
          aria-modal="true"
          aria-labelledby="doctor-drawer-title"
        >
          <div className="admin-drawer-panel">
            <div className="admin-drawer-header">
              <div className="admin-drawer-title-group">
                <div className="admin-drawer-avatar" aria-hidden="true">
                  {activeDoc.profile?.photoUrl ? (
                    <img src={activeDoc.profile.photoUrl} alt="" className="admin-doctors-avatar-img" />
                  ) : (
                    (activeDoc.name || 'D').charAt(0).toUpperCase()
                  )}
                </div>
                <div>
                  <h3 className="admin-drawer-name" id="doctor-drawer-title">
                    {activeDoc.name} {activeDoc.profile?.title ? `(${activeDoc.profile.title})` : ''}
                  </h3>
                  <div className="admin-drawer-sub">
                    <span>{activeDoc.email}</span>
                    {activeDoc.phone && <span>&bull; {activeDoc.phone}</span>}
                  </div>
                </div>
              </div>
              <button
                type="button"
                className="admin-drawer-close-btn"
                onClick={handleCloseDetail}
                aria-label="Close inspector drawer"
              >
                <AdminIcon name="close" size={16} />
              </button>
            </div>

            <div className="admin-drawer-body">
              {loadingDetail ? (
                <div className="admin-doctors-empty">
                  <span>Loading full profile…</span>
                </div>
              ) : (
                <>
                  {/* Status Badges Row */}
                  <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                    <StatusBadge type="approval" value={activeDoc.profile?.approvalStatus || 'pending'} />
                    <StatusBadge type="account" value={activeDoc.status} />
                    <StatusBadge type="directory" value={activeDoc.profile?.directoryStatus || 'available'} />
                  </div>

                  {/* Urgent Attention Callout for Pending Profiles */}
                  {activeDoc.profile?.approvalStatus === 'pending' && (
                    <div className="admin-drawer-callout">
                      <span className="admin-drawer-callout-icon" aria-hidden="true">
                        <AdminIcon name="alert" size={20} />
                      </span>
                      <div className="admin-drawer-callout-text">
                        <h4>Awaiting Administrative Approval</h4>
                        <p>This doctor submitted credentials and is waiting for your review. Approving will make them eligible for public directory bookings.</p>
                        <div className="admin-drawer-callout-actions">
                          <button
                            type="button"
                            className="admin-doctors-action-btn primary"
                            style={{ height: 34, fontSize: 12.5 }}
                            onClick={() => handleOpenReview('approved')}
                          >
                            Approve Profile
                          </button>
                          <button
                            type="button"
                            className="admin-doctors-action-btn secondary"
                            style={{ height: 34, fontSize: 12.5, color: '#b91c1c', borderColor: '#fca5a5' }}
                            onClick={() => handleOpenReview('rejected')}
                          >
                            Reject
                          </button>
                        </div>
                      </div>
                    </div>
                  )}

                  {/* Section 1: Professional Overview */}
                  <div className="admin-drawer-section">
                    <h4 className="admin-drawer-section-title">
                      <AdminIcon name="file" size={14} /> Professional Overview
                    </h4>
                    <div className="admin-drawer-grid">
                      <div className="admin-drawer-field">
                        <span className="admin-drawer-field-label">Professional Title</span>
                        <span className="admin-drawer-field-val">{activeDoc.profile?.title || '—'}</span>
                      </div>
                      <div className="admin-drawer-field">
                        <span className="admin-drawer-field-label">Clinical Experience</span>
                        <span className="admin-drawer-field-val">
                          {activeDoc.profile?.yearsOfExperience != null ? `${activeDoc.profile.yearsOfExperience} years` : '—'}
                        </span>
                      </div>
                      <div className="admin-drawer-field">
                        <span className="admin-drawer-field-label">Consultation Fee</span>
                        <span className="admin-drawer-field-val">
                          {activeDoc.profile?.consultationFee != null ? `$${activeDoc.profile.consultationFee}` : '—'}
                        </span>
                      </div>
                      <div className="admin-drawer-field">
                        <span className="admin-drawer-field-label">Languages</span>
                        <span className="admin-drawer-field-val">
                          {activeDoc.profile?.languages?.length ? activeDoc.profile.languages.join(', ') : '—'}
                        </span>
                      </div>
                      <div className="admin-drawer-field">
                        <span className="admin-drawer-field-label">Practice Location</span>
                        <span className="admin-drawer-field-val">{activeDoc.profile?.practiceLocation || '—'}</span>
                      </div>
                      <div className="admin-drawer-field">
                        <span className="admin-drawer-field-label">Primary Clinic</span>
                        <span className="admin-drawer-field-val">{activeDoc.profile?.clinicName || '—'}</span>
                      </div>
                      <div className="admin-drawer-field">
                        <span className="admin-drawer-field-label">Email Verified</span>
                        <span className="admin-drawer-field-val">{activeDoc.emailVerified ? 'Yes (Verified)' : 'No (Pending)'}</span>
                      </div>
                      <div className="admin-drawer-field">
                        <span className="admin-drawer-field-label">Registration Date</span>
                        <span className="admin-drawer-field-val">{formatDate(activeDoc.createdAt)}</span>
                      </div>
                      {activeDoc.profile?.bio && (
                        <div className="admin-drawer-field full">
                          <span className="admin-drawer-field-label">Clinical Biography</span>
                          <div className="admin-drawer-field-val bio">{activeDoc.profile.bio}</div>
                        </div>
                      )}
                    </div>
                  </div>

                  {/* Section 2: Specialties & Clinical Scope */}
                  <div className="admin-drawer-section">
                    <h4 className="admin-drawer-section-title">
                      <AdminIcon name="shield" size={14} /> Specialties &amp; Scope
                    </h4>
                    <div style={{ display: 'flex', gap: 8, flexWrap: 'wrap' }}>
                      {activeDoc.specialties?.length ? (
                        activeDoc.specialties.map(spec => (
                          <span
                            key={spec.id}
                            className="admin-badge"
                            style={{
                              background: spec.isPrimary ? '#eff6ea' : '#f1f4ec',
                              color: spec.isPrimary ? '#2b4d18' : '#55614f',
                              border: spec.isPrimary ? '1px solid #9cb885' : '1px solid #dce4d6',
                              padding: '5px 12px',
                            }}
                          >
                            {spec.isPrimary && '★ '}
                            {spec.name}
                            {spec.isPrimary && ' (Primary)'}
                          </span>
                        ))
                      ) : (
                        <span style={{ color: '#8c9684', fontSize: '13px' }}>No specialty records currently associated.</span>
                      )}
                    </div>
                  </div>

                  {/* Section 3: Credentials & Qualifications */}
                  <div className="admin-drawer-section">
                    <h4 className="admin-drawer-section-title">
                      <AdminIcon name="check" size={14} /> Qualifications &amp; Education
                    </h4>
                    <div className="admin-drawer-grid">
                      <div className="admin-drawer-field full">
                        <span className="admin-drawer-field-label">Medical Qualifications / Board Certifications</span>
                        <span className="admin-drawer-field-val">{activeDoc.profile?.qualifications || 'No qualifications submitted.'}</span>
                      </div>
                      <div className="admin-drawer-field full">
                        <span className="admin-drawer-field-label">Education &amp; Training History</span>
                        <span className="admin-drawer-field-val">{activeDoc.profile?.educationHistory || 'No education records submitted.'}</span>
                      </div>
                    </div>
                  </div>

                  {/* Section 4: Onboarding & Invitation Record */}
                  {activeDoc.invitation && (
                    <div className="admin-drawer-section">
                      <h4 className="admin-drawer-section-title">
                        <AdminIcon name="users" size={14} /> Invitation &amp; Onboarding Record
                      </h4>
                      <div className="admin-drawer-grid">
                        <div className="admin-drawer-field">
                          <span className="admin-drawer-field-label">Invited By Administrator</span>
                          <span className="admin-drawer-field-val">{activeDoc.invitation.invitedByEmail || '—'}</span>
                        </div>
                        <div className="admin-drawer-field">
                          <span className="admin-drawer-field-label">Invitation Dispatched</span>
                          <span className="admin-drawer-field-val">{formatDateTime(activeDoc.invitation.invitedAt)}</span>
                        </div>
                        <div className="admin-drawer-field full">
                          <span className="admin-drawer-field-label">Invitation Accepted</span>
                          <span className="admin-drawer-field-val">{formatDateTime(activeDoc.invitation.acceptedAt)}</span>
                        </div>
                      </div>
                    </div>
                  )}

                  {/* Section 5: Governance & Audit History */}
                  <div className="admin-drawer-section">
                    <h4 className="admin-drawer-section-title">
                      <AdminIcon name="clock" size={14} /> Administrative Decision History
                    </h4>
                    <div className="admin-drawer-grid">
                      <div className="admin-drawer-field">
                        <span className="admin-drawer-field-label">Current Approval Status</span>
                        <span className="admin-drawer-field-val">
                          <StatusBadge type="approval" value={activeDoc.profile?.approvalStatus || 'pending'} />
                        </span>
                      </div>
                      <div className="admin-drawer-field">
                        <span className="admin-drawer-field-label">Decision Timestamp</span>
                        <span className="admin-drawer-field-val">{formatDateTime(activeDoc.profile?.approvedAt)}</span>
                      </div>
                      <div className="admin-drawer-field">
                        <span className="admin-drawer-field-label">Reviewing Admin ID</span>
                        <span className="admin-drawer-field-val">{activeDoc.profile?.approvedByUserId || '—'}</span>
                      </div>
                      <div className="admin-drawer-field full">
                        <span className="admin-drawer-field-label">Administrative Notes &amp; Feedback</span>
                        <span className="admin-drawer-field-val" style={{ fontStyle: activeDoc.profile?.approvalNotes ? 'normal' : 'italic' }}>
                          {activeDoc.profile?.approvalNotes || 'No administrative notes recorded.'}
                        </span>
                      </div>
                    </div>
                  </div>
                </>
              )}
            </div>

            {/* Sticky Drawer Footer Actions */}
            <div className="admin-drawer-footer">
              <button
                type="button"
                className="admin-doctors-action-btn primary"
                onClick={() => handleOpenReview('approved')}
              >
                {activeDoc.profile?.approvalStatus === 'approved' ? 'Update Approval Notes' : 'Approve Profile'}
              </button>
              <button
                type="button"
                className="admin-doctors-action-btn secondary"
                style={{ color: '#b91c1c' }}
                onClick={() => handleOpenReview('rejected')}
              >
                Reject Profile
              </button>
              <button
                type="button"
                className="admin-doctors-action-btn secondary"
                onClick={handleOpenStatus}
              >
                Account: {activeDoc.status}
              </button>
              <button
                type="button"
                className="admin-doctors-action-btn secondary"
                onClick={handleOpenDirectory}
              >
                Visibility: {activeDoc.profile?.directoryStatus || 'available'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Review Dialog Modal (Approve / Reject) */}
      {reviewDialog.open && (
        <div
          className="admin-modal-backdrop"
          onMouseDown={(e) => { if (e.target === e.currentTarget && !reviewDialog.submitting) setReviewDialog(d => ({ ...d, open: false })) }}
          role="dialog"
          aria-modal="true"
        >
          <div className="admin-modal-card">
            <div className="admin-modal-head">
              <div className={`admin-modal-icon-badge ${reviewDialog.type === 'approved' ? 'green' : 'red'}`} aria-hidden="true">
                <AdminIcon name={reviewDialog.type === 'approved' ? 'check' : 'alert'} size={22} />
              </div>
              <div>
                <h3 className="admin-modal-title">
                  {reviewDialog.type === 'approved' ? `Approve Dr. ${activeDoc?.name}?` : `Reject Dr. ${activeDoc?.name}?`}
                </h3>
                <p className="admin-modal-desc">
                  {reviewDialog.type === 'approved'
                    ? 'Records credential approval in PostgreSQL and security audit logs. This doctor will become eligible for public directory booking when their account is active.'
                    : 'Records rejection in PostgreSQL and security audit logs. Please document specific feedback so the practitioner knows what items to correct.'}
                </p>
              </div>
            </div>

            <div className="admin-modal-body">
              <label style={{ display: 'flex', flexDirection: 'column', gap: 6, fontSize: 13, fontWeight: 600, color: '#313d2c' }}>
                {reviewDialog.type === 'approved' ? 'Review notes (optional)' : 'Reason for rejection (required)'}
                <textarea
                  className="admin-modal-textarea"
                  value={reviewDialog.notes}
                  onChange={(e) => setReviewDialog(d => ({ ...d, notes: e.target.value, error: '' }))}
                  placeholder={
                    reviewDialog.type === 'approved'
                      ? 'e.g. Verified license against state medical registry. Board certifications confirmed.'
                      : 'e.g. License document expired or credential verification authority unreachable.'
                  }
                  disabled={reviewDialog.submitting}
                />
              </label>

              {reviewDialog.error && (
                <div className="admin-modal-error" role="alert">{reviewDialog.error}</div>
              )}
            </div>

            <div className="admin-modal-actions">
              <button
                type="button"
                className="admin-doctors-action-btn secondary"
                disabled={reviewDialog.submitting}
                onClick={() => setReviewDialog(d => ({ ...d, open: false }))}
              >
                Cancel
              </button>
              <button
                type="button"
                className={`admin-doctors-action-btn ${reviewDialog.type === 'approved' ? 'primary' : 'secondary'}`}
                style={reviewDialog.type === 'rejected' ? { background: '#dc2626', color: '#fff', borderColor: '#b91c1c' } : undefined}
                disabled={reviewDialog.submitting}
                onClick={handleConfirmReview}
              >
                {reviewDialog.submitting ? 'Saving to Database…' : reviewDialog.type === 'approved' ? 'Confirm Approval' : 'Confirm Rejection'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Account Status Modal (Active / Inactive / Suspended) */}
      {statusDialog.open && (
        <div
          className="admin-modal-backdrop"
          onMouseDown={(e) => { if (e.target === e.currentTarget && !statusDialog.submitting) setStatusDialog(d => ({ ...d, open: false })) }}
          role="dialog"
          aria-modal="true"
        >
          <div className="admin-modal-card">
            <div className="admin-modal-head">
              <div className="admin-modal-icon-badge amber" aria-hidden="true">
                <AdminIcon name="shield" size={22} />
              </div>
              <div>
                <h3 className="admin-modal-title">Change Account Status</h3>
                <p className="admin-modal-desc">
                  Update sign-in and platform authorization for Dr. {activeDoc?.name}.
                </p>
              </div>
            </div>

            <div className="admin-modal-body">
              <label style={{ display: 'flex', flexDirection: 'column', gap: 6, fontSize: 13, fontWeight: 600, color: '#313d2c' }}>
                Account State
                <select
                  className="admin-doctors-select"
                  value={statusDialog.nextStatus}
                  onChange={(e) => setStatusDialog(d => ({ ...d, nextStatus: e.target.value }))}
                  disabled={statusDialog.submitting}
                >
                  <option value="active">Active (Full access permitted)</option>
                  <option value="inactive">Inactive (Access temporarily disabled)</option>
                  <option value="suspended">Suspended (Access blocked)</option>
                </select>
              </label>

              {statusDialog.error && (
                <div className="admin-modal-error" role="alert">{statusDialog.error}</div>
              )}
            </div>

            <div className="admin-modal-actions">
              <button
                type="button"
                className="admin-doctors-action-btn secondary"
                disabled={statusDialog.submitting}
                onClick={() => setStatusDialog(d => ({ ...d, open: false }))}
              >
                Cancel
              </button>
              <button
                type="button"
                className="admin-doctors-action-btn primary"
                disabled={statusDialog.submitting}
                onClick={handleConfirmStatus}
              >
                {statusDialog.submitting ? 'Updating…' : 'Save Account Status'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Directory Status Modal (Available / Unavailable / On leave) */}
      {directoryDialog.open && (
        <div
          className="admin-modal-backdrop"
          onMouseDown={(e) => { if (e.target === e.currentTarget && !directoryDialog.submitting) setDirectoryDialog(d => ({ ...d, open: false })) }}
          role="dialog"
          aria-modal="true"
        >
          <div className="admin-modal-card">
            <div className="admin-modal-head">
              <div className="admin-modal-icon-badge blue" aria-hidden="true">
                <AdminIcon name="grid" size={22} />
              </div>
              <div>
                <h3 className="admin-modal-title">Change Directory Visibility</h3>
                <p className="admin-modal-desc">
                  Controls whether Dr. {activeDoc?.name} appears in public patient searches and directory listings.
                </p>
              </div>
            </div>

            <div className="admin-modal-body">
              <label style={{ display: 'flex', flexDirection: 'column', gap: 6, fontSize: 13, fontWeight: 600, color: '#313d2c' }}>
                Directory Visibility
                <select
                  className="admin-doctors-select"
                  value={directoryDialog.nextStatus}
                  onChange={(e) => setDirectoryDialog(d => ({ ...d, nextStatus: e.target.value }))}
                  disabled={directoryDialog.submitting}
                >
                  <option value="available">Available (Publicly bookable)</option>
                  <option value="unavailable">Unavailable (Hidden from search)</option>
                  <option value="on_leave">On Leave (Marked away)</option>
                </select>
              </label>

              <p style={{ fontSize: 12, color: '#6d7867', margin: 0, lineHeight: 1.45 }}>
                Note: Patients can only book appointments with this doctor if their professional profile is also approved and their account is active.
              </p>

              {directoryDialog.error && (
                <div className="admin-modal-error" role="alert">{directoryDialog.error}</div>
              )}
            </div>

            <div className="admin-modal-actions">
              <button
                type="button"
                className="admin-doctors-action-btn secondary"
                disabled={directoryDialog.submitting}
                onClick={() => setDirectoryDialog(d => ({ ...d, open: false }))}
              >
                Cancel
              </button>
              <button
                type="button"
                className="admin-doctors-action-btn primary"
                disabled={directoryDialog.submitting}
                onClick={handleConfirmDirectory}
              >
                {directoryDialog.submitting ? 'Updating…' : 'Save Directory Status'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  )

  if (embedded) {
    return content
  }

  return (
    <div className="patient-dashboard admin-dashboard" id="admin-doctors">
      <AdminHeader />
      <div className="patient-dashboard-shell">
        <AdminSidebar activeSection="doctors" />
        <main className="patient-dashboard-main admin-dashboard-main">
          {content}
        </main>
      </div>
    </div>
  )
}
