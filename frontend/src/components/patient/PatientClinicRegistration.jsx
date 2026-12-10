import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { Icon, PatientDashboardTopbar, PatientSidebar } from './PatientDashboard.jsx'
import {
  PCRI_ALLOWED_MIME_TYPES,
  PCRI_DOCUMENT_KINDS,
  PCRI_MAX_FILE_BYTES,
  fetchClinicRegistrationDocuments,
  fetchClinicRegistrationStatus,
  getClinicRegistrationDocumentFileUrl,
  mapProfileRegistrationStatus,
  requestClinicRegistrationDeletion,
  submitClinicRegistration,
  uploadClinicRegistrationDocument,
} from '../../api/patientClinicRegistration.js'
import './PatientClinicRegistration.css'

const KIND_LABELS = Object.fromEntries(PCRI_DOCUMENT_KINDS.map(k => [k.value, k.label]))

function formatBytes(bytes) {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 B'
  if (bytes < 1024) return `${bytes} B`
  if (bytes < 1024 * 1024) return `${(bytes / 1024).toFixed(1)} KB`
  return `${(bytes / (1024 * 1024)).toFixed(2)} MB`
}

function formatDateTime(value) {
  if (!value) return '—'
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return '—'
  return new Intl.DateTimeFormat('en', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  }).format(date)
}

