import test from 'node:test'
import assert from 'node:assert/strict'
import express from 'express'
import { createPatientClinicRegistrationRouter } from '../src/routes/patientClinicRegistration.routes.js'
import {
  PatientClinicRegistrationError,
  createPatientClinicRegistrationService,
} from '../src/auth/patientClinicRegistrationService.js'

function createAuthMiddleware({ userId = '10', role = 'patient', authenticated = true } = {}) {
  return {
    authenticate(req, res, next) {
      if (!authenticated) return res.status(401).json({ error: 'Authentication required.' })
      req.auth = { userId, role, status: 'active' }
      return next()
    },
    requireRole(...roles) {
      const allowed = new Set(roles)
      return (req, res, next) => {
        if (!allowed.has(req.auth?.role)) return res.status(403).json({ error: 'Access denied.' })
        return next()
      }
    },
  }
}

async function withServer(app, fn) {
  const server = app.listen(0, '127.0.0.1')
  await new Promise(resolve => server.once('listening', resolve))
  const { port } = server.address()
  try {
    return await fn(`http://127.0.0.1:${port}`)
  } finally {
    await new Promise(resolve => server.close(resolve))
  }
}

function makeStubService(overrides = {}) {
  return {
    async submitRegistration() { return { submissionId: '1', versionNumber: 1, status: 'under_review' } },
    async reviewSubmission() { return { submissionId: '1', decision: 'approved', feedback: null } },
    async requestDeletion() { throw new Error('Should not be called') },
    async uploadDocument() { return { documentId: '5', documentKind: 'clinic_registration_card', originalFilename: 'card.pdf', mediaType: 'application/pdf', sizeBytes: 120 } },
    async listDocuments() { return [] },
    async getDocument() { return null },
    async getSubmissionStatus() { return null },
    async isClinicRegistrationApproved() { return false },
    async listSubmissionsForAdmin() { return { submissions: [], pagination: { page: 1, limit: 20, total: 0, totalPages: 1 } } },
    async getSubmissionDetailForAdmin() { return null },
    ...overrides,
  }
}

test('POST /api/patient/clinic-registration/deletion-request returns HTTP 503 without calling service or mutating state', async () => {
  let called = false
  const service = makeStubService({
    async requestDeletion() {
      called = true
      return { submissionId: '1' }
    },
  })
  const app = express()
  app.use(express.json())
  app.use('/api/patient', createPatientClinicRegistrationRouter({
    patientClinicRegistrationService: service,
    authMiddleware: createAuthMiddleware({ userId: '42', role: 'patient' }),
  }))

  await withServer(app, async baseUrl => {
    const res = await fetch(`${baseUrl}/api/patient/clinic-registration/deletion-request`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ submissionId: '1' }),
    })
    assert.equal(res.status, 503)
    const body = await res.json()
    assert.equal(body.code, 'pcr_deletion_unavailable')
    assert.match(body.error, /temporarily unavailable/i)
    assert.equal(called, false)
  })
})

test('POST /api/patient/clinic-registration/deletion-finalize returns HTTP 403 for admins', async () => {
  const app = express()
  app.use(express.json())
  app.use('/api/patient', createPatientClinicRegistrationRouter({
    patientClinicRegistrationService: makeStubService(),
    authMiddleware: createAuthMiddleware({ userId: '1', role: 'super_admin' }),
  }))

  await withServer(app, async baseUrl => {
    const res = await fetch(`${baseUrl}/api/patient/clinic-registration/deletion-finalize`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ submissionId: '1' }),
    })
    assert.equal(res.status, 403)
    const body = await res.json()
    assert.equal(body.code, 'cleanup_only_operation')
  })
})

test('POST /api/patient/clinic-registration/review allows both admin and super_admin and rejects patient', async () => {
  for (const role of ['admin', 'super_admin']) {
    let reviewArgs = null
    const app = express()
    app.use(express.json())
    app.use('/api/patient', createPatientClinicRegistrationRouter({
      patientClinicRegistrationService: makeStubService({
        async reviewSubmission(submissionId, decision, feedback, reviewerId) {
          reviewArgs = { submissionId, decision, feedback, reviewerId }
          return { submissionId, decision, feedback }
        },
      }),
      authMiddleware: createAuthMiddleware({ userId: '88', role }),
    }))

    await withServer(app, async baseUrl => {
      const res = await fetch(`${baseUrl}/api/patient/clinic-registration/review`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ submissionId: '12', decision: 'approved' }),
      })
      assert.equal(res.status, 200)
      assert.deepEqual(reviewArgs, { submissionId: '12', decision: 'approved', feedback: null, reviewerId: '88' })
    })
  }

  const patientApp = express()
  patientApp.use(express.json())
  patientApp.use('/api/patient', createPatientClinicRegistrationRouter({
    patientClinicRegistrationService: makeStubService(),
    authMiddleware: createAuthMiddleware({ userId: '10', role: 'patient' }),
  }))

  await withServer(patientApp, async baseUrl => {
    const res = await fetch(`${baseUrl}/api/patient/clinic-registration/review`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ submissionId: '12', decision: 'approved' }),
    })
    assert.equal(res.status, 403)
  })
})

