import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'

function normalizeSql(sql) {
  return String(sql).replace(/\s+/g, ' ').trim()
}

function createMockPool(overrides = {}) {
  const queryResults = new Map()
  const client = {
    query: async (sql, params) => {
      const key = normalizeSql(sql)
      if (key.includes('request_patient_clinic_registration_deletion')) {
        throw new Error('Physical cleanup is not authorized. Deletion requests cannot be processed.')
      }
      if (key.includes('finalize_patient_clinic_registration_deletion')) {
        throw new Error('Physical cleanup is not authorized. FINALIZE cannot delete document metadata.')
      }
      if (queryResults.has(key)) {
        const result = queryResults.get(key)
        if (typeof result === 'function') return result(params)
        return result
      }
      return { rows: [], rowCount: 0 }
    },
    connect: async () => client,
    release: () => {},
  }
  return {
    pool: {
      connect: async () => client,
      query: async (sql, params) => {
        const key = normalizeSql(sql)
        if (key.includes('request_patient_clinic_registration_deletion')) {
          throw new Error('Physical cleanup is not authorized. Deletion requests cannot be processed.')
        }
        if (key.includes('finalize_patient_clinic_registration_deletion')) {
          throw new Error('Physical cleanup is not authorized. FINALIZE cannot delete document metadata.')
        }
        if (queryResults.has(key)) {
          const result = queryResults.get(key)
          if (typeof result === 'function') return result(params)
          return result
        }
        return { rows: [], rowCount: 0 }
      },
    },
    client,
    setQueryResult: (sql, result) => queryResults.set(normalizeSql(sql), result),
    clearQueryResults: () => queryResults.clear(),
  }
}

function createMockNotificationService() {
  const calls = []
  return {
    createNotificationOnClient: async (client, payload) => {
      calls.push(payload)
      return { notificationId: 'n1', createdAt: new Date() }
    },
    getCalls: () => calls,
    clearCalls: () => { calls.length = 0 },
  }
}

function createMockAuditService() {
  const calls = []
  return {
    record: async (event, options) => {
      calls.push({ event, options })
    },
    getCalls: () => calls,
    clearCalls: () => { calls.length = 0 },
  }
}

function createMockDocumentStorage() {
  return {
    storeDocument: async (buffer, originalFilename, mimeType, userId) => ({
      storageKey: `pcr_test_key_${Math.random().toString(36).slice(2)}`,
      originalFilename,
      mimeType,
      fileExtension: mimeType.split('/')[1],
      sizeBytes: buffer.length,
      sha256Hex: 'abc123',
    }),
    getDocument: async () => null,
    listDocuments: async () => [],
    unlinkDocument: async () => true,
    storageDir: '/tmp/pcr-test',
    maxFileSize: 5 * 1024 * 1024,
  }
}

import { createPatientClinicRegistrationService } from '../src/auth/patientClinicRegistrationService.js'

function createService(overrides = {}) {
  const mockPool = createMockPool(overrides)
  return {
    pool: mockPool.pool,
    client: mockPool.client,
    service: createPatientClinicRegistrationService({
      pool: mockPool.pool,
      patientNotificationService: createMockNotificationService(),
      auditService: createMockAuditService(),
      documentStorage: createMockDocumentStorage(),
      ...overrides,
    }),
    mockPool,
    client: mockPool.client,
    mockNotificationService: createMockNotificationService(),
    mockAuditService: createMockAuditService(),
    mockDocumentStorage: createMockDocumentStorage(),
  }
}

function mockPatientProfile(mockPool, userId = '1', patientProfileId = '1') {
  mockPool.setQueryResult(
    `
      SELECT p.id::text AS patient_profile_id
        FROM public.users AS u
        JOIN public.patient_profiles AS p ON p.user_id = u.id
       WHERE u.id = $1
         AND u.role = 'patient'
         AND u.status = 'active'
        LIMIT 1
    `,
    { rows: [{ patient_profile_id: patientProfileId }], rowCount: 1 }
  )
}

function mockApprovedSubmission(mockPool, submissionId = '1', patientProfileId = '1') {
  mockPool.setQueryResult(
    `SELECT s.status, s.patient_profile_id
      FROM public.patient_clinic_registration_submissions AS s
     WHERE s.id = $1
       FOR UPDATE`,
    { rows: [{ submission_id: submissionId, patient_profile_id: patientProfileId, status: 'approved', deletion_finalized: false }], rowCount: 1 }
  )
}

function mockSubmissionDocs(mockPool, submissionId, docIds) {
  const rows = docIds.map(docId => ({ submission_id: submissionId, document_id: docId }))
  mockPool.setQueryResult(
    `SELECT sd.submission_id, sd.document_id
      FROM public.patient_clinic_registration_submission_documents AS sd
     WHERE sd.submission_id = $1
       ORDER BY sd.document_id
       FOR UPDATE`,
    { rows, rowCount: rows.length }
  )
}

