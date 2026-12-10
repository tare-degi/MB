import { useCallback, useEffect, useState } from 'react'
import {
  fetchAdminClinicRegistrationDetail,
  fetchAdminClinicRegistrations,
  getClinicRegistrationDocumentFileUrl,
  reviewClinicRegistration,
} from '../../api/patientClinicRegistration.js'

const STATUS_FILTERS = [
  { value: 'under_review', label: 'Under review' },
  { value: 'approved', label: 'Approved' },
  { value: 'rejected', label: 'Rejected' },
  { value: 'all', label: 'All' },
]

function formatDateTime(value) {
  if (!value) return '—'
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return '—'
  return `${date.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' })} at ${date.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`
}

export default function AdminClinicRegistrationsPanel() {
  const [statusFilter, setStatusFilter] = useState('under_review')
  const [submissions, setSubmissions] = useState([])
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState('')
  const [selectedId, setSelectedId] = useState(null)
  const [detail, setDetail] = useState(null)
  const [detailLoading, setDetailLoading] = useState(false)
  const [detailError, setDetailError] = useState('')
  const [rejectReason, setRejectReason] = useState('')
  const [reviewing, setReviewing] = useState(false)
  const [reviewError, setReviewError] = useState('')
  const [reviewSuccess, setReviewSuccess] = useState('')

  const loadList = useCallback(async () => {
    setLoading(true)
    setError('')
    try {
      const result = await fetchAdminClinicRegistrations({ status: statusFilter, page: 1, limit: 50 })
      setSubmissions(result.submissions)
    } catch (err) {
      setError(err?.message || 'Could not load clinic registration submissions.')
    } finally {
      setLoading(false)
    }
  }, [statusFilter])

  useEffect(() => {
    loadList()
  }, [loadList])

  const openDetail = useCallback(async (submissionId) => {
    setSelectedId(submissionId)
    setDetail(null)
    setDetailLoading(true)
    setDetailError('')
    setReviewError('')
    setReviewSuccess('')
    setRejectReason('')
    try {
      const data = await fetchAdminClinicRegistrationDetail(submissionId)
      setDetail(data)
    } catch (err) {
      setDetailError(err?.message || 'Could not load submission details.')
    } finally {
      setDetailLoading(false)
    }
  }, [])

  const handleReview = async (decision) => {
    if (!detail || reviewing) return
    setReviewError('')
    setReviewSuccess('')

    if (decision === 'rejected' && !rejectReason.trim()) {
      setReviewError('Enter a clear rejection reason before rejecting.')
      return
    }

    setReviewing(true)
    try {
      await reviewClinicRegistration({
        submissionId: detail.submissionId,
        decision,
        feedback: decision === 'rejected' ? rejectReason.trim() : null,
      })
      setReviewSuccess(decision === 'approved' ? 'Submission approved.' : 'Submission rejected.')
      await Promise.all([loadList(), openDetail(detail.submissionId)])
    } catch (err) {
      setReviewError(err?.message || 'Could not submit review.')
    } finally {
      setReviewing(false)
    }
  }

  return (
    <div className="admin-patients-panel">
      <div className="admin-patients-panel-header" style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 12 }}>
        <div>
          <h2 className="admin-patients-panel-title">Patient Clinic Registration Review</h2>
          <div className="admin-patients-panel-count">
            {loading ? 'Loading…' : `${submissions.length} submission${submissions.length === 1 ? '' : 's'}`}
          </div>
        </div>
        <select
          className="admin-patients-select"
          value={statusFilter}
          onChange={e => setStatusFilter(e.target.value)}
          aria-label="Filter clinic registrations by status"
        >
          {STATUS_FILTERS.map(f => (
            <option key={f.value} value={f.value}>{f.label}</option>
          ))}
        </select>
      </div>

      {error && (
        <div style={{ padding: '12px 24px' }}>
          <div className="admin-patients-error-bar" role="alert">{error}</div>
        </div>
      )}

      <div className="admin-patients-table-wrap">
        <table className="admin-patients-table" aria-label="Patient clinic registrations">
          <thead>
            <tr>
              <th>Patient</th>
              <th>Email</th>
              <th>Version</th>
              <th>Status</th>
              <th>Documents</th>
              <th>Submitted</th>
              <th>Actions</th>
            </tr>
          </thead>
          <tbody>
            {loading ? (
              <tr><td colSpan={7} style={{ padding: 24 }}>Loading submissions…</td></tr>
            ) : submissions.length === 0 ? (
              <tr><td colSpan={7} style={{ padding: 24 }}>No clinic registration submissions found for this filter.</td></tr>
            ) : submissions.map(item => (
              <tr key={item.submissionId}>
                <td><strong>{item.patientName}</strong></td>
                <td>{item.patientEmail}</td>
                <td>v{item.versionNumber}</td>
                <td>{item.status.replace('_', ' ')}</td>
                <td>{item.documentCount}</td>
                <td>{formatDateTime(item.submittedAt || item.createdAt)}</td>
                <td>
                  <button
                    type="button"
                    className="admin-patients-inspect-btn"
                    onClick={() => openDetail(item.submissionId)}
                  >
                    Review
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>

      {selectedId && (
        <div style={{ padding: 24, borderTop: '1px solid #e4eaf1' }}>
          <div style={{ display: 'flex', justifyContent: 'space-between', alignItems: 'center', marginBottom: 12 }}>
            <h3 style={{ margin: 0 }}>Submission #{selectedId}</h3>
            <button type="button" className="admin-patients-reset-btn" onClick={() => setSelectedId(null)}>Close</button>
          </div>

          {detailLoading ? (
            <p role="status">Loading submission details…</p>
          ) : detailError ? (
            <div className="admin-patients-error-bar" role="alert">{detailError}</div>
          ) : detail ? (
            <div style={{ display: 'flex', flexDirection: 'column', gap: 14 }}>
              <div>
                <strong>{detail.patientName}</strong> ({detail.patientEmail}) · Version {detail.versionNumber} · Status: <strong>{detail.status}</strong>
              </div>

              <div>
                <strong>Attached documents ({detail.documents.length}):</strong>
                <ul style={{ margin: '8px 0 0', paddingLeft: 20 }}>
                  {detail.documents.map(doc => (
                    <li key={doc.documentId} style={{ marginBottom: 6 }}>
                      <span>{doc.originalFilename} ({doc.documentKind}, {doc.mediaType}) </span>
                      <a
                        href={getClinicRegistrationDocumentFileUrl(doc.documentId)}
                        target="_blank"
                        rel="noopener noreferrer"
                      >
                        Preview / Download
                      </a>
                    </li>
                  ))}
                </ul>
              </div>

              {detail.status === 'rejected' && detail.feedback && (
                <div className="admin-patients-error-bar">
                  Rejection reason: {detail.feedback}
                </div>
              )}

              {reviewError && <div className="admin-patients-error-bar" role="alert">{reviewError}</div>}
              {reviewSuccess && <div role="status" style={{ color: '#027a48', fontWeight: 600 }}>{reviewSuccess}</div>}

              {detail.status === 'under_review' && (
                <div style={{ display: 'flex', flexDirection: 'column', gap: 10, maxWidth: 520 }}>
                  <label style={{ display: 'flex', flexDirection: 'column', gap: 6, fontSize: 13, fontWeight: 600 }}>
                    Rejection reason (required only when rejecting)
                    <textarea
                      rows={3}
                      value={rejectReason}
                      onChange={e => setRejectReason(e.target.value)}
                      disabled={reviewing}
                      placeholder="Explain why the submission is rejected…"
                      style={{ padding: 10, borderRadius: 8, border: '1px solid #d0d5dd' }}
                    />
                  </label>
                  <div style={{ display: 'flex', gap: 10 }}>
                    <button
                      type="button"
                      className="admin-patients-status-action-btn activate"
                      disabled={reviewing}
                      onClick={() => handleReview('approved')}
                    >
                      {reviewing ? 'Submitting…' : 'Approve submission'}
                    </button>
                    <button
                      type="button"
                      className="admin-patients-status-action-btn suspend"
                      disabled={reviewing}
                      onClick={() => handleReview('rejected')}
                    >
                      {reviewing ? 'Submitting…' : 'Reject submission'}
                    </button>
                  </div>
                </div>
              )}
            </div>
          ) : null}
        </div>
      )}
    </div>
  )
}
