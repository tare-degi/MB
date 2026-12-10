import test from 'node:test'
import assert from 'node:assert/strict'
import {
  fetchDoctorReviews,
  invalidateDoctorReviewsCache,
  fetchDoctorPublicReviews,
} from '../src/api/doctorReviews.js'
import { ApiRequestError } from '../src/api/client.js'

const doctorReviewsResponse = {
  reviews: [
    {
      review_id: 'rev-1',
      appointment_id: 'appt-1',
      patient_id: 'pat-1',
      patient_name: 'Mekdes T.',
      rating: 5,
      comment: 'Excellent care.',
      created_at: '2026-11-08T10:30:00Z',
    },
    {
      review_id: 'rev-2',
      appointment_id: 'appt-2',
      patient_id: 'pat-2',
      patient_name: 'Samuel K.',
      rating: 4,
      comment: null,
      created_at: '2026-11-07T14:20:00Z',
    },
  ],
  rating: {
    review_count: 2,
    average_rating: 4.5,
  },
}

const publicReviewsResponse = {
  reviews: [
    {
      review_id: 'rev-1',
      appointment_id: 'appt-1',
      patient_id: 'pat-1',
      patient_name: 'Mekdes T.',
      rating: 5,
      comment: 'Excellent care.',
      created_at: '2026-11-08T10:30:00Z',
    },
  ],
  rating: {
    review_count: 1,
    average_rating: 5.0,
  },
}

test('fetchDoctorReviews retrieves doctor reviews from the authenticated endpoint', async t => {
  let request
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    request = { url, options }
    return new Response(JSON.stringify(doctorReviewsResponse), { status: 200 })
  })
  t.after(() => invalidateDoctorReviewsCache())

  const result = await fetchDoctorReviews()

  assert.equal(request.url, '/api/doctor/reviews')
  assert.equal(request.options.method, 'GET')
  assert.equal(request.options.credentials, 'same-origin')
  assert.deepEqual(result.reviews, [
    {
      reviewId: 'rev-1',
      appointmentId: 'appt-1',
      patientId: 'pat-1',
      patientName: 'Mekdes T.',
      rating: 5,
      comment: 'Excellent care.',
      createdAt: '2026-11-08T10:30:00Z',
    },
    {
      reviewId: 'rev-2',
      appointmentId: 'appt-2',
      patientId: 'pat-2',
      patientName: 'Samuel K.',
      rating: 4,
      comment: null,
      createdAt: '2026-11-07T14:20:00Z',
    },
  ])
  assert.deepEqual(result.rating, { reviewCount: 2, averageRating: 4.5 })
})

test('fetchDoctorReviews deduplicates concurrent requests', async t => {
  let requests = 0
  t.mock.method(globalThis, 'fetch', async () => {
    requests += 1
    await new Promise(resolve => setTimeout(resolve, 5))
    return new Response(JSON.stringify(doctorReviewsResponse), { status: 200 })
  })
  t.after(() => invalidateDoctorReviewsCache())

  const [first, second] = await Promise.all([fetchDoctorReviews(), fetchDoctorReviews()])
  assert.deepEqual(first, second)
  assert.equal(requests, 1)
})

test('fetchDoctorReviews refresh=true always makes a new request', async t => {
  let requests = 0
  t.mock.method(globalThis, 'fetch', async () => {
    requests += 1
    return new Response(JSON.stringify(doctorReviewsResponse), { status: 200 })
  })
  t.after(() => invalidateDoctorReviewsCache())

  const first = await fetchDoctorReviews()
  assert.equal(requests, 1)
  const second = await fetchDoctorReviews({ refresh: true })
  assert.equal(requests, 2)
  assert.deepEqual(first, second)
})

test('fetchDoctorReviews clears cache on error', async t => {
  let fail = true
  t.mock.method(globalThis, 'fetch', async () => {
    if (fail) {
      fail = false
      throw new TypeError('Network down')
    }
    return new Response(JSON.stringify(doctorReviewsResponse), { status: 200 })
  })
  t.after(() => invalidateDoctorReviewsCache())

  await assert.rejects(fetchDoctorReviews(), /Network down/)
  // Cache should be cleared, next call should retry
  const result = await fetchDoctorReviews()
  assert.equal(result.rating.reviewCount, 2)
})

test('fetchDoctorReviews rejects malformed response', async t => {
  t.mock.method(globalThis, 'fetch', async () => new Response(JSON.stringify({ not_reviews: [] }), { status: 200 }))
  t.after(() => invalidateDoctorReviewsCache())

  await assert.rejects(fetchDoctorReviews(), /did not return a list/)
})

test('invalidateDoctorReviewsCache clears the module cache', async t => {
  let requests = 0
  t.mock.method(globalThis, 'fetch', async () => {
    requests += 1
    return new Response(JSON.stringify(doctorReviewsResponse), { status: 200 })
  })
  t.after(() => invalidateDoctorReviewsCache())

  await fetchDoctorReviews()
  assert.equal(requests, 1)

  invalidateDoctorReviewsCache()
  await fetchDoctorReviews()
  assert.equal(requests, 2)
})

test('fetchDoctorPublicReviews retrieves public reviews for a doctor', async t => {
  let request
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    request = { url, options }
    return new Response(JSON.stringify(publicReviewsResponse), { status: 200 })
  })

  const result = await fetchDoctorPublicReviews('doc-3')

  assert.equal(request.url, '/api/doctors/doc-3/reviews')
  assert.equal(request.options.method, 'GET')
  assert.equal(request.options.credentials, 'same-origin')
  assert.deepEqual(result.reviews, [
    {
      reviewId: 'rev-1',
      appointmentId: 'appt-1',
      patientId: 'pat-1',
      patientName: 'Mekdes T.',
      rating: 5,
      comment: 'Excellent care.',
      createdAt: '2026-11-08T10:30:00Z',
    },
  ])
  assert.deepEqual(result.rating, { reviewCount: 1, averageRating: 5.0 })
})

test('fetchDoctorPublicReviews rejects missing doctorId', async () => {
  await assert.rejects(fetchDoctorPublicReviews(''), /doctor id is required/)
  await assert.rejects(fetchDoctorPublicReviews(null), /doctor id is required/)
  await assert.rejects(fetchDoctorPublicReviews(undefined), /doctor id is required/)
})

test('fetchDoctorPublicReviews rejects malformed response', async t => {
  t.mock.method(globalThis, 'fetch', async () => new Response(JSON.stringify({ not_reviews: [] }), { status: 200 }))

  await assert.rejects(fetchDoctorPublicReviews('doc-3'), /did not return a list/)
})

test('fetchDoctorPublicReviews rejects HTTP errors', async t => {
  t.mock.method(globalThis, 'fetch', async () => new Response(JSON.stringify({ error: 'Doctor not found' }), {
    status: 404,
    headers: { 'Content-Type': 'application/json' },
  }))

  await assert.rejects(fetchDoctorPublicReviews('doc-999'), error => {
    assert.ok(error instanceof ApiRequestError)
    assert.equal(error.status, 404)
    return true
  })
})
