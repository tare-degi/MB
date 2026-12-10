import { useCallback, useEffect, useState } from 'react'
import { AdminHeader, AdminIcon, AdminSidebar } from './AdminLayout.jsx'
import AdminDoctorDirectory from './AdminDoctorDirectory.jsx'
import { fetchDoctorAdmin } from '../../api/doctorAdmin.js'
import './AdminDoctors.css'

function MetricCard({ icon, label, value, note, tone, active, onClick }) {
  return (
    <article
      className={`admin-doctors-metric-card ${tone} ${onClick ? 'interactive' : ''} ${active ? 'is-active-filter' : ''}`}
      onClick={onClick}
      role={onClick ? 'button' : undefined}
      tabIndex={onClick ? 0 : undefined}
      onKeyDown={(e) => { if (onClick && e.key === 'Enter') onClick() }}
      aria-label={`${label}: ${value ?? 0}`}
    >
      <div className="admin-doctors-metric-top">
        <span className="admin-doctors-metric-icon" aria-hidden="true">
          <AdminIcon name={icon} size={20} />
        </span>
        <span className="admin-doctors-metric-pill">
          {tone === 'peach' ? (value > 0 ? 'Requires Review' : 'Up to date') : tone === 'green' ? 'Verified' : tone === 'blue' ? 'Operational' : 'Database'}
        </span>
      </div>
      <span className="admin-doctors-metric-label">{label}</span>
      <span className="admin-doctors-metric-value">{value ?? '—'}</span>
      <span className="admin-doctors-metric-note">{note}</span>
    </article>
  )
}

export default function AdminDoctorVerification() {
  const [activeTab, setActiveTab] = useState('directory') // 'directory' or 'pending'
  const [metrics, setMetrics] = useState({
    pending: null,
    approved: null,
    active: null,
    total: null,
  })
  const [refreshing, setRefreshing] = useState(false)

  // Load live PostgreSQL metric counts
  const loadMetrics = useCallback(async () => {
    try {
      setRefreshing(true)
      const [pendingRes, approvedRes, activeRes, totalRes] = await Promise.all([
        fetchDoctorAdmin({ limit: 1, approvalStatus: 'pending' }).catch(() => null),
        fetchDoctorAdmin({ limit: 1, approvalStatus: 'approved' }).catch(() => null),
        fetchDoctorAdmin({ limit: 1, status: 'active' }).catch(() => null),
        fetchDoctorAdmin({ limit: 1 }).catch(() => null),
      ])

      setMetrics({
        pending: pendingRes?.pagination?.total ?? 0,
        approved: approvedRes?.pagination?.total ?? 0,
        active: activeRes?.pagination?.total ?? 0,
        total: totalRes?.pagination?.total ?? 0,
      })
    } catch {
      // Keep existing metrics on error
    } finally {
      setRefreshing(false)
    }
  }, [])

  useEffect(() => {
    loadMetrics()
  }, [loadMetrics])

  return (
    <div className="patient-dashboard admin-dashboard" id="admin-dashboard">
      <AdminHeader />
      <div className="patient-dashboard-shell">
        <AdminSidebar activeSection="doctors" />
        <main className="patient-dashboard-main">
          <div className="admin-doctors-root">
            {/* Page Header */}
            <header className="admin-doctors-header">
              <div className="admin-doctors-title-group">
                <div className="admin-doctors-badge-row">
                  <span className="admin-doctors-badge-overline">
                    <AdminIcon name="shield" size={13} /> Clinical Administration
                  </span>
                </div>
                <h1 className="admin-doctors-title">Doctors &amp; Specialists Management</h1>
                <p className="admin-doctors-subtitle">
                  Review submitted medical credentials, control professional approval status, and manage account authorization and directory bookability across Carepoint.
                </p>
              </div>

              <div className="admin-doctors-header-actions">
                <a
                  className="admin-doctors-action-btn primary"
                  href="/admin/doctor-invitations"
                >
                  <AdminIcon name="plus" size={16} />
                  <span>Invite New Doctor</span>
                </a>
                <button
                  type="button"
                  className="admin-doctors-action-btn secondary"
                  onClick={loadMetrics}
                  disabled={refreshing}
                  title="Reload live database statistics"
                >
                  <AdminIcon name="clock" size={15} />
                  <span>{refreshing ? 'Updating…' : 'Refresh Metrics'}</span>
                </button>
              </div>
            </header>

            {/* Live PostgreSQL Metrics Summary Cards */}
            <section className="admin-doctors-stat-grid" aria-label="Doctors summary metrics">
              <MetricCard
                icon="clock"
                label="Pending Review"
                value={metrics.pending}
                note="Credentials awaiting verification"
                tone="peach"
                active={activeTab === 'pending'}
                onClick={() => setActiveTab('pending')}
              />
              <MetricCard
                icon="check"
                label="Approved Profiles"
                value={metrics.approved}
                note="Eligible for public booking"
                tone="green"
                active={activeTab === 'directory'}
                onClick={() => setActiveTab('directory')}
              />
              <MetricCard
                icon="doctors"
                label="Active Accounts"
                value={metrics.active}
                note="Enabled to sign in and consult"
                tone="blue"
              />
              <MetricCard
                icon="file"
                label="Total Registered"
                value={metrics.total}
                note="All provider records in database"
                tone="purple"
              />
            </section>

            {/* View Switcher Tabs */}
            <nav className="admin-doctors-tabs-row" aria-label="Doctors view tabs">
              <button
                type="button"
                className={`admin-doctors-tab-btn ${activeTab === 'directory' ? 'active' : ''}`}
                onClick={() => setActiveTab('directory')}
              >
                <span>All Doctors Directory</span>
                {metrics.total != null && (
                  <span className="admin-doctors-tab-badge">{metrics.total}</span>
                )}
              </button>

              <button
                type="button"
                className={`admin-doctors-tab-btn ${activeTab === 'pending' ? 'active' : ''}`}
                onClick={() => setActiveTab('pending')}
              >
                <span>Pending Review Queue</span>
                {metrics.pending != null && (
                  <span className={`admin-doctors-tab-badge ${metrics.pending > 0 ? 'attention' : ''}`}>
                    {metrics.pending}
                  </span>
                )}
              </button>
            </nav>

            {/* Embedded Live Doctor Directory & Governance System */}
            <AdminDoctorDirectory
              embedded={true}
              forcedApprovalStatus={activeTab === 'pending' ? 'pending' : null}
              onDataLoaded={loadMetrics}
            />

            <div className="page-return-area" style={{ marginTop: 24, paddingTop: 16 }}>
              <a className="page-return-button" href="/admin/dashboard">
                &larr; Back to Admin Dashboard
              </a>
            </div>
          </div>
        </main>
      </div>
    </div>
  )
}
