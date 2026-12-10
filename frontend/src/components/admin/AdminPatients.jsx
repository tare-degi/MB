import { useCallback, useEffect, useRef, useState } from 'react'
import { AdminHeader, AdminIcon, AdminSidebar } from './AdminLayout.jsx'
import {
  getAdminPatients,
  getAdminPatientStats,
  getPatientProfile,
  getPatientAppointments,
  updatePatientStatus,
} from '../../api/adminPatients.js'
import { ApiRequestError } from '../../api/client.js'
import AdminClinicRegistrationsPanel from './AdminClinicRegistrationsPanel.jsx'
import './AdminPatients.css'

const PAGE_SIZE = 15

/* ---------- utilities ---------------------------------------------------- */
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

function initialsOf(name = '') {
  const parts = name.trim().split(/\s+/).filter(Boolean)
  return parts.slice(0, 2).map(p => p[0]).join('').toUpperCase() || 'PT'
}

function capitalize(str) {
  if (!str) return ''
  return str.charAt(0).toUpperCase() + str.slice(1).toLowerCase()
}

/* ---------- SVG icons inline --------------------------------------------- */
function IconPersonFill({ size = 20 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
      <path d="M12 12a5 5 0 1 0 0-10 5 5 0 0 0 0 10Zm0 2c-5.33 0-8 2.67-8 4v2h16v-2c0-1.33-2.67-4-8-4Z" />
    </svg>
  )
}
function IconShieldCheck({ size = 20 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.7} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M12 3 5 6v6c0 4 3 7 7 9 4-2 7-5 7-9V6l-7-3Z" />
      <path d="m9 12 2 2 4-4" />
    </svg>
  )
}
function IconUserCheck({ size = 20 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.7} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M16 11a4 4 0 1 0-8 0 4 4 0 0 0 8 0ZM3 20c0-3 3-5 7-5" />
      <path d="m17 17 2 2 4-4" />
    </svg>
  )
}
function IconUserX({ size = 20 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.7} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M16 11a4 4 0 1 0-8 0 4 4 0 0 0 8 0ZM3 20c0-3 3-5 7-5" />
      <path d="m17 17 4 4M21 17l-4 4" />
    </svg>
  )
}
function IconCalendar({ size = 20 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.7} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <rect x="3" y="4" width="18" height="18" rx="2" />
      <path d="M16 2v4M8 2v4M3 10h18" />
    </svg>
  )
}
function IconMail({ size = 20 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.7} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <rect x="2" y="4" width="20" height="16" rx="2" />
      <path d="m2 7 10 7L22 7" />
    </svg>
  )
}
function IconPhone({ size = 20 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.7} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M6.6 10.8c1.4 2.8 3.8 5.1 6.6 6.6l2.2-2.2c.3-.3.7-.4 1-.2 1.1.4 2.3.6 3.6.6.6 0 1 .4 1 1V20c0 .6-.4 1-1 1-9.4 0-17-7.6-17-17 0-.6.4-1 1-1h3.5c.6 0 1 .4 1 1 0 1.3.2 2.5.6 3.6.1.3 0 .7-.2 1L6.6 10.8Z" />
    </svg>
  )
}
function IconInfo({ size = 20 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.7} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <circle cx="12" cy="12" r="10" />
      <path d="M12 16v-4M12 8h.01" />
    </svg>
  )
}
function IconMapPin({ size = 20 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.7} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M20 10c0 6-8 13-8 13S4 16 4 10a8 8 0 1 1 16 0Z" />
      <circle cx="12" cy="10" r="3" />
    </svg>
  )
}
function IconChevronLeft({ size = 16 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M15 18l-6-6 6-6" />
    </svg>
  )
}
function IconChevronRight({ size = 16 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M9 18l6-6-6-6" />
    </svg>
  )
}
function IconCheckCircle({ size = 14 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <circle cx="12" cy="12" r="10" />
      <path d="m9 12 2 2 4-4" />
    </svg>
  )
}
function IconMinusCircle({ size = 14 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <circle cx="12" cy="12" r="10" />
      <path d="M8 12h8" />
    </svg>
  )
}
function IconAlertTriangle({ size = 14 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M12 4 2.5 20h19L12 4Z" />
      <path d="M12 10v4M12 17h.01" />
    </svg>
  )
}
function IconUserGroup({ size = 20 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.7} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <circle cx="9" cy="8" r="4" />
      <path d="M3 21v-2a6 6 0 0 1 12 0v2M16 4.5a4 4 0 0 1 0 7.5M18 15a5 5 0 0 1 3 4.5V21" />
    </svg>
  )
}
function IconStar({ size = 20 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.7} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <polygon points="12 2 15.09 8.26 22 9.27 17 14.14 18.18 21.02 12 17.77 5.82 21.02 7 14.14 2 9.27 8.91 8.26 12 2" />
    </svg>
  )
}
function IconRefresh({ size = 16 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M23 4v6h-6M1 20v-6h6" />
      <path d="M3.51 9a9 9 0 0 1 14.85-3.36L23 10M1 14l4.64 4.36A9 9 0 0 0 20.49 15" />
    </svg>
  )
}
function IconEye({ size = 14 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M1 12s4-8 11-8 11 8 11 8-4 8-11 8-11-8-11-8Z" />
      <circle cx="12" cy="12" r="3" />
    </svg>
  )
}
function IconClose({ size = 16 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M18 6 6 18M6 6l12 12" />
    </svg>
  )
}
function IconSortAsc({ size = 14 }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      <path d="M4 6h16M4 12h10M4 18h4M17 10l3-3 3 3M20 7v14" />
    </svg>
  )
}

