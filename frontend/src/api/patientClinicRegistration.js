import { apiGet, apiPost } from './client.js'

const BASE_PATH = '/api/patient/clinic-registration'

export const PCRI_DOCUMENT_KINDS = Object.freeze([
  { value: 'clinic_registration_card', label: 'Clinic registration card (Required)' },
  { value: 'medical_document', label: 'Medical document' },
  { value: 'identity_document', label: 'Identity document' },
  { value: 'other_supporting_document', label: 'Other supporting document' },
])

export const PCRI_ALLOWED_MIME_TYPES = new Set([
  'application/pdf',
  'image/jpeg',
  'image/png',
])

export const PCRI_MAX_FILE_BYTES = 5 * 1024 * 1024

export function mapProfileRegistrationStatus(submission) {
  if (!submission) {
    return Object.freeze({
      code: 'pending_verification',
      label: 'Pending verification',
      tone: 'pending',
    })
  }
  if (submission.status === 'approved') {
    return Object.freeze({
      code: 'active',
      label: 'Approved (Active)',
      tone: 'approved',
    })
  }
  if (submission.status === 'rejected') {
    return Object.freeze({
      code: 'rejected',
      label: 'Rejected',
      tone: 'rejected',
    })
  }
  if (submission.status === 'under_review') {
    return Object.freeze({
      code: 'under_review',
      label: 'Under review',
      tone: 'under-review',
    })
  }
  return Object.freeze({
    code: 'pending_verification',
    label: 'Pending verification',
    tone: 'pending',
  })
}

export async function fetchClinicRegistrationStatus() {
  const payload = await apiGet(`${BASE_PATH}/status`)
  return {
    submission: payload?.submission ?? null,
    profileStatus: payload?.profileStatus ?? 'pending_verification',
  }
}

export async function fetchClinicRegistrationDocuments() {
  const payload = await apiGet(`${BASE_PATH}/documents`)
  return Array.isArray(payload?.documents) ? payload.documents : []
}

export async function uploadClinicRegistrationDocument({ file, documentKind }) {
  if (!file) {
    throw new Error('Select a document file to upload.')
  }
  if (!documentKind) {
    throw new Error('Select a document type.')
  }
  const formData = new FormData()
  formData.append('documentKind', documentKind)
  formData.append('file', file)
  return apiPost(`${BASE_PATH}/upload`, formData, { timeoutMs: 20000 })
}

export async function submitClinicRegistration({ documentIds }) {
  if (!Array.isArray(documentIds) || documentIds.length === 0) {
    throw new Error('Select at least one document to submit.')
  }
  return apiPost(`${BASE_PATH}/submit`, {
    documentIds: documentIds.map(id => String(id)),
  })
}

export async function requestClinicRegistrationDeletion({ submissionId }) {
  if (!submissionId) {
    throw new Error('A submission ID is required.')
  }
  return apiPost(`${BASE_PATH}/deletion-request`, {
    submissionId: String(submissionId),
  })
}

export function getClinicRegistrationDocumentFileUrl(documentId) {
  return `${BASE_PATH}/documents/${encodeURIComponent(String(documentId))}/file`
}

export async function fetchAdminClinicRegistrations({ status = 'all', page = 1, limit = 20 } = {}) {
  const params = new URLSearchParams()
  if (status) params.set('status', status)
  if (page) params.set('page', String(page))
  if (limit) params.set('limit', String(limit))
  const payload = await apiGet(`${BASE_PATH}/submissions?${params.toString()}`)
  return {
    submissions: Array.isArray(payload?.submissions) ? payload.submissions : [],
    pagination: payload?.pagination ?? { page: 1, limit: 20, total: 0, totalPages: 1 },
  }
}

export async function fetchAdminClinicRegistrationDetail(submissionId) {
  if (!submissionId) {
    throw new Error('A submission ID is required.')
  }
  const payload = await apiGet(`${BASE_PATH}/submissions/${encodeURIComponent(String(submissionId))}`)
  return payload?.submission ?? null
}

export async function reviewClinicRegistration({ submissionId, decision, feedback = null }) {
  if (!submissionId) {
    throw new Error('A submission ID is required.')
  }
  if (decision !== 'approved' && decision !== 'rejected') {
    throw new Error('Decision must be approved or rejected.')
  }
  if (decision === 'rejected' && (!feedback || !String(feedback).trim())) {
    throw new Error('Rejection requires a non-empty reason.')
  }
  return apiPost(`${BASE_PATH}/review`, {
    submissionId: String(submissionId),
    decision,
    ...(decision === 'rejected' ? { feedback: String(feedback).trim() } : {}),
  })
}