export default function PatientClinicRegistration() {
  const [submission, setSubmission] = useState(null)
  const [documents, setDocuments] = useState([])
  const [selectedDocIds, setSelectedDocIds] = useState(new Set())
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState('')
  const [documentKind, setDocumentKind] = useState('clinic_registration_card')
  const [selectedFile, setSelectedFile] = useState(null)
  const [uploading, setUploading] = useState(false)
  const [uploadError, setUploadError] = useState('')
  const [uploadSuccess, setUploadSuccess] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [submitError, setSubmitError] = useState('')
  const [submitSuccess, setSubmitSuccess] = useState('')
  const [deleting, setDeleting] = useState(false)
  const [deleteFeedback, setDeleteFeedback] = useState('')
  const fileInputRef = useRef(null)

  const loadData = useCallback(async () => {
    setLoading(true)
    setLoadError('')
    try {
      const [statusData, docList] = await Promise.all([
        fetchClinicRegistrationStatus(),
        fetchClinicRegistrationDocuments(),
      ])
      setSubmission(statusData.submission)
      setDocuments(docList)
      setSelectedDocIds(prev => {
        const reusableIds = new Set(docList.filter(d => d.reusable).map(d => d.documentId))
        const next = new Set([...prev].filter(id => reusableIds.has(id)))
        return next
      })
    } catch (err) {
      setLoadError(err?.message || 'Could not load clinic registration details.')
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    loadData()
  }, [loadData])

  const statusMeta = mapProfileRegistrationStatus(submission)
  const canSubmit = !submission || submission.status === 'rejected'
  const reusableDocuments = useMemo(() => documents.filter(d => d.reusable), [documents])
  const selectedDocs = useMemo(
    () => reusableDocuments.filter(d => selectedDocIds.has(d.documentId)),
    [reusableDocuments, selectedDocIds],
  )
  const selectedCardCount = useMemo(
    () => selectedDocs.filter(d => d.documentKind === 'clinic_registration_card').length,
    [selectedDocs],
  )

  const toggleDocSelection = (docId) => {
    setSelectedDocIds(prev => {
      const next = new Set(prev)
      if (next.has(docId)) next.delete(docId)
      else next.add(docId)
      return next
    })
  }

  const handleUpload = async (event) => {
    event.preventDefault()
    if (uploading || !canSubmit) return
    setUploadError('')
    setUploadSuccess('')

    if (!selectedFile) {
      setUploadError('Choose a PDF, JPEG, or PNG file to upload.')
      return
    }
    if (!PCRI_ALLOWED_MIME_TYPES.has(selectedFile.type)) {
      setUploadError('Unsupported file type. Only PDF, JPEG, and PNG files are allowed.')
      return
    }
    if (selectedFile.size <= 0 || selectedFile.size > PCRI_MAX_FILE_BYTES) {
      setUploadError('File size must be between 1 byte and 5 MB.')
      return
    }

    setUploading(true)
    try {
      const uploaded = await uploadClinicRegistrationDocument({ file: selectedFile, documentKind })
      setUploadSuccess(`Uploaded "${uploaded.originalFilename}".`)
      setSelectedFile(null)
      if (fileInputRef.current) fileInputRef.current.value = ''
      await loadData()
      if (uploaded?.documentId) {
        setSelectedDocIds(prev => new Set(prev).add(String(uploaded.documentId)))
      }
    } catch (err) {
      setUploadError(err?.message || 'Document upload failed.')
    } finally {
      setUploading(false)
    }
  }

  const handleSubmitRegistration = async () => {
    if (submitting || !canSubmit) return
    setSubmitError('')
    setSubmitSuccess('')

    if (selectedDocs.length === 0) {
      setSubmitError('Select your uploaded documents before submitting.')
      return
    }
    if (selectedCardCount !== 1) {
      setSubmitError('Include exactly one clinic registration card document in your submission.')
      return
    }

    setSubmitting(true)
    try {
      await submitClinicRegistration({ documentIds: selectedDocs.map(d => d.documentId) })
      setSubmitSuccess('Your clinic registration has been submitted for administrator review.')
      setSelectedDocIds(new Set())
      await loadData()
    } catch (err) {
      setSubmitError(err?.message || 'Could not submit your clinic registration.')
    } finally {
      setSubmitting(false)
    }
  }

  const handleRequestDeletion = async () => {
    if (deleting || !submission?.submissionId) return
    setDeleting(true)
    setDeleteFeedback('')
    try {
      await requestClinicRegistrationDeletion({ submissionId: submission.submissionId })
      setDeleteFeedback('Deletion request submitted.')
      await loadData()
    } catch (err) {
      setDeleteFeedback(err?.message || 'Deletion requests are temporarily unavailable.')
    } finally {
      setDeleting(false)
    }
  }

  return (
    <div className="patient-dashboard">
      <PatientDashboardTopbar />
      <div className="patient-dashboard-shell">
        <PatientSidebar activePage="clinic-registration" />
        <main className="patient-dashboard-main patient-pcr-main">
          <div className="patient-pcr-heading">
            <div>
              <a href="/patient/dashboard" className="patient-profile-back">
                <Icon name="arrow" size={15} />Back to Dashboard
              </a>
              <span className="patient-overline">CLINIC VERIFICATION</span>
              <h1>Clinic Registration</h1>
              <p>Upload your clinic registration card and supporting documents to unlock appointment booking.</p>
            </div>
          </div>

          {loadError ? (
            <div className="patient-pcr-alert error" role="alert">
              {loadError}
            </div>
          ) : loading ? (
            <p role="status">Loading your clinic registration status…</p>
          ) : (
            <>
              <section className="patient-pcr-panel" aria-label="Registration status">
                <div className="patient-pcr-status-row">
                  <div>
                    <span className="patient-overline">VERIFICATION STATUS</span>
                    <h2>Profile status: {statusMeta.label}</h2>
                  </div>
                  <span className={`patient-pcr-badge ${statusMeta.tone}`}>{statusMeta.label}</span>
                </div>

                {!submission && (
                  <div className="patient-pcr-alert info">
                    You have not submitted your clinic registration documents yet. Upload your clinic registration card below to submit for verification.
                  </div>
                )}

                {submission?.status === 'under_review' && (
                  <div className="patient-pcr-alert info" role="status">
                    Submission #{submission.versionNumber} was submitted on {formatDateTime(submission.submittedAt || submission.createdAt)} and is currently under review by an administrator.
                  </div>
                )}

                {submission?.status === 'approved' && (
                  <div className="patient-pcr-alert success" role="status">
                    Your clinic registration (Submission #{submission.versionNumber}) is approved. You can book appointments and appointment offers.
                  </div>
                )}

                {submission?.status === 'rejected' && (
                  <div className="patient-pcr-alert error" role="alert">
                    <strong>Submission #{submission.versionNumber} was rejected:</strong>{' '}
                    {submission.feedback || 'No reason provided.'}
                    <br />
                    <small>You may upload new documents or reuse documents from this rejected submission to resubmit.</small>
                  </div>
                )}

                {submission && submission.status !== 'under_review' && (
                  <div>
                    <button
                      type="button"
                      className="patient-pcr-btn secondary"
                      onClick={handleRequestDeletion}
                      disabled={deleting}
                    >
                      {deleting ? 'Checking…' : 'Request document deletion'}
                    </button>
                    {deleteFeedback && (
                      <p className="patient-pcr-alert info" role="status" style={{ marginTop: 10 }}>
                        {deleteFeedback}
                      </p>
                    )}
                  </div>
                )}
              </section>

              {canSubmit && (
                <section className="patient-pcr-panel" aria-label="Upload registration document">
                  <div>
                    <span className="patient-overline">STEP 1 · UPLOAD DOCUMENTS</span>
                    <h2>Upload Document</h2>
                  </div>
                  <form className="patient-pcr-upload-form" onSubmit={handleUpload}>
                    <label className="patient-pcr-field">
                      Document type
                      <select
                        value={documentKind}
                        onChange={e => setDocumentKind(e.target.value)}
                        disabled={uploading}
                      >
                        {PCRI_DOCUMENT_KINDS.map(kind => (
                          <option key={kind.value} value={kind.value}>{kind.label}</option>
                        ))}
                      </select>
                    </label>
                    <label className="patient-pcr-field">
                      File (PDF, JPEG, or PNG, max 5 MB)
                      <input
                        ref={fileInputRef}
                        type="file"
                        accept=".pdf,application/pdf,image/jpeg,image/png"
                        onChange={e => setSelectedFile(e.target.files?.[0] ?? null)}
                        disabled={uploading}
                      />
                    </label>
                    <button type="submit" className="patient-pcr-btn" disabled={uploading}>
                      {uploading ? 'Uploading…' : 'Upload document'}
                    </button>
                  </form>
                  {uploadError && <div className="patient-pcr-alert error" role="alert">{uploadError}</div>}
                  {uploadSuccess && <div className="patient-pcr-alert success" role="status">{uploadSuccess}</div>}
                </section>
              )}

              <section className="patient-pcr-panel" aria-label="Uploaded documents">
                <div>
                  <span className="patient-overline">{canSubmit ? 'STEP 2 · SELECT & SUBMIT' : 'ATTACHED DOCUMENTS'}</span>
                  <h2>Your Registration Documents</h2>
                </div>

                {documents.length === 0 ? (
                  <p>No registration documents uploaded yet.</p>
                ) : (
                  <div className="patient-pcr-doc-list">
                    {documents.map(doc => {
                      const checked = selectedDocIds.has(doc.documentId)
                      return (
                        <div key={doc.documentId} className="patient-pcr-doc-item">
                          <div className="patient-pcr-doc-select">
                            {canSubmit && (
                              <input
                                type="checkbox"
                                checked={checked}
                                disabled={!doc.reusable || submitting}
                                onChange={() => toggleDocSelection(doc.documentId)}
                                aria-label={`Select ${doc.originalFilename}`}
                              />
                            )}
                            <div className="patient-pcr-doc-meta">
                              <strong>{doc.originalFilename}</strong>
                              <small>
                                {KIND_LABELS[doc.documentKind] || doc.documentKind} · {formatBytes(doc.sizeBytes)} · Uploaded {formatDateTime(doc.createdAt)}
                                {canSubmit && !doc.reusable ? ' · Not reusable (from an earlier submission)' : ''}
                              </small>
                            </div>
                          </div>
                          <div className="patient-pcr-doc-actions">
                            <a
                              className="patient-pcr-link"
                              href={getClinicRegistrationDocumentFileUrl(doc.documentId)}
                              target="_blank"
                              rel="noopener noreferrer"
                            >
                              View document
                            </a>
                          </div>
                        </div>
                      )
                    })}
                  </div>
                )}

                {canSubmit && (
                  <>
                    {submitError && <div className="patient-pcr-alert error" role="alert">{submitError}</div>}
                    {submitSuccess && <div className="patient-pcr-alert success" role="status">{submitSuccess}</div>}
                    <div>
                      <button
                        type="button"
                        className="patient-pcr-btn"
                        onClick={handleSubmitRegistration}
                        disabled={submitting || selectedDocs.length === 0}
                      >
                        {submitting ? 'Submitting…' : submission?.status === 'rejected' ? 'Resubmit for review' : 'Submit for review'}
                      </button>
                    </div>
                  </>
                )}
              </section>
            </>
          )}
        </main>
      </div>
    </div>
  )
}