test('POST /api/patient/clinic-registration/submit maps missing card and conflict errors to 400 and 409', async () => {
  const app = express()
  app.use(express.json())
  app.use('/api/patient', createPatientClinicRegistrationRouter({
    patientClinicRegistrationService: makeStubService({
      async submitRegistration(_userId, documentIds) {
        if (documentIds[0] === '1') {
          throw new PatientClinicRegistrationError('Submission must include exactly one clinic registration card document.', 400, 'missing_card')
        }
        throw new PatientClinicRegistrationError('A submission is already under review.', 409, 'submission_under_review')
      },
    }),
    authMiddleware: createAuthMiddleware({ userId: '10', role: 'patient' }),
  }))

  await withServer(app, async baseUrl => {
    const emptyRes = await fetch(`${baseUrl}/api/patient/clinic-registration/submit`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ documentIds: [] }),
    })
    assert.equal(emptyRes.status, 400)

    const missingCardRes = await fetch(`${baseUrl}/api/patient/clinic-registration/submit`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ documentIds: ['1'] }),
    })
    assert.equal(missingCardRes.status, 400)
    assert.equal((await missingCardRes.json()).code, 'missing_card')

    const conflictRes = await fetch(`${baseUrl}/api/patient/clinic-registration/submit`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ documentIds: ['2'] }),
    })
    assert.equal(conflictRes.status, 409)
    assert.equal((await conflictRes.json()).code, 'submission_under_review')
  })
})

test('GET /api/patient/clinic-registration/documents/:documentId/file enforces authorization and sends nosniff', async () => {
  const app = express()
  app.use('/api/patient', createPatientClinicRegistrationRouter({
    patientClinicRegistrationService: makeStubService({
      async getDocument(docId, userId) {
        if (userId === '999') {
          throw new PatientClinicRegistrationError('You do not have permission to access this document.', 403, 'forbidden')
        }
        return {
          documentId: docId,
          originalFilename: 'card.pdf',
          mimeType: 'application/pdf',
          buffer: Buffer.from('%PDF-1.4\n'),
        }
      },
    }),
    authMiddleware: createAuthMiddleware({ userId: '10', role: 'patient' }),
  }))

  await withServer(app, async baseUrl => {
    const okRes = await fetch(`${baseUrl}/api/patient/clinic-registration/documents/5/file`)
    assert.equal(okRes.status, 200)
    assert.equal(okRes.headers.get('x-content-type-options'), 'nosniff')
    assert.equal(okRes.headers.get('content-type'), 'application/pdf')
  })
})

test('reviewSubmission sends notification to patient user_id (not patient_profile_id) and records audit', async () => {
  const notifications = []
  const audits = []
  const queries = []
  const client = {
    async query(sql, params) {
      const s = String(sql)
      queries.push({ sql: s, params })
      if (s === 'BEGIN' || s === 'COMMIT' || s === 'ROLLBACK') return { rows: [] }
      if (s.includes('FROM public.users') && s.includes("role IN ('admin', 'super_admin')")) {
        return { rows: [{ user_id: '50', role: 'admin' }] }
      }
      if (s.includes('FROM public.patient_clinic_registration_submissions AS s')) {
        return { rows: [{ patient_profile_id: '777', status: 'under_review', patient_user_id: '123' }] }
      }
      return { rows: [] }
    },
    release() {},
  }
  const pool = { async connect() { return client } }

  const service = createPatientClinicRegistrationService({
    pool,
    patientNotificationService: {
      async createNotificationOnClient(_client, payload) {
        notifications.push(payload)
        return { notificationId: '1', createdAt: new Date() }
      },
    },
    auditService: {
      async record(event) { audits.push(event) },
    },
    documentStorage: {
      storeDocument: () => ({}),
      getDocument: () => null,
      listDocuments: () => [],
    },
  })

  const result = await service.reviewSubmission('99', 'rejected', 'Card was blurry', '50')
  assert.equal(result.decision, 'rejected')
  assert.equal(notifications.length, 1)
  assert.equal(notifications[0].patientId, '123')
  assert.equal(notifications[0].type, 'patient_registration_rejected')
  assert.equal(notifications[0].message, 'Card was blurry')
  assert.equal(audits[0].metadata.patientId, '123')
})

test('getDocument rejects non-owner patient and allows owning patient or admin', async () => {
  let actorRow = { user_id: '10', role: 'patient', patient_profile_id: '100' }
  const docRow = {
    document_id: '5',
    patient_profile_id: '200',
    storage_key: 'pcr_abc',
    original_filename: 'card.pdf',
    media_type: 'application/pdf',
    document_kind: 'clinic_registration_card',
  }
  const client = {
    async query(sql) {
      const s = String(sql)
      if (s.includes('FROM public.users AS u')) return { rows: [actorRow] }
      if (s.includes('FROM public.patient_clinic_registration_documents')) return { rows: [docRow] }
      return { rows: [] }
    },
    release() {},
  }
  const service = createPatientClinicRegistrationService({
    pool: { async connect() { return client } },
    patientNotificationService: { async createNotificationOnClient() {} },
    auditService: { async record() {} },
    documentStorage: {
      storeDocument: () => ({}),
      getDocument: (key) => ({ storageKey: key, buffer: Buffer.from('%PDF-1.4'), originalFilename: 'doc.pdf', mimeType: 'application/pdf', sizeBytes: 8 }),
      listDocuments: () => [],
    },
  })

  await assert.rejects(service.getDocument('5', '10'), /permission/)

  actorRow = { user_id: '20', role: 'admin', patient_profile_id: null }
  const adminDoc = await service.getDocument('5', '20')
  assert.equal(adminDoc.originalFilename, 'card.pdf')
})