/* ---------- Metric Card --------------------------------------------------- */
function MetricCard({ label, value, note, icon, color = 'blue', pill }) {
  return (
    <div className={`admin-patients-metric-card ${color}`}>
      <div className="admin-patients-metric-top">
        <div className="admin-patients-metric-icon">{icon}</div>
        {pill && <span className="admin-patients-metric-pill">{pill}</span>}
      </div>
      <div className="admin-patients-metric-label">{label}</div>
      <div className="admin-patients-metric-value">{value ?? '—'}</div>
      {note && <div className="admin-patients-metric-note">{note}</div>}
    </div>
  )
}

/* ---------- Status Badge -------------------------------------------------- */
function StatusBadge({ status }) {
  const s = (status || '').toLowerCase()
  const labels = { active: 'Active', inactive: 'Inactive', suspended: 'Suspended', pending: 'Pending', deleted: 'Deleted' }
  return (
    <span className={`admin-patients-status-badge ${s}`}>
      <span className="status-dot" />
      {labels[s] ?? capitalize(s)}
    </span>
  )
}

/* ---------- Appointment status badge ------------------------------------- */
function ApptStatusBadge({ status }) {
  const s = (status || '').toLowerCase()
  return <span className={`admin-patients-appt-status ${s}`}>{capitalize(s.replace(/_/g, ' '))}</span>
}

/* ---------- Skeleton Row -------------------------------------------------- */
function SkeletonRow() {
  return (
    <tr className="admin-patients-skeleton-row">
      <td><div className="admin-patients-skeleton-cell" style={{ width: '70%' }} /></td>
      <td><div className="admin-patients-skeleton-cell" style={{ width: '90%' }} /></td>
      <td><div className="admin-patients-skeleton-cell" style={{ width: '55%' }} /></td>
      <td><div className="admin-patients-skeleton-cell" style={{ width: '65%' }} /></td>
      <td><div className="admin-patients-skeleton-cell" style={{ width: '70%' }} /></td>
      <td><div className="admin-patients-skeleton-cell" style={{ width: '45%' }} /></td>
      <td><div className="admin-patients-skeleton-cell" style={{ width: '60%' }} /></td>
    </tr>
  )
}

