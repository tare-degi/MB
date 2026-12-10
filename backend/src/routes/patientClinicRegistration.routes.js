import { Router } from 'express'
import multer from 'multer'
import { createRequestRateLimiter } from '../middleware/requestRateLimiter.js'
import {
  PatientClinicRegistrationError,
  mapSubmissionToProfileStatus,
} from '../auth/patientClinicRegistrationService.js'

const upload = multer({
  storage: multer.memoryStorage(),
  limits: { fileSize: 5 * 1024 * 1024 },
  fileFilter: (_req, file, cb) => {
    const allowed = ['application/pdf', 'image/jpeg', 'image/png']
    if (!allowed.includes(file.mimetype)) {
      return cb(new PatientClinicRegistrationError('Unsupported media type. Only PDF, JPEG, and PNG are allowed.', 400, 'unsupported_media_type'))
    }
    return cb(null, true)
  },
})

const ALLOWED_SUBMIT_BODY_KEYS = new Set(['documentIds'])
const ALLOWED_REVIEW_BODY_KEYS = new Set(['submissionId', 'decision', 'feedback'])
const ALLOWED_DELETE_BODY_KEYS = new Set(['submissionId'])
const ALLOWED_UPLOAD_BODY_KEYS = new Set(['documentKind'])
const ALLOWED_DOCUMENT_KINDS = new Set([
  'clinic_registration_card',
  'medical_document',
  'identity_document',
  'other_supporting_document',
])

