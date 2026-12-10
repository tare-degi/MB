import test from 'node:test'
import assert from 'node:assert/strict'
import {
  createDoctorQualificationRateLimiters,
  DOCTOR_QUALIFICATION_RATE_POLICIES,
  DOCTOR_DATA_RATE_POLICIES,
} from '../src/middleware/requestRateLimiter.js'
import { createAuditService } from '../src/auth/auditService.js'

function fakeRepository() {
  const events = []
  return {
    events,
    repository: {
      async insertAuditEvent(event) {
        events.push(event)
        return { id: '1', ...event }
      },
    },
  }
}

test('qualification rate-limit policies are defined and create limiter instances without activating routes', () => {
  assert.deepEqual(Object.keys(DOCTOR_QUALIFICATION_RATE_POLICIES).sort(), [
    'adminReview',
    'documentDownload',
    'documentUpload',
    'draftSave',
    'submission',
  ])
  for (const [name, policy] of Object.entries(DOCTOR_QUALIFICATION_RATE_POLICIES)) {
    assert.equal(Number.isSafeInteger(policy.windowMs), true, `${name} windowMs`)
    assert.equal(Number.isSafeInteger(policy.ipLimit), true, `${name} ipLimit`)
    assert.ok(Object.isFrozen(policy), `${name} frozen`)
  }
  const limiters = createDoctorQualificationRateLimiters({ now: () => 1000 })
  for (const key of Object.keys(DOCTOR_QUALIFICATION_RATE_POLICIES)) {
    assert.equal(typeof limiters[key], 'function', `${key} limiter`)
  }
  assert.deepEqual(Object.keys(DOCTOR_DATA_RATE_POLICIES).sort(), ['photoRemoval', 'photoUpload', 'profileSubmission'])
})

test('audit allowlist accepts qualification foundation events with safe metadata only', async () => {
  const fake = fakeRepository()
  const audit = createAuditService({ repository: fake.repository })
  const requestId = 'a0eebc99-9c0b-4ef8-bb6d-6bb9bd380a11'

  await audit.record({ eventType: 'doctor_qualification_draft_created', userId: '10', success: true, metadata: { doctorUserId: '10', requestId } })
  await audit.record({ eventType: 'doctor_qualification_draft_saved', userId: '10', success: true, metadata: { doctorUserId: '10', submissionState: 'draft' } })
  await audit.record({ eventType: 'doctor_qualification_submitted', userId: '10', success: true, metadata: { doctorUserId: '10', previousSubmissionState: 'draft', newSubmissionState: 'under_review', resubmission: false } })
  await audit.record({ eventType: 'doctor_qualification_document_attached', userId: '10', success: true, metadata: { doctorUserId: '10', documentKind: 'pdf', documentCount: 1 } })
  await audit.record({ eventType: 'doctor_qualification_document_detached', userId: '10', success: true, metadata: { doctorUserId: '10', documentCount: 0 } })
  await audit.record({ eventType: 'doctor_qualification_prefilled_from_rejected', userId: '10', success: true, metadata: { doctorUserId: '10', hasEducation: true, hasExperience: false, hasDocuments: true } })
  await audit.record({ eventType: 'doctor_qualification_review_approved', userId: '5', success: true, metadata: { doctorUserId: '10', reviewerUserId: '5', previousSubmissionState: 'under_review', newSubmissionState: 'approved' } })
  await audit.record({ eventType: 'doctor_qualification_review_rejected', userId: '5', success: true, metadata: { doctorUserId: '10', reviewerUserId: '5', previousSubmissionState: 'under_review', newSubmissionState: 'rejected' } })
  await audit.record({ eventType: 'doctor_qualification_approval_applied', userId: '5', success: true, metadata: { doctorUserId: '10', reviewerUserId: '5', specialtyCount: 2 } })

  assert.equal(fake.events.length, 9)
  assert.equal(fake.events.every(e => !JSON.stringify(e.metadata).includes('storageKey')), true)
  assert.equal(fake.events.every(e => !JSON.stringify(e.metadata).includes('feedback')), true)
})

