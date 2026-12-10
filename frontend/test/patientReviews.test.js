import test from 'node:test'
import assert from 'node:assert/strict'
import { submitPatientReview } from '../src/api/patientReviews.js'
import { ApiRequestError } from '../src/api/client.js'

const reviewResponse = {
  review_id: 'rev-101',
  appointment_id: 'appt-50',
  patient_id: 'pat-7',
  rating: 5,
  comment: 'Excellent care.',
  doctor_id: 'doc-3',
  created_at: '2026-11-08T10:30:00Z',
}

test('submitPatientReview sends appointmentId, rating, and comment to the patient reviews endpoint', async t => {
  let request
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    request = { url, options }
    return new Response(JSON.stringify(reviewResponse), { status: 201 })
  })

  const result = await submitPatientReview('appt-50', 5, 'Excellent care.')

  assert.equal(request.url, '/api/patient/reviews')
  assert.equal(request.options.method, 'POST')
  assert.equal(request.options.credentials, 'same-origin')
  const body = JSON.parse(request.options.body)
  assert.equal(body.appointmentId, 'appt-50')
  assert.equal(body.rating, 5)
  assert.equal(body.comment, 'Excellent care.')
  assert.deepEqual(result, {
    reviewId: 'rev-101',
    appointmentId: 'appt-50',
    patientId: 'pat-7',
    rating: 5,
    comment: 'Excellent care.',
    doctorId: 'doc-3',
    createdAt: '2026-11-08T10:30:00Z',
  })
})

test('submitPatientReview submits null comment when no feedback provided', async t => {
  let request
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    request = { url, options }
    return new Response(JSON.stringify(reviewResponse), { status: 201 })
  })

  await submitPatientReview('appt-50', 4)

  const body = JSON.parse(request.options.body)
  assert.equal(body.comment, undefined)
})

test('submitPatientReview rejects missing appointmentId', async t => {
  t.mock.method(globalThis, 'fetch', async () => new Response(JSON.stringify({ error: 'Provide an appointmentId.' }), {
    status: 400,
    headers: { 'Content-Type': 'application/json' },
  }))

  await assert.rejects(submitPatientReview('', 5), error => {
    assert.ok(error instanceof ApiRequestError)
    assert.equal(error.status, 400)
    return true
  })
})

test('submitPatientReview rejects invalid rating 0', async t => {
  t.mock.method(globalThis, 'fetch', async () => new Response(JSON.stringify({ error: 'Provide a rating.' }), {
    status: 400,
    headers: { 'Content-Type': 'application/json' },
  }))

  await assert.rejects(submitPatientReview('appt-50', 0), error => {
    assert.ok(error instanceof ApiRequestError)
    assert.equal(error.status, 400)
    return true
  })
})

test('submitPatientReview rejects invalid rating 6', async t => {
  t.mock.method(globalThis, 'fetch', async () => new Response(JSON.stringify({ error: 'Provide a rating.' }), {
    status: 400,
    headers: { 'Content-Type': 'application/json' },
  }))

  await assert.rejects(submitPatientReview('appt-50', 6), error => {
    assert.ok(error instanceof ApiRequestError)
    assert.equal(error.status, 400)
    return true
  })
})

test('submitPatientReview rejects unauthenticated submission', async t => {
  t.mock.method(globalThis, 'fetch', async () => new Response(JSON.stringify({ error: 'Authentication required.' }), {
    status: 401,
    headers: { 'Content-Type': 'application/json' },
  }))

  await assert.rejects(submitPatientReview('appt-50', 5), error => {
    assert.ok(error instanceof ApiRequestError)
    assert.equal(error.status, 401)
    return true
  })
})

test('submitPatientReview rejects duplicate review (409)', async t => {
  t.mock.method(globalThis, 'fetch', async () => new Response(JSON.stringify({ error: 'This appointment already has a review.' }), {
    status: 409,
    headers: { 'Content-Type': 'application/json' },
  }))

  await assert.rejects(submitPatientReview('appt-50', 5), error => {
    assert.ok(error instanceof ApiRequestError)
    assert.equal(error.status, 409)
    assert.match(error.message, /already has a review/)
    return true
  })
})

test('submitPatientReview rejects non-patient appointment (403)', async t => {
  t.mock.method(globalThis, 'fetch', async () => new Response(JSON.stringify({ error: 'Only the patient who booked the appointment can review it.' }), {
    status: 403,
    headers: { 'Content-Type': 'application/json' },
  }))

  await assert.rejects(submitPatientReview('appt-50', 5), error => {
    assert.ok(error instanceof ApiRequestError)
    assert.equal(error.status, 403)
    assert.match(error.message, /patient who booked/)
    return true
  })
})

test('submitPatientReview rejects non-completed appointment', async t => {
  t.mock.method(globalThis, 'fetch', async () => new Response(JSON.stringify({ error: 'Reviews can only be submitted for completed appointments.' }), {
    status: 409,
    headers: { 'Content-Type': 'application/json' },
  }))

  await assert.rejects(submitPatientReview('appt-50', 5), error => {
    assert.ok(error instanceof ApiRequestError)
    assert.equal(error.status, 409)
    assert.match(error.message, /completed appointments/)
    return true
  })
})

test('submitPatientReview preserves network failures', async t => {
  t.mock.method(globalThis, 'fetch', async () => { throw new TypeError('Network unavailable') })

  await assert.rejects(submitPatientReview('appt-50', 5), /Network unavailable/)
})

test('submitPatientReview rejects invalid response payload', async t => {
  t.mock.method(globalThis, 'fetch', async () => new Response(JSON.stringify({}), { status: 201 }))

  await assert.rejects(submitPatientReview('appt-50', 5), /did not return a review/)
})
