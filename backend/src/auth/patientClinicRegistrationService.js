import { withTransaction } from '../db/transaction.js'

const MAX_DATABASE_ID = 9_223_372_036_854_775_807n
const ALLOWED_DOCUMENT_KINDS = new Set([
  'clinic_registration_card',
  'medical_document',
  'identity_document',
  'other_supporting_document',
])
const ALLOWED_SUBMISSION_STATUSES = new Set(['under_review', 'approved', 'rejected'])

export class PatientClinicRegistrationError extends Error {
  constructor(message, status = 400, code = 'pcr_error') {
    super(message)
    this.name = 'PatientClinicRegistrationError'
    this.status = status
    this.code = code
  }
}

export function mapSubmissionToProfileStatus(submission) {
  if (!submission) return 'pending_verification'
  if (submission.status === 'approved') return 'active'
  if (submission.status === 'rejected') return 'rejected'
  if (submission.status === 'under_review') return 'under_review'
  return 'pending_verification'
}

function normalizeId(value, label) {
  let id
  if (typeof value === 'bigint') id = value
  else if (typeof value === 'number' && Number.isSafeInteger(value)) id = BigInt(value)
  else if (typeof value === 'string' && /^\d+$/.test(value.trim())) id = BigInt(value.trim())
  else throw new TypeError(`${label} must be a positive PostgreSQL BIGINT.`)

  if (id < 1n || id > MAX_DATABASE_ID) throw new TypeError(`${label} must be a positive PostgreSQL BIGINT.`)
  return id.toString()
}

function normalizeProfileId(value, label) {
  let id
  if (typeof value === 'bigint') id = value
  else if (typeof value === 'number' && Number.isSafeInteger(value)) id = BigInt(value)
  else if (typeof value === 'string' && /^\d+$/.test(value.trim())) id = BigInt(value.trim())
  else throw new TypeError(`${label} must be a positive PostgreSQL BIGINT.`)

  if (id < 1n || id > MAX_DATABASE_ID) throw new TypeError(`${label} must be a positive PostgreSQL BIGINT.`)
  return id.toString()
}

function mapSubmissionDbError(error) {
  const message = String(error?.message || '')
  if (message.includes('already under review')) {
    return new PatientClinicRegistrationError('A submission is already under review.', 409, 'submission_under_review')
  }
  if (message.includes('Cannot resubmit after approval')) {
    return new PatientClinicRegistrationError('Cannot resubmit after approval.', 409, 'already_approved')
  }
  if (message.includes('clinic_registration_card')) {
    return new PatientClinicRegistrationError(
      'Submission must include exactly one clinic registration card document.',
      400,
      'missing_card',
    )
  }
  if (message.includes('at least one document')) {
    return new PatientClinicRegistrationError('Select at least one document to submit.', 400, 'missing_documents')
  }
  if (message.includes('does not exist')) {
    return new PatientClinicRegistrationError('One or more selected documents were not found.', 404, 'document_not_found')
  }
  if (message.includes('does not belong to patient profile')) {
    return new PatientClinicRegistrationError('You can only attach your own uploaded documents.', 403, 'document_forbidden')
  }
  if (message.includes('pending deletion')) {
    return new PatientClinicRegistrationError('A selected document is unavailable for attachment.', 409, 'document_pending_deletion')
  }
  if (message.includes('cannot be reused') || message.includes('older document') || message.includes('already attached')) {
    return new PatientClinicRegistrationError(
      'Documents may only be reused from your immediately preceding rejected submission.',
      400,
      'document_reuse_not_allowed',
    )
  }
  return error
}

/** Patient Clinic Registration Verification (PCRI) service.
 *
 * All mutating operations run inside `withTransaction` so review, notification,
 * and audit writes commit or roll back together. Ownership is always derived
 * from the authenticated session (userId), never from client-supplied IDs.
 */