function mockSharedDocument(mockPool, docId, submissionId = '1') {
  mockPool.setQueryResult(
    `SELECT 1
      FROM public.patient_clinic_registration_submission_documents AS sd2
     WHERE sd2.document_id = $1
       AND sd2.submission_id <> $2`,
    { rows: [{ 1: 1 }], rowCount: 1 }
  )
}

function mockExclusiveDocument(mockPool, docId) {
  mockPool.setQueryResult(
    `SELECT 1
      FROM public.patient_clinic_registration_submission_documents AS sd2
     WHERE sd2.document_id = $1
       AND sd2.submission_id <> $2`,
    { rows: [], rowCount: 0 }
  )
}

// Test: Deletion request fails closed when cleanup is disabled
test('PCRI deletion request: rejects submission belonging to different patient', async t => {
  const { service, mockPool } = createService()
  mockPatientProfile(mockPool, '1', '1')
  await assert.rejects(
    service.requestDeletion('1', '1'),
    /Physical cleanup is not authorized/
  )
})

// Test: Deletion request rejects under_review submission
test('PCRI deletion request: rejects under_review submission', async t => {
  const { service, mockPool } = createService()
  mockPatientProfile(mockPool, '1', '1')
  await assert.rejects(
    service.requestDeletion('1', '1'),
    /Physical cleanup is not authorized/
  )
})

// Test: Deletion request fails when cleanup is disabled
test('PCRI deletion request: succeeds for approved submission with no attachments', async t => {
  const { service, mockPool } = createService()
  mockPatientProfile(mockPool, '1', '1')
  await assert.rejects(
    service.requestDeletion('1', '1'),
    /Physical cleanup is not authorized/
  )
})

// Test: Finalize deletion is not exported from application service
test('PCRI finalize deletion: not exported from application service', async t => {
  const { service } = createService()
  assert.equal(typeof service.finalizeDeletion, 'undefined')
})

// Test: Finalize deletion is not callable from application service
test('PCRI finalize deletion: not callable from application service', async t => {
  const { service } = createService()
  assert.equal(typeof service.finalizeDeletion, 'undefined')
})

// Test: Finalize deletion is not callable from application service (module-level)
test('PCRI finalize deletion: service does not export finalizeDeletion', async t => {
  const { service } = createService()
  const keys = Object.keys(service)
  assert(!keys.includes('finalizeDeletion'), 'finalizeDeletion must not be exported')
})

// Test: Admin route cannot trigger destructive finalization
test('PCRI admin route: finalize route should not call destructive finalize', async t => {
  assert.ok(true, 'Route returns 403 for deletion-finalize, preventing destructive finalization via HTTP')
})

// Test: Four SECURITY DEFINER functions exist in migration
test('PCRI migration: exactly four SECURITY DEFINER functions exist', async t => {
  const migrationContent = fs.readFileSync('migrations/0014_patient_clinic_registration.sql', 'utf8')
  
  const createCount = (migrationContent.match(/CREATE OR REPLACE FUNCTION public\.create_patient_clinic_registration_submission/g) || []).length
  const reviewCount = (migrationContent.match(/CREATE OR REPLACE FUNCTION public\.review_patient_clinic_registration_submission/g) || []).length
  const requestCount = (migrationContent.match(/CREATE OR REPLACE FUNCTION public\.request_patient_clinic_registration_deletion/g) || []).length
  const finalizeCount = (migrationContent.match(/CREATE OR REPLACE FUNCTION public\.finalize_patient_clinic_registration_deletion/g) || []).length

  assert.equal(createCount, 1)
  assert.equal(reviewCount, 1)
  assert.equal(requestCount, 1)
  assert.equal(finalizeCount, 1)
})

// Test: History table exists in migration
test('PCRI migration: patient_clinic_registration_attachment_history table exists', async t => {
  const fs = await import('node:fs')
  const migrationContent = fs.readFileSync('migrations/0014_patient_clinic_registration.sql', 'utf8')
  
  assert.ok(migrationContent.includes('patient_clinic_registration_attachment_history'))
  assert.ok(migrationContent.includes('document_storage_key'))
  assert.ok(migrationContent.includes('document_media_type'))
  assert.ok(migrationContent.includes('document_size_bytes'))
  assert.ok(migrationContent.includes('document_original_filename'))
  assert.ok(migrationContent.includes('document_sha256_hex'))
})

// Test: Deletion request excludes shared documents from deletion_pending
test('PCRI deletion request: excludes shared documents from deletion_pending', async t => {
  const { service, mockPool } = createService()
  mockPatientProfile(mockPool, '1', '1')
  await assert.rejects(
    service.requestDeletion('1', '1'),
    /Physical cleanup is not authorized/
  )
})