test('audit rejects forbidden qualification metadata before persistence', async () => {
  const fake = fakeRepository()
  const audit = createAuditService({ repository: fake.repository })
  const forbidden = [
    { eventType: 'doctor_qualification_review_rejected', userId: '5', success: true, metadata: { doctorUserId: '10', reviewerUserId: '5', previousSubmissionState: 'under_review', newSubmissionState: 'rejected', rejectionFeedback: 'secret text' } },
    { eventType: 'doctor_qualification_document_attached', userId: '10', success: true, metadata: { doctorUserId: '10', documentKind: 'pdf', storageKey: 'opaque_storage_key_000000000001' } },
    { eventType: 'doctor_qualification_document_attached', userId: '10', success: true, metadata: { doctorUserId: '10', documentKind: 'pdf', path: 'C:\\secret.pdf' } },
    { eventType: 'doctor_qualification_document_attached', userId: '10', success: true, metadata: { doctorUserId: '10', documentKind: 'pdf', url: 'https://example.test/doc.pdf' } },
    { eventType: 'doctor_qualification_document_attached', userId: '10', success: true, metadata: { doctorUserId: '10', documentKind: 'pdf', contents: 'bytes' } },
    { eventType: 'doctor_qualification_document_attached', userId: '10', success: true, metadata: { doctorUserId: '10', documentKind: 'pdf', token: 'x' } },
    { eventType: 'doctor_qualification_submitted', userId: '10', success: true, metadata: { doctorUserId: '10', previousSubmissionState: 'draft', newSubmissionState: 'under_review', reviewNotes: 'x' } },
  ]
  for (const input of forbidden) {
    await assert.rejects(audit.record(input), /not allowed|invalid/i)
  }
  assert.equal(fake.events.length, 0)
})

test('qualification audit events are not emitted by foundation changes alone', async () => {
  const fake = fakeRepository()
  const audit = createAuditService({ repository: fake.repository })
  // Only explicit record() calls create events; this test documents the no-side-effect foundation contract.
  assert.equal(fake.events.length, 0)
  await assert.rejects(audit.record({ eventType: 'doctor_qualification_draft_created', userId: '10', success: true, metadata: {} }), /requires/)
  assert.equal(fake.events.length, 0)
})

test('audit rejects sensitive qualification metadata variants, nested values, and oversized values', async () => {
  const fake = fakeRepository()
  const audit = createAuditService({ repository: fake.repository })
  const base = { eventType: 'doctor_qualification_document_attached', userId: '10', success: true, metadata: { doctorUserId: '10', documentKind: 'pdf' } }
  const cases = [
    { ...base, metadata: { ...base.metadata, review_feedback: 'x' } },
    { ...base, metadata: { ...base.metadata, storage_key: 'opaqueStorageKeyForTest000000000001' } },
    { ...base, metadata: { ...base.metadata, downloadUrl: 'https://example.test/x' } },
    { ...base, metadata: { ...base.metadata, fileName: 'doc.pdf' } },
    { ...base, metadata: { ...base.metadata, base64: 'AAAA' } },
    { ...base, metadata: { ...base.metadata, requestId: 'a'.repeat(121) } },
    { eventType: 'doctor_qualification_submitted', userId: '10', success: true, metadata: { doctorUserId: '10', previousSubmissionState: 'draft', newSubmissionState: 'under_review', resubmission: { nested: true } } },
    { eventType: 'doctor_qualification_document_detached', userId: '10', success: true, metadata: { doctorUserId: '10', documentCount: [1] } },
    { eventType: 'doctor_qualification_document_detached', userId: '10', success: true, metadata: { doctorUserId: '10', documentCount: 10001 } },
  ]
  for (const input of cases) {
    await assert.rejects(audit.record(input), /not allowed|invalid|too large|boolean|count/i)
  }
  assert.equal(fake.events.length, 0)
})