export function createPatientClinicRegistrationService({
  pool,
  patientNotificationService,
  auditService,
  documentStorage,
  now = () => new Date(),
} = {}) {
  if (!pool || typeof pool.connect !== 'function') {
    throw new TypeError('A PostgreSQL pool with connect() is required.')
  }
  if (!patientNotificationService
    || typeof patientNotificationService.createNotificationOnClient !== 'function') {
    throw new TypeError('A patient notification service with createNotificationOnClient() is required.')
  }
  if (!auditService || typeof auditService.record !== 'function') {
    throw new TypeError('An audit service with record() is required.')
  }
  if (!documentStorage
    || typeof documentStorage.storeDocument !== 'function'
    || typeof documentStorage.getDocument !== 'function'
    || typeof documentStorage.listDocuments !== 'function') {
    throw new TypeError('A document storage service is required.')
  }

  /** Resolve an authenticated userId to their patient_profile_id. */
  async function resolvePatientProfileId(client, userId) {
    const normalizedUserId = normalizeId(userId, 'User ID')
    const { rows } = await client.query(`
      SELECT p.id::text AS patient_profile_id
        FROM public.users AS u
        JOIN public.patient_profiles AS p ON p.user_id = u.id
       WHERE u.id = $1
         AND u.role = 'patient'
         AND u.status = 'active'
       LIMIT 1
    `, [normalizedUserId])
    if (rows.length === 0) return null
    return rows[0].patient_profile_id
  }

  /** Verify caller is an active admin or super_admin. */
  async function resolveActiveAdmin(client, userId) {
    const normalizedUserId = normalizeId(userId, 'Reviewer User ID')
    const { rows } = await client.query(`
      SELECT id::text AS user_id, role
        FROM public.users
       WHERE id = $1
         AND role IN ('admin', 'super_admin')
         AND status = 'active'
       LIMIT 1
    `, [normalizedUserId])
    return rows[0] ?? null
  }

  /** Check whether an authenticated user has an approved PCRI submission. */
  async function checkApproval(userId) {
    const normalizedUserId = normalizeId(userId, 'User ID')
    return withTransaction(pool, async client => {
      const patientProfileId = await resolvePatientProfileId(client, normalizedUserId)
      if (!patientProfileId) return false
      return isClinicRegistrationApproved(client, patientProfileId)
    })
  }

  async function isClinicRegistrationApproved(client, patientProfileId) {
    const normalizedProfileId = normalizeProfileId(patientProfileId, 'Patient profile ID')
    const { rows } = await client.query(`
      SELECT id::text AS submission_id
        FROM public.patient_clinic_registration_submissions
       WHERE patient_profile_id = $1
         AND status = 'approved'
       LIMIT 1
    `, [normalizedProfileId])
    return rows.length > 0
  }

  /** Get the current submission status for an authenticated patient (by userId). */
  async function getSubmissionStatus(userId) {
    const normalizedUserId = normalizeId(userId, 'User ID')
    return withTransaction(pool, async client => {
      const patientProfileId = await resolvePatientProfileId(client, normalizedUserId)
      if (!patientProfileId) return null

      const { rows } = await client.query(`
        SELECT s.id::text AS submission_id,
               s.version_number,
               s.status,
               s.attachment_sealed,
               s.submitted_at,
               s.created_at,
               s.updated_at,
               r.decision AS review_decision,
               r.feedback AS review_feedback,
               r.reviewed_at
          FROM public.patient_clinic_registration_submissions AS s
          LEFT JOIN public.patient_clinic_registration_reviews AS r
            ON r.submission_id = s.id
         WHERE s.patient_profile_id = $1
         ORDER BY s.version_number DESC
         LIMIT 1
      `, [patientProfileId])
      if (rows.length === 0) return null

      const row = rows[0]
      const { rows: docRows } = await client.query(`
        SELECT d.id::text AS document_id,
               d.document_kind,
               d.original_filename,
               d.media_type,
               d.size_bytes,
               d.created_at
          FROM public.patient_clinic_registration_submission_documents AS sd
          JOIN public.patient_clinic_registration_documents AS d
            ON d.id = sd.document_id
         WHERE sd.submission_id = $1
         ORDER BY d.id ASC
      `, [row.submission_id])

      return Object.freeze({
        submissionId: row.submission_id,
        versionNumber: Number(row.version_number),
        status: row.status,
        profileStatus: mapSubmissionToProfileStatus(row),
        attachmentSealed: row.attachment_sealed === true,
        feedback: row.review_feedback ?? null,
        reviewedAt: row.reviewed_at ?? null,
        submittedAt: row.submitted_at ?? null,
        createdAt: row.created_at,
        updatedAt: row.updated_at,
        documents: Object.freeze(docRows.map(doc => Object.freeze({
          documentId: doc.document_id,
          documentKind: doc.document_kind,
          originalFilename: doc.original_filename,
          mediaType: doc.media_type,
          sizeBytes: Number(doc.size_bytes),
          createdAt: doc.created_at,
        }))),
      })
    })
  }

  /** Submit a clinic registration with documents. */
  async function submitRegistration(userId, documentIds = []) {
    const normalizedUserId = normalizeId(userId, 'User ID')
    if (!Array.isArray(documentIds) || documentIds.length === 0) {
      throw new PatientClinicRegistrationError('Select at least one document to submit.', 400, 'missing_documents')
    }

    let normalizedDocIds
    try {
      normalizedDocIds = documentIds.map(id => normalizeId(id, 'Document ID'))
    } catch (error) {
      throw new PatientClinicRegistrationError(error.message, 400, 'invalid_document_id')
    }

    return withTransaction(pool, async client => {
      const patientProfileId = await resolvePatientProfileId(client, normalizedUserId)
      if (!patientProfileId) {
        throw new PatientClinicRegistrationError('Authenticated patient has no active patient profile.', 403, 'patient_profile_missing')
      }

      let submissionId
      try {
        const { rows } = await client.query(`
          SELECT public.create_patient_clinic_registration_submission($1::bigint, $2::bigint[])
            AS submission_id
        `, [patientProfileId, normalizedDocIds])
        submissionId = rows[0].submission_id
      } catch (error) {
        throw mapSubmissionDbError(error)
      }

      const { rows: versionRows } = await client.query(`
        SELECT version_number
          FROM public.patient_clinic_registration_submissions
         WHERE id = $1
         LIMIT 1
      `, [submissionId])
      const versionNumber = Number(versionRows[0]?.version_number ?? 1)

      await auditService.record({
        userId: normalizedUserId,
        eventType: 'patient_registration_submitted',
        success: true,
        metadata: {
          patientId: normalizedUserId,
          submissionId: String(submissionId),
          versionNumber,
        },
      }, { queryable: client })

      return Object.freeze({
        submissionId: String(submissionId),
        versionNumber,
        status: 'under_review',
      })
    })
  }

  /** Review a submission (approve or reject). Any active admin or super_admin may review. */
  async function reviewSubmission(submissionId, decision, feedback, reviewerUserId) {
    let normalizedSubmissionId
    let normalizedReviewerId
    try {
      normalizedSubmissionId = normalizeId(submissionId, 'Submission ID')
      normalizedReviewerId = normalizeId(reviewerUserId, 'Reviewer User ID')
    } catch (error) {
      throw new PatientClinicRegistrationError(error.message, 400, 'invalid_id')
    }

    if (decision !== 'approved' && decision !== 'rejected') {
      throw new PatientClinicRegistrationError('Decision must be approved or rejected.', 400, 'invalid_decision')
    }
    const trimmedFeedback = typeof feedback === 'string' ? feedback.trim() : ''
    if (decision === 'rejected' && !trimmedFeedback) {
      throw new PatientClinicRegistrationError('Rejection requires a non-empty reason.', 400, 'missing_feedback')
    }
    if (decision === 'approved' && trimmedFeedback) {
      throw new PatientClinicRegistrationError('Approved submission must not have review feedback.', 400, 'unexpected_feedback')
    }

    return withTransaction(pool, async client => {
      const admin = await resolveActiveAdmin(client, normalizedReviewerId)
      if (!admin) {
        throw new PatientClinicRegistrationError('An active administrator account is required to review submissions.', 403, 'forbidden')
      }

      // Lock the submission and resolve both patient_profile_id and user_id
      const { rows } = await client.query(`
        SELECT s.patient_profile_id::text AS patient_profile_id,
               s.status,
               p.user_id::text AS patient_user_id
          FROM public.patient_clinic_registration_submissions AS s
          JOIN public.patient_profiles AS p ON p.id = s.patient_profile_id
         WHERE s.id = $1
         FOR UPDATE OF s
      `, [normalizedSubmissionId])

      if (rows.length === 0) {
        throw new PatientClinicRegistrationError('Submission not found.', 404, 'submission_not_found')
      }
      const submission = rows[0]
      if (submission.status !== 'under_review') {
        throw new PatientClinicRegistrationError('Submission is not under review.', 409, 'not_under_review')
      }

      const patientProfileId = submission.patient_profile_id
      const patientUserId = submission.patient_user_id
      const finalFeedback = decision === 'rejected' ? trimmedFeedback : null

      await client.query(`
        SELECT public.review_patient_clinic_registration_submission(
          $1::bigint, $2::bigint, $3::text, $4::text, $5::bigint
        )
      `, [normalizedSubmissionId, patientProfileId, decision, finalFeedback, normalizedReviewerId])

      const eventType = decision === 'approved'
        ? 'patient_registration_approved'
        : 'patient_registration_rejected'

      await auditService.record({
        userId: normalizedReviewerId,
        eventType,
        success: true,
        metadata: {
          patientId: patientUserId,
          submissionId: String(normalizedSubmissionId),
          reviewerUserId: normalizedReviewerId,
        },
      }, { queryable: client })

      await patientNotificationService.createNotificationOnClient(client, {
        patientId: patientUserId,
        type: eventType,
        title: decision === 'approved'
          ? 'Clinic registration approved'
          : 'Clinic registration rejected',
        message: decision === 'approved'
          ? 'Your clinic registration has been approved. You can now book appointments.'
          : finalFeedback,
        idempotencyKey: `patient_registration_${decision}:${normalizedSubmissionId}`,
      })

      return Object.freeze({
        submissionId: String(normalizedSubmissionId),
        decision,
        feedback: finalFeedback,
      })
    })
  }

  /** Request deletion of a finalized submission (fail-closed while physical cleanup is disabled). */
  async function requestDeletion(submissionId, userId) {
    const normalizedUserId = normalizeId(userId, 'User ID')
    const normalizedSubmissionId = normalizeId(submissionId, 'Submission ID')

    return withTransaction(pool, async client => {
      const patientProfileId = await resolvePatientProfileId(client, normalizedUserId)
      if (!patientProfileId) {
        throw new TypeError('Authenticated patient has no patient profile.')
      }

      await client.query(`
        SELECT public.request_patient_clinic_registration_deletion(
          $1::bigint, $2::bigint
        )
      `, [normalizedSubmissionId, patientProfileId])

      await auditService.record({
        userId: normalizedUserId,
        eventType: 'patient_registration_deletion_requested',
        success: true,
        metadata: {
          patientId: normalizedUserId,
          submissionId: String(normalizedSubmissionId),
        },
      }, { queryable: client })

      return Object.freeze({ submissionId: String(normalizedSubmissionId) })
    })
  }

  /** Upload and store a document, inserting metadata. Returns safe document metadata. */
  async function uploadDocument(userId, { buffer, originalFilename, mimeType, documentKind }) {
    const normalizedUserId = normalizeId(userId, 'User ID')
    if (!ALLOWED_DOCUMENT_KINDS.has(documentKind)) {
      throw new PatientClinicRegistrationError('documentKind is required and must be valid.', 400, 'invalid_document_kind')
    }

    return withTransaction(pool, async client => {
      const patientProfileId = await resolvePatientProfileId(client, normalizedUserId)
      if (!patientProfileId) {
        throw new PatientClinicRegistrationError('Authenticated patient has no active patient profile.', 403, 'patient_profile_missing')
      }

      let stored
      try {
        stored = await documentStorage.storeDocument(buffer, originalFilename, mimeType, normalizedUserId)
      } catch (error) {
        throw new PatientClinicRegistrationError(error.message, 400, 'invalid_document')
      }

      const { rows } = await client.query(`
        INSERT INTO public.patient_clinic_registration_documents (
          patient_profile_id, uploaded_by_user_id, document_kind,
          original_filename, media_type, file_extension, size_bytes,
          storage_key, sha256_hex, created_at, deletion_pending
        )
        VALUES ($1::bigint, $2::bigint, $3::text, $4::text, $5::text, $6::text, $7::bigint, $8::text, $9::text, now(), false)
        RETURNING id::text AS document_id, created_at
      `, [
        patientProfileId,
        normalizedUserId,
        documentKind,
        stored.originalFilename,
        stored.mimeType,
        stored.fileExtension,
        stored.sizeBytes,
        stored.storageKey,
        stored.sha256Hex,
      ])

      return Object.freeze({
        documentId: rows[0].document_id,
        documentKind,
        originalFilename: stored.originalFilename,
        mediaType: stored.mimeType,
        sizeBytes: stored.sizeBytes,
        createdAt: rows[0].created_at,
      })
    })
  }

  /** List documents for a patient profile, including reusability status. */
  async function listDocuments(userId) {
    const normalizedUserId = normalizeId(userId, 'User ID')
    return withTransaction(pool, async client => {
      const patientProfileId = await resolvePatientProfileId(client, normalizedUserId)
      if (!patientProfileId) return []

      const { rows: latestRows } = await client.query(`
        SELECT id::text AS submission_id, status, submitted_at
          FROM public.patient_clinic_registration_submissions
         WHERE patient_profile_id = $1
         ORDER BY version_number DESC
         LIMIT 1
      `, [patientProfileId])
      const latest = latestRows[0] ?? null

      const { rows } = await client.query(`
        SELECT d.id::text AS document_id,
               d.document_kind,
               d.original_filename,
               d.media_type,
               d.file_extension,
               d.size_bytes,
               d.created_at,
               d.deletion_pending,
               d.deletion_confirmed,
               COALESCE(
                 (SELECT array_agg(sd.submission_id::text ORDER BY sd.submission_id)
                    FROM public.patient_clinic_registration_submission_documents AS sd
                   WHERE sd.document_id = d.id),
                 ARRAY[]::text[]
               ) AS attached_submission_ids
          FROM public.patient_clinic_registration_documents AS d
         WHERE d.patient_profile_id = $1
         ORDER BY d.created_at DESC, d.id DESC
      `, [patientProfileId])

      return rows.map(row => {
        const attachedIds = Array.isArray(row.attached_submission_ids) ? row.attached_submission_ids : []
        const isPendingOrConfirmed = row.deletion_pending === true || row.deletion_confirmed === true
        let reusable = false
        if (!isPendingOrConfirmed) {
          if (attachedIds.length === 0) {
            if (!latest || !latest.submitted_at || new Date(row.created_at) >= new Date(latest.submitted_at)) {
              reusable = true
            }
          } else if (latest && latest.status === 'rejected') {
            reusable = attachedIds.every(id => id === latest.submission_id)
          }
        }
        return Object.freeze({
          documentId: row.document_id,
          documentKind: row.document_kind,
          originalFilename: row.original_filename,
          mediaType: row.media_type,
          fileExtension: row.file_extension,
          sizeBytes: Number(row.size_bytes),
          createdAt: row.created_at,
          deletionPending: row.deletion_pending === true,
          reusable,
        })
      })
    })
  }

  /** Get a document for authorized download/preview (owning patient or any active admin). */
  async function getDocument(documentIdOrKey, requestingUserId) {
    const normalizedUserId = normalizeId(requestingUserId, 'User ID')
    const lookup = typeof documentIdOrKey === 'string' ? documentIdOrKey.trim() : String(documentIdOrKey ?? '')
    if (!lookup) {
      throw new PatientClinicRegistrationError('Document identifier is required.', 400, 'invalid_document_id')
    }

    const isStorageKey = /^pcr_[a-z0-9_]+$/.test(lookup)
    const numericId = isStorageKey ? null : normalizeId(lookup, 'Document ID')

    const record = await withTransaction(pool, async client => {
      const { rows: userRows } = await client.query(`
        SELECT u.id::text AS user_id,
               u.role,
               p.id::text AS patient_profile_id
          FROM public.users AS u
          LEFT JOIN public.patient_profiles AS p ON p.user_id = u.id
         WHERE u.id = $1
           AND u.status = 'active'
         LIMIT 1
      `, [normalizedUserId])

      const actor = userRows[0] ?? null
      if (!actor || !['patient', 'admin', 'super_admin'].includes(actor.role)) {
        throw new PatientClinicRegistrationError('You do not have permission to access this document.', 403, 'forbidden')
      }

      const { rows: docRows } = await client.query(
        isStorageKey
          ? `SELECT id::text AS document_id, patient_profile_id::text AS patient_profile_id,
                    storage_key, original_filename, media_type, document_kind
               FROM public.patient_clinic_registration_documents
              WHERE storage_key = $1
              LIMIT 1`
          : `SELECT id::text AS document_id, patient_profile_id::text AS patient_profile_id,
                    storage_key, original_filename, media_type, document_kind
               FROM public.patient_clinic_registration_documents
              WHERE id = $1::bigint
              LIMIT 1`,
        [isStorageKey ? lookup : numericId],
      )

      const docRow = docRows[0] ?? null
      if (!docRow) return null

      if (actor.role === 'patient' && docRow.patient_profile_id !== actor.patient_profile_id) {
        throw new PatientClinicRegistrationError('You do not have permission to access this document.', 403, 'forbidden')
      }

      return docRow
    })

    if (!record) return null

    const file = await documentStorage.getDocument(record.storage_key, normalizedUserId)
    if (!file) return null

    return Object.freeze({
      documentId: record.document_id,
      documentKind: record.document_kind,
      originalFilename: record.original_filename || file.originalFilename,
      mimeType: record.media_type || file.mimeType,
      sizeBytes: file.sizeBytes,
      buffer: file.buffer,
    })
  }

  /** List PCRI submissions for admin review (any active admin or super_admin). */
  async function listSubmissionsForAdmin({ status = 'all', page = 1, limit = 20 } = {}) {
    const normalizedStatus = typeof status === 'string' ? status.trim().toLowerCase() : 'all'
    if (normalizedStatus !== 'all' && !ALLOWED_SUBMISSION_STATUSES.has(normalizedStatus)) {
      throw new PatientClinicRegistrationError('Invalid submission status filter.', 400, 'invalid_status')
    }
    const parsedPage = Number.isInteger(Number(page)) && Number(page) >= 1 ? Number(page) : 1
    const parsedLimit = Number.isInteger(Number(limit)) && Number(limit) >= 1 && Number(limit) <= 100 ? Number(limit) : 20
    const offset = (parsedPage - 1) * parsedLimit

    return withTransaction(pool, async client => {
      const params = []
      let whereSql = ''
      if (normalizedStatus !== 'all') {
        params.push(normalizedStatus)
        whereSql = 'WHERE s.status = $1'
      }

      const { rows: countRows } = await client.query(`
        SELECT COUNT(*)::int AS total
          FROM public.patient_clinic_registration_submissions AS s
        ${whereSql}
      `, params)
      const total = Number(countRows[0]?.total ?? 0)

      const pageParams = [...params, parsedLimit, offset]
      const { rows } = await client.query(`
        SELECT s.id::text AS submission_id,
               s.patient_profile_id::text AS patient_profile_id,
               s.version_number,
               s.status,
               s.submitted_at,
               s.created_at,
               s.updated_at,
               u.id::text AS patient_user_id,
               u.first_name,
               u.last_name,
               u.email,
               r.decision AS review_decision,
               r.feedback AS review_feedback,
               r.reviewed_at,
               (SELECT COUNT(*)::int
                  FROM public.patient_clinic_registration_submission_documents AS sd
                 WHERE sd.submission_id = s.id) AS document_count
          FROM public.patient_clinic_registration_submissions AS s
          JOIN public.patient_profiles AS p ON p.id = s.patient_profile_id
          JOIN public.users AS u ON u.id = p.user_id
          LEFT JOIN public.patient_clinic_registration_reviews AS r ON r.submission_id = s.id
        ${whereSql}
         ORDER BY CASE WHEN s.status = 'under_review' THEN 0 ELSE 1 END,
                  s.submitted_at DESC NULLS LAST,
                  s.id DESC
         LIMIT $${params.length + 1} OFFSET $${params.length + 2}
      `, pageParams)

      return Object.freeze({
        submissions: Object.freeze(rows.map(row => Object.freeze({
          submissionId: row.submission_id,
          patientProfileId: row.patient_profile_id,
          patientUserId: row.patient_user_id,
          patientName: `${row.first_name || ''} ${row.last_name || ''}`.trim() || row.email,
          patientEmail: row.email,
          versionNumber: Number(row.version_number),
          status: row.status,
          documentCount: Number(row.document_count ?? 0),
          feedback: row.review_feedback ?? null,
          reviewedAt: row.reviewed_at ?? null,
          submittedAt: row.submitted_at ?? null,
          createdAt: row.created_at,
        }))),
        pagination: Object.freeze({
          page: parsedPage,
          limit: parsedLimit,
          total,
          totalPages: Math.max(1, Math.ceil(total / parsedLimit)),
        }),
      })
    })
  }

  /** Get full PCRI submission details and attached documents metadata for admin review. */
  async function getSubmissionDetailForAdmin(submissionId) {
    const normalizedSubmissionId = normalizeId(submissionId, 'Submission ID')
    return withTransaction(pool, async client => {
      const { rows } = await client.query(`
        SELECT s.id::text AS submission_id,
               s.patient_profile_id::text AS patient_profile_id,
               s.version_number,
               s.status,
               s.attachment_sealed,
               s.source_submission_id::text AS source_submission_id,
               s.submitted_at,
               s.created_at,
               s.updated_at,
               u.id::text AS patient_user_id,
               u.first_name,
               u.last_name,
               u.email,
               u.phone,
               r.decision AS review_decision,
               r.feedback AS review_feedback,
               r.reviewed_at,
               r.reviewer_user_id::text AS reviewer_user_id
          FROM public.patient_clinic_registration_submissions AS s
          JOIN public.patient_profiles AS p ON p.id = s.patient_profile_id
          JOIN public.users AS u ON u.id = p.user_id
          LEFT JOIN public.patient_clinic_registration_reviews AS r ON r.submission_id = s.id
         WHERE s.id = $1
         LIMIT 1
      `, [normalizedSubmissionId])

      if (rows.length === 0) return null
      const row = rows[0]

      const { rows: docRows } = await client.query(`
        SELECT d.id::text AS document_id,
               d.document_kind,
               d.original_filename,
               d.media_type,
               d.file_extension,
               d.size_bytes,
               d.created_at
          FROM public.patient_clinic_registration_submission_documents AS sd
          JOIN public.patient_clinic_registration_documents AS d
            ON d.id = sd.document_id
         WHERE sd.submission_id = $1
         ORDER BY d.id ASC
      `, [normalizedSubmissionId])

      return Object.freeze({
        submissionId: row.submission_id,
        patientProfileId: row.patient_profile_id,
        patientUserId: row.patient_user_id,
        patientName: `${row.first_name || ''} ${row.last_name || ''}`.trim() || row.email,
        patientEmail: row.email,
        patientPhone: row.phone ?? null,
        versionNumber: Number(row.version_number),
        status: row.status,
        attachmentSealed: row.attachment_sealed === true,
        sourceSubmissionId: row.source_submission_id ?? null,
        feedback: row.review_feedback ?? null,
        reviewedAt: row.reviewed_at ?? null,
        reviewerUserId: row.reviewer_user_id ?? null,
        submittedAt: row.submitted_at ?? null,
        createdAt: row.created_at,
        documents: Object.freeze(docRows.map(doc => Object.freeze({
          documentId: doc.document_id,
          documentKind: doc.document_kind,
          originalFilename: doc.original_filename,
          mediaType: doc.media_type,
          fileExtension: doc.file_extension,
          sizeBytes: Number(doc.size_bytes),
          createdAt: doc.created_at,
        }))),
      })
    })
  }

  return Object.freeze({
    submitRegistration,
    reviewSubmission,
    requestDeletion,
    uploadDocument,
    listDocuments,
    getDocument,
    getSubmissionStatus,
    isClinicRegistrationApproved,
    checkApproval,
    listSubmissionsForAdmin,
    getSubmissionDetailForAdmin,
  })
}

export default createPatientClinicRegistrationService
