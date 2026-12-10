import test from 'node:test'
import assert from 'node:assert/strict'
import {
  fetchAdminClinicRegistrations,
  fetchClinicRegistrationStatus,
  getClinicRegistrationDocumentFileUrl,
  mapProfileRegistrationStatus,
  requestClinicRegistrationDeletion,
  reviewClinicRegistration,
  submitClinicRegistration,
} from '../src/api/patientClinicRegistration.js'
import { ApiRequestError } from '../src/api/client.js'

test('mapProfileRegistrationStatus maps missing, under_review, approved, and rejected submissions accurately', () => {
  assert.deepEqual(mapProfileRegistrationStatus(null), {
    code: 'pending_verification',
    label: 'Pending verification',
    tone: 'pending',
  })
  assert.deepEqual(mapProfileRegistrationStatus({ status: 'under_review' }), {
    code: 'under_review',
    label: 'Under review',
    tone: 'under-review',
  })
  assert.deepEqual(mapProfileRegistrationStatus({ status: 'approved' }), {
    code: 'active',
    label: 'Approved (Active)',
    tone: 'approved',
  })
  assert.deepEqual(mapProfileRegistrationStatus({ status: 'rejected' }), {
    code: 'rejected',
    label: 'Rejected',
    tone: 'rejected',
  })
})

test('PCRI frontend API client calls expected endpoints and propagates 503 deletion unavailability', async t => {
  const calls = []
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    calls.push({ url, options })
    if (String(url).endsWith('/deletion-request')) {
      return new Response(
        JSON.stringify({ error: 'Deletion request is temporarily unavailable.', code: 'pcr_deletion_unavailable' }),
        { status: 503 },
      )
    }
    if (String(url).endsWith('/status')) {
      return new Response(
        JSON.stringify({ submission: { submissionId: '3', status: 'rejected', feedback: 'Blurred card' }, profileStatus: 'rejected' }),
        { status: 200 },
      )
    }
    return new Response(JSON.stringify({ ok: true, submissions: [], pagination: { page: 1, limit: 20, total: 0, totalPages: 1 } }), { status: 200 })
  })

  const status = await fetchClinicRegistrationStatus()
  assert.equal(status.submission.submissionId, '3')
  assert.equal(status.profileStatus, 'rejected')

  await submitClinicRegistration({ documentIds: ['11', '12'] })
  assert.equal(calls[1].url, '/api/patient/clinic-registration/submit')
  assert.equal(calls[1].options.method, 'POST')

  await assert.rejects(
    requestClinicRegistrationDeletion({ submissionId: '3' }),
    err => err instanceof ApiRequestError && err.status === 503 && err.payload?.code === 'pcr_deletion_unavailable',
  )

  await fetchAdminClinicRegistrations({ status: 'under_review', page: 1, limit: 20 })
  assert.match(calls[3].url, /\/api\/patient\/clinic-registration\/submissions\?status=under_review/)

  await assert.rejects(
    reviewClinicRegistration({ submissionId: '3', decision: 'rejected', feedback: '   ' }),
    /non-empty reason/,
  )

  assert.equal(getClinicRegistrationDocumentFileUrl('42'), '/api/patient/clinic-registration/documents/42/file')
})