function safeDownloadFilename(name) {
  const cleaned = String(name || 'document')
    .replace(/["\\\r\n\0]/g, '_')
    .trim()
  return cleaned || 'document'
}

export function createPatientClinicRegistrationRouter({
  patientClinicRegistrationService,
  authMiddleware,
  rateLimiter = null,
} = {}) {
  if (!patientClinicRegistrationService
    || typeof patientClinicRegistrationService.submitRegistration !== 'function'
    || typeof patientClinicRegistrationService.reviewSubmission !== 'function'
    || typeof patientClinicRegistrationService.requestDeletion !== 'function'
    || typeof patientClinicRegistrationService.uploadDocument !== 'function'
    || typeof patientClinicRegistrationService.listDocuments !== 'function'
    || typeof patientClinicRegistrationService.getDocument !== 'function'
    || typeof patientClinicRegistrationService.getSubmissionStatus !== 'function'
    || typeof patientClinicRegistrationService.isClinicRegistrationApproved !== 'function') {
    throw new TypeError('A patient clinic registration service is required.')
  }
  if (!authMiddleware
    || typeof authMiddleware.authenticate !== 'function'
    || typeof authMiddleware.requireRole !== 'function') {
    throw new TypeError('Authentication middleware is required.')
  }

  const router = Router()
  const limiter = rateLimiter ?? createRequestRateLimiter({
    windowMs: 15 * 60 * 1000,
    ipLimit: 30,
  })
  const requirePatient = [authMiddleware.authenticate, authMiddleware.requireRole('patient')]
  const requireAdmin = [authMiddleware.authenticate, authMiddleware.requireRole('admin', 'super_admin')]
  const requirePatientOrAdmin = [authMiddleware.authenticate, authMiddleware.requireRole('patient', 'admin', 'super_admin')]

  // GET /api/patient/clinic-registration/status — current submission status for patient
  router.get('/clinic-registration/status', ...requirePatient, async (req, res, next) => {
    try {
      const status = await patientClinicRegistrationService.getSubmissionStatus(req.auth.userId)
      return res.status(200).json({
        submission: status ?? null,
        profileStatus: mapSubmissionToProfileStatus(status),
      })
    } catch (error) {
      if (error instanceof PatientClinicRegistrationError) {
        return res.status(error.status).json({ error: error.message, code: error.code })
      }
      return next(error)
    }
  })

  // POST /api/patient/clinic-registration/submit — submit registration
  router.post('/clinic-registration/submit', ...requirePatient, limiter, async (req, res, next) => {
    if (!req.body || typeof req.body !== 'object' || Array.isArray(req.body)) {
      return res.status(400).json({ error: 'Provide a submission payload.' })
    }
    for (const key of Object.keys(req.body)) {
      if (!ALLOWED_SUBMIT_BODY_KEYS.has(key)) {
        return res.status(400).json({ error: `Unsupported field: ${key}.` })
      }
    }
    if (!Array.isArray(req.body.documentIds) || req.body.documentIds.length === 0) {
      return res.status(400).json({ error: 'Select at least one document to submit.', code: 'missing_documents' })
    }

    try {
      const result = await patientClinicRegistrationService.submitRegistration(req.auth.userId, req.body.documentIds)
      return res.status(201).json(result)
    } catch (error) {
      if (error instanceof PatientClinicRegistrationError) {
        return res.status(error.status).json({ error: error.message, code: error.code })
      }
      if (error?.message?.includes('already under review')) {
        return res.status(409).json({ error: 'A submission is already under review.', code: 'submission_under_review' })
      }
      if (error?.message?.includes('Cannot resubmit after approval')) {
        return res.status(409).json({ error: 'Cannot resubmit after approval.', code: 'already_approved' })
      }
      if (error?.message?.includes('clinic_registration_card')) {
        return res.status(400).json({ error: 'A clinic registration card is required.', code: 'missing_card' })
      }
      return next(error)
    }
  })

  // POST /api/patient/clinic-registration/upload — upload a document (multipart)
  router.post('/clinic-registration/upload', ...requirePatient, limiter, (req, res, next) => {
    upload.single('file')(req, res, (err) => {
      if (!err) return next()
      if (err instanceof PatientClinicRegistrationError) {
        return res.status(err.status).json({ error: err.message, code: err.code })
      }
      if (err instanceof multer.MulterError) {
        if (err.code === 'LIMIT_FILE_SIZE') {
          return res.status(400).json({ error: 'Document size must not exceed 5 MB.', code: 'file_too_large' })
        }
        return res.status(400).json({ error: err.message || 'Invalid file upload.', code: 'upload_error' })
      }
      return res.status(400).json({ error: err.message || 'Invalid file upload.', code: 'upload_error' })
    })
  }, async (req, res, next) => {
    if (!req.file) {
      return res.status(400).json({ error: 'No file provided.', code: 'missing_file' })
    }
    const body = req.body ?? {}
    for (const key of Object.keys(body)) {
      if (!ALLOWED_UPLOAD_BODY_KEYS.has(key)) {
        return res.status(400).json({ error: `Unsupported field: ${key}.` })
      }
    }
    const { documentKind } = body
    if (!documentKind || !ALLOWED_DOCUMENT_KINDS.has(documentKind)) {
      return res.status(400).json({ error: 'documentKind is required and must be valid.', code: 'invalid_document_kind' })
    }

    try {
      const result = await patientClinicRegistrationService.uploadDocument(req.auth.userId, {
        buffer: req.file.buffer,
        originalFilename: req.file.originalname,
        mimeType: req.file.mimetype,
        documentKind,
      })
      return res.status(201).json(result)
    } catch (error) {
      if (error instanceof PatientClinicRegistrationError) {
        return res.status(error.status).json({ error: error.message, code: error.code })
      }
      return next(error)
    }
  })

  // GET /api/patient/clinic-registration/documents — list own documents
  router.get('/clinic-registration/documents', ...requirePatient, async (req, res, next) => {
    try {
      const documents = await patientClinicRegistrationService.listDocuments(req.auth.userId)
      return res.status(200).json({ documents })
    } catch (error) {
      if (error instanceof PatientClinicRegistrationError) {
        return res.status(error.status).json({ error: error.message, code: error.code })
      }
      return next(error)
    }
  })

  // GET /api/patient/clinic-registration/documents/:documentId/file — authorized document download/preview
  router.get('/clinic-registration/documents/:documentId/file', ...requirePatientOrAdmin, async (req, res, next) => {
    const { documentId } = req.params
    if (!documentId || !/^\d+$/.test(documentId)) {
      return res.status(400).json({ error: 'A valid document identifier is required.', code: 'invalid_document_id' })
    }

    try {
      const doc = await patientClinicRegistrationService.getDocument(documentId, req.auth.userId)
      if (!doc) {
        return res.status(404).json({ error: 'Document not found.', code: 'document_not_found' })
      }
      res.setHeader('Content-Type', doc.mimeType || 'application/octet-stream')
      res.setHeader('X-Content-Type-Options', 'nosniff')
      res.setHeader('Cache-Control', 'private, no-store')
      res.setHeader('Content-Disposition', `inline; filename="${safeDownloadFilename(doc.originalFilename)}"`)
      return res.status(200).send(doc.buffer)
    } catch (error) {
      if (error instanceof PatientClinicRegistrationError) {
        return res.status(error.status).json({ error: error.message, code: error.code })
      }
      return next(error)
    }
  })

  // GET /api/patient/clinic-registration/submissions — admin list of submissions (admin and super_admin)
  router.get('/clinic-registration/submissions', ...requireAdmin, async (req, res, next) => {
    if (typeof patientClinicRegistrationService.listSubmissionsForAdmin !== 'function') {
      return res.status(501).json({ error: 'Submission listing is not available.' })
    }
    try {
      const result = await patientClinicRegistrationService.listSubmissionsForAdmin({
        status: typeof req.query?.status === 'string' ? req.query.status : 'all',
        page: req.query?.page,
        limit: req.query?.limit,
      })
      return res.status(200).json(result)
    } catch (error) {
      if (error instanceof PatientClinicRegistrationError) {
        return res.status(error.status).json({ error: error.message, code: error.code })
      }
      return next(error)
    }
  })

  // GET /api/patient/clinic-registration/submissions/:submissionId — admin submission detail
  router.get('/clinic-registration/submissions/:submissionId', ...requireAdmin, async (req, res, next) => {
    const { submissionId } = req.params
    if (!submissionId || !/^\d+$/.test(submissionId)) {
      return res.status(400).json({ error: 'A valid submission identifier is required.', code: 'invalid_submission_id' })
    }
    if (typeof patientClinicRegistrationService.getSubmissionDetailForAdmin !== 'function') {
      return res.status(501).json({ error: 'Submission detail lookup is not available.' })
    }
    try {
      const submission = await patientClinicRegistrationService.getSubmissionDetailForAdmin(submissionId)
      if (!submission) {
        return res.status(404).json({ error: 'Submission not found.', code: 'submission_not_found' })
      }
      return res.status(200).json({ submission })
    } catch (error) {
      if (error instanceof PatientClinicRegistrationError) {
        return res.status(error.status).json({ error: error.message, code: error.code })
      }
      return next(error)
    }
  })

  // POST /api/patient/clinic-registration/review — admin review (approve/reject)
  router.post('/clinic-registration/review', ...requireAdmin, limiter, async (req, res, next) => {
    if (!req.body || typeof req.body !== 'object' || Array.isArray(req.body)) {
      return res.status(400).json({ error: 'Provide a review payload.' })
    }
    for (const key of Object.keys(req.body)) {
      if (!ALLOWED_REVIEW_BODY_KEYS.has(key)) {
        return res.status(400).json({ error: `Unsupported field: ${key}.` })
      }
    }

    const { submissionId, decision, feedback } = req.body
    if (!submissionId) {
      return res.status(400).json({ error: 'submissionId is required.' })
    }
    if (decision !== 'approved' && decision !== 'rejected') {
      return res.status(400).json({ error: 'decision must be approved or rejected.' })
    }
    const trimmedFeedback = typeof feedback === 'string' ? feedback.trim() : ''
    if (decision === 'rejected' && !trimmedFeedback) {
      return res.status(400).json({ error: 'Rejection requires a non-empty reason.' })
    }
    if (decision === 'approved' && trimmedFeedback) {
      return res.status(400).json({ error: 'Approved submission must not have review feedback.' })
    }

    try {
      const result = await patientClinicRegistrationService.reviewSubmission(
        submissionId,
        decision,
        decision === 'rejected' ? trimmedFeedback : null,
        req.auth.userId,
      )
      return res.status(200).json(result)
    } catch (error) {
      if (error instanceof PatientClinicRegistrationError) {
        return res.status(error.status).json({ error: error.message, code: error.code })
      }
      if (error?.message?.includes('not found')) {
        return res.status(404).json({ error: 'Submission not found.', code: 'submission_not_found' })
      }
      if (error?.message?.includes('not under review') || error?.message?.includes('not under_review')) {
        return res.status(409).json({ error: 'Submission is not under review.', code: 'not_under_review' })
      }
      return next(error)
    }
  })

  // POST /api/patient/clinic-registration/deletion-request — fail closed while physical cleanup is disabled
  router.post('/clinic-registration/deletion-request', ...requirePatient, limiter, async (req, res) => {
    if (!req.body || typeof req.body !== 'object' || Array.isArray(req.body)) {
      return res.status(400).json({ error: 'Provide a deletion request payload.' })
    }
    for (const key of Object.keys(req.body)) {
      if (!ALLOWED_DELETE_BODY_KEYS.has(key)) {
        return res.status(400).json({ error: `Unsupported field: ${key}.` })
      }
    }

    const { submissionId } = req.body
    if (!submissionId) {
      return res.status(400).json({ error: 'submissionId is required.' })
    }

    // Physical cleanup is disabled: always fail closed with HTTP 503 before any
    // database lookups, transactions, or RPC calls.
    return res.status(503).json({
      error: 'Deletion request is temporarily unavailable.',
      code: 'pcr_deletion_unavailable',
    })
  })

  // POST /api/patient/clinic-registration/deletion-finalize — cleanup only (forbidden via HTTP)
  router.post('/clinic-registration/deletion-finalize', ...requireAdmin, limiter, async (req, res) => {
    if (!req.body || typeof req.body !== 'object' || Array.isArray(req.body)) {
      return res.status(400).json({ error: 'Provide a deletion finalization payload.' })
    }
    const { submissionId } = req.body
    if (!submissionId) {
      return res.status(400).json({ error: 'submissionId is required.' })
    }

    return res.status(403).json({
      error: 'Deletion finalization is performed by the cleanup process, not via this endpoint.',
      code: 'cleanup_only_operation',
    })
  })

  return router
}

export default createPatientClinicRegistrationRouter