/* ---------- Patient Inspector Drawer ------------------------------------- */
function PatientDrawer({ patientId, onClose }) {
  const [profile, setProfile] = useState(null)
  const [appointments, setAppointments] = useState([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState(null)
  const [apptLoading, setApptLoading] = useState(false)
  const [statusUpdating, setStatusUpdating] = useState(false)
  const [statusError, setStatusError] = useState(null)

  useEffect(() => {
    if (!patientId) return
    let cancelled = false
    setLoading(true)
    setError(null)

    Promise.all([
      getPatientProfile(patientId),
    ])
      .then(([prof]) => {
        if (cancelled) return
        setProfile(prof)
        setLoading(false)
        // load appointments separately
        setApptLoading(true)
        return getPatientAppointments(patientId)
      })
      .then(appts => {
        if (cancelled) return
        if (appts) setAppointments(appts)
        setApptLoading(false)
      })
      .catch(err => {
        if (cancelled) return
        setError(err?.message || 'Failed to load patient details.')
        setLoading(false)
        setApptLoading(false)
      })

    return () => { cancelled = true }
  }, [patientId])

  async function handleStatusChange(newStatus) {
    if (!profile || statusUpdating) return
    setStatusUpdating(true)
    setStatusError(null)
    try {
      const updated = await updatePatientStatus(patientId, { status: newStatus })
      setProfile(prev => ({ ...prev, status: updated.status }))
    } catch (err) {
      setStatusError(err?.message || 'Status update failed.')
    } finally {
      setStatusUpdating(false)
    }
  }

  // Keyboard close
  useEffect(() => {
    function onKey(e) { if (e.key === 'Escape') onClose() }
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [onClose])

  const currentStatus = (profile?.status || '').toLowerCase()

  return (
    <div
      className="admin-patients-backdrop"
      onMouseDown={e => { if (e.target === e.currentTarget) onClose() }}
      role="dialog"
      aria-modal="true"
      aria-label="Patient inspector"
    >
      <aside className="admin-patients-drawer">
        {/* Header */}
        <div className="admin-patients-drawer-header">
          {loading ? (
            <div style={{ display: 'flex', gap: 12, alignItems: 'center' }}>
              <div className="admin-patients-skeleton-cell" style={{ width: 52, height: 52, borderRadius: '50%' }} />
              <div>
                <div className="admin-patients-skeleton-cell" style={{ width: 180, height: 20, marginBottom: 6 }} />
                <div className="admin-patients-skeleton-cell" style={{ width: 140, height: 14 }} />
              </div>
            </div>
          ) : profile ? (
            <div className="admin-patients-drawer-identity">
              <div className="admin-patients-drawer-avatar">{initialsOf(profile.name)}</div>
              <div>
                <h2 className="admin-patients-drawer-name">{profile.name}</h2>
                <p className="admin-patients-drawer-email">{profile.email}</p>
              </div>
            </div>
          ) : null}
          <button className="admin-patients-drawer-close" onClick={onClose} aria-label="Close inspector">
            <IconClose size={16} />
          </button>
        </div>

        {/* Body */}
        <div className="admin-patients-drawer-body">
          {error && (
            <div className="admin-patients-drawer-section">
              <div className="admin-patients-error-bar">
                <IconAlertTriangle size={16} />
                {error}
              </div>
            </div>
          )}

          {loading && (
            <div style={{ padding: '32px 24px', display: 'flex', flexDirection: 'column', gap: 10 }}>
              {[200, 150, 240, 180].map((w, i) => (
                <div key={i} className="admin-patients-skeleton-cell" style={{ width: `${w}px`, height: 14 }} />
              ))}
            </div>
          )}

          {!loading && profile && (
            <>
              {/* Account Status */}
              <div className="admin-patients-drawer-section">
                <div className="admin-patients-section-title">
                  <IconShieldCheck size={13} /> Account Status
                </div>
                <div className="admin-patients-status-manager">
                  <div className="admin-patients-status-current">
                    Current status: <StatusBadge status={profile.status} />
                    {profile.emailVerified ? (
                      <span className="admin-patients-verified-badge verified"><IconCheckCircle size={12} /> Email verified</span>
                    ) : (
                      <span className="admin-patients-verified-badge unverified"><IconMinusCircle size={12} /> Unverified</span>
                    )}
                  </div>
                  {statusError && (
                    <div className="admin-patients-error-bar" style={{ fontSize: 12, padding: '8px 12px' }}>
                      <IconAlertTriangle size={13} /> {statusError}
                    </div>
                  )}
                  <div className="admin-patients-status-actions">
                    {currentStatus !== 'active' && (
                      <button
                        className="admin-patients-status-action-btn activate"
                        disabled={statusUpdating}
                        onClick={() => handleStatusChange('active')}
                      >
                        <IconCheckCircle size={13} />
                        {statusUpdating ? 'Saving…' : 'Activate'}
                      </button>
                    )}
                    {currentStatus !== 'inactive' && (
                      <button
                        className="admin-patients-status-action-btn deactivate"
                        disabled={statusUpdating}
                        onClick={() => handleStatusChange('inactive')}
                      >
                        <IconMinusCircle size={13} />
                        {statusUpdating ? 'Saving…' : 'Deactivate'}
                      </button>
                    )}
                    {currentStatus !== 'suspended' && (
                      <button
                        className="admin-patients-status-action-btn suspend"
                        disabled={statusUpdating}
                        onClick={() => handleStatusChange('suspended')}
                      >
                        <IconAlertTriangle size={13} />
                        {statusUpdating ? 'Saving…' : 'Suspend'}
                      </button>
                    )}
                  </div>
                </div>
              </div>

              {/* Personal Information */}
              <div className="admin-patients-drawer-section">
                <div className="admin-patients-section-title">
                  <IconPersonFill size={13} /> Personal Information
                </div>
                <div className="admin-patients-info-grid">
                  <div className="admin-patients-info-item">
                    <span className="admin-patients-info-label">First name</span>
                    <span className="admin-patients-info-value">{profile.firstName || '—'}</span>
                  </div>
                  <div className="admin-patients-info-item">
                    <span className="admin-patients-info-label">Last name</span>
                    <span className="admin-patients-info-value">{profile.lastName || '—'}</span>
                  </div>
                  <div className="admin-patients-info-item">
                    <span className="admin-patients-info-label">Date of birth</span>
                    <span className="admin-patients-info-value">{formatDate(profile.dateOfBirth) || '—'}</span>
                  </div>
                  <div className="admin-patients-info-item">
                    <span className="admin-patients-info-label">Gender</span>
                    <span className="admin-patients-info-value">{profile.gender ? capitalize(profile.gender) : '—'}</span>
                  </div>
                </div>
              </div>

              {/* Contact Information */}
              <div className="admin-patients-drawer-section">
                <div className="admin-patients-section-title">
                  <IconMail size={13} /> Contact Information
                </div>
                <div className="admin-patients-info-grid">
                  <div className="admin-patients-info-item full-width">
                    <span className="admin-patients-info-label">Email address</span>
                    <span className="admin-patients-info-value">{profile.email}</span>
                  </div>
                  <div className="admin-patients-info-item">
                    <span className="admin-patients-info-label">Phone</span>
                    <span className={`admin-patients-info-value${!profile.phone ? ' muted' : ''}`}>
                      {profile.phone || 'Not provided'}
                    </span>
                  </div>
                  {profile.address && (
                    <div className="admin-patients-info-item full-width">
                      <span className="admin-patients-info-label">Address</span>
                      <span className="admin-patients-info-value">{profile.address}</span>
                    </div>
                  )}
                </div>
              </div>

              {/* Account Information */}
              <div className="admin-patients-drawer-section">
                <div className="admin-patients-section-title">
                  <IconInfo size={13} /> Account Information
                </div>
                <div className="admin-patients-info-grid">
                  <div className="admin-patients-info-item">
                    <span className="admin-patients-info-label">Patient ID</span>
                    <span className="admin-patients-info-value"><code>{profile.id}</code></span>
                  </div>
                  <div className="admin-patients-info-item">
                    <span className="admin-patients-info-label">Account status</span>
                    <span className="admin-patients-info-value"><StatusBadge status={profile.status} /></span>
                  </div>
                  <div className="admin-patients-info-item">
                    <span className="admin-patients-info-label">Email verification</span>
                    <span className="admin-patients-info-value">
                      {profile.emailVerified
                        ? <span className="admin-patients-verified-badge verified"><IconCheckCircle size={12} /> Verified</span>
                        : <span className="admin-patients-verified-badge unverified"><IconMinusCircle size={12} /> Not verified</span>}
                    </span>
                  </div>
                  <div className="admin-patients-info-item">
                    <span className="admin-patients-info-label">Registered</span>
                    <span className="admin-patients-info-value">{formatDate(profile.createdAt)}</span>
                  </div>
                </div>
              </div>

              {/* Appointment History */}
              <div className="admin-patients-drawer-section">
                <div className="admin-patients-section-title">
                  <IconCalendar size={13} />
                  Appointment History
                  {!apptLoading && (
                    <span style={{ marginLeft: 'auto', fontWeight: 600, color: '#9ba6bc' }}>
                      {appointments.length} record{appointments.length !== 1 ? 's' : ''}
                    </span>
                  )}
                </div>

                {apptLoading ? (
                  <div style={{ display: 'flex', flexDirection: 'column', gap: 8 }}>
                    {[1, 2].map(i => (
                      <div key={i} className="admin-patients-skeleton-cell" style={{ height: 72, borderRadius: 10 }} />
                    ))}
                  </div>
                ) : appointments.length === 0 ? (
                  <p style={{ margin: 0, fontSize: 13.5, color: '#9ba6bc', fontStyle: 'italic' }}>
                    No appointment records found for this patient.
                  </p>
                ) : (
                  <div className="admin-patients-appt-list">
                    {appointments.map(appt => (
                      <div key={appt.id} className="admin-patients-appt-card">
                        <div className="admin-patients-appt-top">
                          <span className="admin-patients-appt-date">
                            {formatDate(appt.scheduledDate)}
                            {appt.scheduledTime ? ` · ${appt.scheduledTime}` : ''}
                          </span>
                          <ApptStatusBadge status={appt.status} />
                          {appt.reference && <span className="admin-patients-appt-ref">{appt.reference}</span>}
                        </div>
                        {appt.doctor && (
                          <div className="admin-patients-appt-doctor">
                            Dr. {appt.doctor.name}
                            {appt.doctor.specialty ? ` · ${appt.doctor.specialty}` : ''}
                          </div>
                        )}
                        <div className="admin-patients-appt-meta">
                          {appt.visitType && <span className="admin-patients-appt-chip">{capitalize(appt.visitType.replace(/_/g, ' '))}</span>}
                          {appt.consultationMode && <span className="admin-patients-appt-chip">{capitalize(appt.consultationMode)}</span>}
                          {appt.durationMinutes && <span className="admin-patients-appt-chip">{appt.durationMinutes} min</span>}
                          {appt.reviewed && <span className="admin-patients-appt-chip" style={{ background: '#e7f5e3', color: '#2a6424' }}>Reviewed</span>}
                        </div>
                        {appt.reason && (
                          <div style={{ fontSize: 12, color: '#7a8599', marginTop: 2 }}>
                            {appt.reason.length > 80 ? `${appt.reason.slice(0, 80)}…` : appt.reason}
                          </div>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </>
          )}
        </div>

        {/* Footer */}
        <div className="admin-patients-drawer-footer">
          <button className="admin-patients-drawer-footer-btn" onClick={onClose}>
            Close inspector
          </button>
        </div>
      </aside>
    </div>
  )
}

/* ========================================================================== */
export default function AdminPatients() {
  /* -- state ---------------------------------------------------------------- */
  const [stats, setStats] = useState(null)
  const [statsError, setStatsError] = useState(null)

  const [patients, setPatients] = useState([])
  const [pagination, setPagination] = useState(null)
  const [loading, setLoading] = useState(true)
  const [listError, setListError] = useState(null)

  const [search, setSearch] = useState('')
  const [debouncedSearch, setDebouncedSearch] = useState('')
  const [statusFilter, setStatusFilter] = useState('all')
  const [sortBy, setSortBy] = useState('createdAt')
  const [sortOrder, setSortOrder] = useState('desc')
  const [page, setPage] = useState(1)

  const [inspectPatientId, setInspectPatientId] = useState(null)
  const [activeTab, setActiveTab] = useState('directory')

  const searchRef = useRef(null)
  const debounceTimer = useRef(null)

  /* -- stats ---------------------------------------------------------------- */
  useEffect(() => {
    getAdminPatientStats()
      .then(setStats)
      .catch(err => setStatsError(err?.message || 'Stats unavailable'))
  }, [])

  /* -- patient list --------------------------------------------------------- */
  useEffect(() => {
    setLoading(true)
    setListError(null)

    getAdminPatients({
      page,
      limit: PAGE_SIZE,
      search: debouncedSearch || undefined,
      status: statusFilter !== 'all' ? statusFilter : undefined,
      sortBy,
      sortOrder,
    })
      .then(result => {
        setPatients(result.patients)
        setPagination(result.pagination)
        setLoading(false)
      })
      .catch(err => {
        setListError(err instanceof ApiRequestError
          ? `Server error (${err.status}): ${err.message}`
          : (err?.message || 'Failed to load patients.'))
        setLoading(false)
      })
  }, [page, debouncedSearch, statusFilter, sortBy, sortOrder])

  /* -- search debounce ----------------------------------------------------- */
  function handleSearchChange(e) {
    setSearch(e.target.value)
    clearTimeout(debounceTimer.current)
    debounceTimer.current = setTimeout(() => {
      setDebouncedSearch(e.target.value.trim())
      setPage(1)
    }, 320)
  }

  function clearSearch() {
    setSearch('')
    setDebouncedSearch('')
    setPage(1)
    searchRef.current?.focus()
  }

  /* -- filter / sort ------------------------------------------------------- */
  function handleStatusChange(e) {
    setStatusFilter(e.target.value)
    setPage(1)
  }

  function handleSortChange(e) {
    const [field, direction] = e.target.value.split(':')
    setSortBy(field)
    setSortOrder(direction)
    setPage(1)
  }

  function resetFilters() {
    setSearch('')
    setDebouncedSearch('')
    setStatusFilter('all')
    setSortBy('createdAt')
    setSortOrder('desc')
    setPage(1)
  }

  const filtersActive = debouncedSearch || statusFilter !== 'all' || sortBy !== 'createdAt' || sortOrder !== 'desc'

  /* -- pagination ---------------------------------------------------------- */
  const totalPages = pagination?.totalPages ?? 1
  const totalRecords = pagination?.total ?? 0
  const startRecord = pagination ? (pagination.page - 1) * pagination.limit + 1 : 0
  const endRecord = pagination ? Math.min(pagination.page * pagination.limit, totalRecords) : 0

  function buildPageButtons() {
    if (totalPages <= 7) return Array.from({ length: totalPages }, (_, i) => i + 1)
    const pages = new Set([1, totalPages, page])
    if (page > 2) pages.add(page - 1)
    if (page < totalPages - 1) pages.add(page + 1)
    return [...pages].sort((a, b) => a - b).reduce((acc, p, i, arr) => {
      if (i > 0 && p - arr[i - 1] > 1) acc.push('…')
      acc.push(p)
      return acc
    }, [])
  }

  /* ======================================================================== */
  return (
    <div className="patient-dashboard admin-dashboard">
      <AdminHeader />
      <div className="patient-dashboard-shell">
        <AdminSidebar activeSection="patients" />

        <main className="patient-dashboard-main">
          <div className="admin-patients-root">
            {/* ----------------------------------------------------------------
               PAGE HEADER
               ---------------------------------------------------------------- */}
            <div className="admin-patients-header">
              <div className="admin-patients-title-group">
                <div className="admin-patients-badge-row">
                  <span className="admin-patients-badge-overline">
                    <IconShieldCheck size={11} />
                    Admin · Patients
                  </span>
                </div>
                <h1 className="admin-patients-title">Patient Management</h1>
                <p className="admin-patients-subtitle">
                  View, search, and manage all registered patient accounts. Inspect profiles, monitor verification status, and control account access.
                </p>
              </div>
              <div style={{ display: 'flex', gap: 8 }}>
                <button
                  type="button"
                  className={`admin-patients-page-btn${activeTab === 'directory' ? ' active' : ''}`}
                  onClick={() => setActiveTab('directory')}
                >
                  Patient Directory
                </button>
                <button
                  type="button"
                  className={`admin-patients-page-btn${activeTab === 'registrations' ? ' active' : ''}`}
                  onClick={() => setActiveTab('registrations')}
                >
                  Clinic Registrations
                </button>
              </div>
            </div>

            {activeTab === 'registrations' ? (
              <AdminClinicRegistrationsPanel />
            ) : (
            <>

            {/* ----------------------------------------------------------------
               METRIC CARDS
               ---------------------------------------------------------------- */}
            <div className="admin-patients-stat-grid">
              <MetricCard
                label="Total Patients"
                value={statsError ? '—' : (stats ? stats.total.toLocaleString() : null)}
                note={statsError ? statsError : 'All registered accounts'}
                icon={<IconUserGroup size={20} />}
                color="blue"
              />
              <MetricCard
                label="Active"
                value={stats ? stats.active.toLocaleString() : null}
                note="Accounts in good standing"
                icon={<IconUserCheck size={20} />}
                color="green"
                pill={stats && stats.total > 0 ? `${Math.round((stats.active / stats.total) * 100)}%` : undefined}
              />
              <MetricCard
                label="Inactive / Suspended"
                value={stats ? (stats.inactive + stats.suspended).toLocaleString() : null}
                note={stats ? `${stats.inactive} inactive · ${stats.suspended} suspended` : 'Non-active accounts'}
                icon={<IconUserX size={20} />}
                color="amber"
              />
              <MetricCard
                label="Email Verified"
                value={stats ? stats.verified.toLocaleString() : null}
                note="Completed email verification"
                icon={<IconShieldCheck size={20} />}
                color="teal"
                pill={stats && stats.total > 0 ? `${Math.round((stats.verified / stats.total) * 100)}%` : undefined}
              />
            </div>

            {/* ----------------------------------------------------------------
               FILTER TOOLBAR
               ---------------------------------------------------------------- */}
            <div className="admin-patients-toolbar">
              <div className="admin-patients-toolbar-main">
                {/* Search */}
                <div className="admin-patients-search-wrapper">
                  <span className="admin-patients-search-icon">
                    <AdminIcon name="search" size={15} />
                  </span>
                  <input
                    ref={searchRef}
                    type="search"
                    className="admin-patients-search-input"
                    placeholder="Search by name, email, phone or ID…"
                    value={search}
                    onChange={handleSearchChange}
                    aria-label="Search patients"
                  />
                  {search && (
                    <button className="admin-patients-search-clear" onClick={clearSearch} aria-label="Clear search">
                      ×
                    </button>
                  )}
                </div>

                {/* Status filter */}
                <select
                  className="admin-patients-select"
                  value={statusFilter}
                  onChange={handleStatusChange}
                  aria-label="Filter by status"
                >
                  <option value="all">All statuses</option>
                  <option value="active">Active</option>
                  <option value="inactive">Inactive</option>
                  <option value="suspended">Suspended</option>
                  <option value="pending">Pending</option>
                </select>

                {/* Sort */}
                <select
                  className="admin-patients-select"
                  value={`${sortBy}:${sortOrder}`}
                  onChange={handleSortChange}
                  aria-label="Sort order"
                >
                  <option value="createdAt:desc">Newest first</option>
                  <option value="createdAt:asc">Oldest first</option>
                  <option value="name:asc">Name A → Z</option>
                  <option value="name:desc">Name Z → A</option>
                  <option value="email:asc">Email A → Z</option>
                  <option value="status:asc">Status A → Z</option>
                </select>

                {/* Active filters indicator + reset */}
                <div className="admin-patients-filter-actions">
                  {filtersActive && (
                    <span className="admin-patients-active-pill">
                      <AdminIcon name="search" size={11} />
                      Filtered
                    </span>
                  )}
                  {filtersActive && (
                    <button className="admin-patients-reset-btn" onClick={resetFilters}>
                      <IconRefresh size={13} />
                      Reset
                    </button>
                  )}
                </div>
              </div>
            </div>

            {/* ----------------------------------------------------------------
               PATIENTS TABLE PANEL
               ---------------------------------------------------------------- */}
            <div className="admin-patients-panel">
              <div className="admin-patients-panel-header">
                <div>
                  <h2 className="admin-patients-panel-title">Patient Directory</h2>
                  <div className="admin-patients-panel-count">
                    {loading ? 'Loading…' : (
                      totalRecords > 0
                        ? `${totalRecords.toLocaleString()} patient${totalRecords !== 1 ? 's' : ''} found`
                        : 'No patients found'
                    )}
                  </div>
                </div>
              </div>

              {/* Error banner */}
              {listError && !loading && (
                <div style={{ padding: '12px 24px' }}>
                  <div className="admin-patients-error-bar">
                    <IconAlertTriangle size={15} />
                    {listError}
                  </div>
                </div>
              )}

              {/* Table */}
              <div className="admin-patients-table-wrap">
                <table className="admin-patients-table" aria-label="Patient directory">
                  <thead>
                    <tr>
                      <th>Patient</th>
                      <th>Email</th>
                      <th>Phone</th>
                      <th>Status</th>
                      <th>Verified</th>
                      <th>Registered</th>
                      <th>Actions</th>
                    </tr>
                  </thead>
                  <tbody>
                    {loading
                      ? Array.from({ length: PAGE_SIZE }, (_, i) => <SkeletonRow key={i} />)
                      : patients.length === 0
                        ? (
                          <tr>
                            <td colSpan={7}>
                              <div className="admin-patients-empty">
                                <div className="admin-patients-empty-icon">
                                  <IconUserGroup size={26} />
                                </div>
                                <h3>{filtersActive ? 'No patients match your filters' : 'No patients registered yet'}</h3>
                                <p>
                                  {filtersActive
                                    ? 'Try adjusting your search terms or clearing the active filters.'
                                    : 'Patient accounts will appear here once patients register on Carepoint.'}
                                </p>
                                {filtersActive && (
                                  <button className="admin-patients-reset-btn" onClick={resetFilters} style={{ marginTop: 8 }}>
                                    <IconRefresh size={13} /> Clear filters
                                  </button>
                                )}
                              </div>
                            </td>
                          </tr>
                        )
                        : patients.map(patient => (
                          <tr key={patient.id}>
                            <td>
                              <div className="admin-patients-identity">
                                <div className="admin-patients-avatar" aria-hidden="true">
                                  {initialsOf(patient.name)}
                                </div>
                                <div>
                                  <div className="admin-patients-name">{patient.name}</div>
                                  <div className="admin-patients-id-badge">ID: {patient.id}</div>
                                </div>
                              </div>
                            </td>
                            <td style={{ color: '#374151', fontSize: 13 }}>{patient.email}</td>
                            <td style={{ color: patient.phone ? '#374151' : '#9ba6bc', fontSize: 13 }}>
                              {patient.phone || '—'}
                            </td>
                            <td><StatusBadge status={patient.status} /></td>
                            <td>
                              {patient.emailVerified
                                ? <span className="admin-patients-verified-badge verified"><IconCheckCircle size={12} /> Yes</span>
                                : <span className="admin-patients-verified-badge unverified"><IconMinusCircle size={12} /> No</span>}
                            </td>
                            <td style={{ color: '#62708a', fontSize: 13 }}>{formatDate(patient.createdAt)}</td>
                            <td>
                              <button
                                className="admin-patients-inspect-btn"
                                onClick={() => setInspectPatientId(patient.id)}
                                aria-label={`Inspect ${patient.name}`}
                              >
                                <IconEye size={13} />
                                Inspect
                              </button>
                            </td>
                          </tr>
                        ))}
                  </tbody>
                </table>
              </div>

              {/* Pagination */}
              {!loading && totalRecords > 0 && (
                <div className="admin-patients-pagination">
                  <div className="admin-patients-pagination-info">
                    Showing <strong>{startRecord.toLocaleString()}–{endRecord.toLocaleString()}</strong> of{' '}
                    <strong>{totalRecords.toLocaleString()}</strong> patients
                  </div>
                  <div className="admin-patients-pagination-controls">
                    <button
                      className="admin-patients-page-btn"
                      disabled={page <= 1}
                      onClick={() => setPage(p => p - 1)}
                      aria-label="Previous page"
                    >
                      <IconChevronLeft size={15} /> Prev
                    </button>

                    {buildPageButtons().map((btn, i) =>
                      btn === '…'
                        ? <span key={`ellipsis-${i}`} style={{ padding: '0 4px', color: '#9ba6bc', fontSize: 13 }}>…</span>
                        : (
                          <button
                            key={btn}
                            className={`admin-patients-page-btn${btn === page ? ' active' : ''}`}
                            onClick={() => setPage(btn)}
                            aria-label={`Page ${btn}`}
                            aria-current={btn === page ? 'page' : undefined}
                          >
                            {btn}
                          </button>
                        )
                    )}

                    <button
                      className="admin-patients-page-btn"
                      disabled={page >= totalPages}
                      onClick={() => setPage(p => p + 1)}
                      aria-label="Next page"
                    >
                      Next <IconChevronRight size={15} />
                    </button>
                  </div>
                </div>
              )}
            </div>
            </>
            )}
          </div>
        </main>
      </div>

      {/* Patient Inspector Drawer */}
      {inspectPatientId && (
        <PatientDrawer
          patientId={inspectPatientId}
          onClose={() => setInspectPatientId(null)}
        />
      )}
    </div>
  )
}
