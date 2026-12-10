import test from 'node:test'
import assert from 'node:assert/strict'
import { createDoctorReviewService } from '../src/auth/doctorReviewService.js'

function createRepository({ calls, validateRating = false } = {}) {
  return {
    async listOwnReviews(doctorId) {
      calls?.push(['list', doctorId])
      return []
    },
    async getAverageRating(doctorId) {
      calls?.push(['rating', doctorId])
      return { reviewCount: 0, averageRating: 0 }
    },
    async createReview({ appointmentId, patientId, rating, comment }) {
      if (validateRating) {
        const r = Number(rating)
        if (!Number.isInteger(r) || r < 1 || r > 5) {
          throw new TypeError('Rating must be an integer between 1 and 5.')
        }
      }
      calls?.push(['create', { appointmentId, patientId, rating, comment }])
      return { status: 'created', reviewId: 'review-1', createdAt: new Date(), doctorId: 'doctor-9' }
    },
  }
}

test('doctorReviewService createReview derives patientId from input and doctorId from repository result', async () => {
  const calls = []
  const repository = createRepository({ calls })
  const auditEvents = []
  const service = createDoctorReviewService({
    repository,
    auditService: { async record(event) { auditEvents.push(event) } },
  })

  const result = await service.createReview({
    appointmentId: 'appt-42',
    patientId: 'patient-77',
    rating: 5,
    comment: 'Great care.',
  })

  assert.equal(result.status, 'created')
  assert.equal(result.reviewId, 'review-1')
  assert.equal(result.doctorId, 'doctor-9')
  assert.deepEqual(calls[0], ['create', { appointmentId: 'appt-42', patientId: 'patient-77', rating: 5, comment: 'Great care.' }])
  assert.equal(auditEvents.length, 1)
  assert.equal(auditEvents[0].userId, 'patient-77')
  assert.equal(auditEvents[0].metadata.doctorId, 'doctor-9')
  assert.equal(auditEvents[0].metadata.rating, 5)
})

test('doctorReviewService rejects invalid ratings', async () => {
  const service = createDoctorReviewService({
    repository: createRepository({ validateRating: true }),
  })

  for (const rating of [0, 6, 1.5, 'five', null, undefined]) {
    await assert.rejects(
      service.createReview({ appointmentId: 'appt-1', patientId: 'patient-1', rating, comment: null }),
      /Rating must be an integer between 1 and 5/
    )
  }
})

test('doctorReviewService listOwnReviews and getAverageRating derive ownership from input', async () => {
  const calls = []
  const repository = createRepository({ calls })
  const service = createDoctorReviewService({ repository })

  await service.listOwnReviews('doctor-9')
  await service.getAverageRating('doctor-9')
  assert.deepEqual(calls, [['list', 'doctor-9'], ['rating', 'doctor-9']])
})

test('doctorReviewService propagates not_completed status', async () => {
  const repository = {
    async listOwnReviews() { return [] },
    async getAverageRating() { return { reviewCount: 0, averageRating: 0 } },
    async createReview() { return { status: 'not_completed' } },
  }
  const service = createDoctorReviewService({ repository })
  await assert.rejects(
    service.createReview({ appointmentId: 'appt-1', patientId: 'patient-1', rating: 5, comment: null }),
    { status: 409, message: 'Reviews can only be submitted for completed appointments.' }
  )
})

test('doctorReviewService propagates not_patient status', async () => {
  const repository = {
    async listOwnReviews() { return [] },
    async getAverageRating() { return { reviewCount: 0, averageRating: 0 } },
    async createReview() { return { status: 'not_patient' } },
  }
  const service = createDoctorReviewService({ repository })
  await assert.rejects(
    service.createReview({ appointmentId: 'appt-1', patientId: 'patient-1', rating: 5, comment: null }),
    { status: 403, message: 'Only the patient who booked the appointment can review it.' }
  )
})

test('doctorReviewService propagates already_reviewed status', async () => {
  const repository = {
    async listOwnReviews() { return [] },
    async getAverageRating() { return { reviewCount: 0, averageRating: 0 } },
    async createReview() { return { status: 'already_reviewed', reviewId: 'review-9' } },
  }
  const service = createDoctorReviewService({ repository })
  await assert.rejects(
    service.createReview({ appointmentId: 'appt-1', patientId: 'patient-1', rating: 5, comment: null }),
    { status: 409, message: 'This appointment already has a review.' }
  )
})

test('doctorReviewService propagates not_found', async () => {
  const repository = {
    async listOwnReviews() { return [] },
    async getAverageRating() { return { reviewCount: 0, averageRating: 0 } },
    async createReview() { return null },
  }
  const service = createDoctorReviewService({ repository })
  await assert.rejects(
    service.createReview({ appointmentId: 'appt-1', patientId: 'patient-1', rating: 5, comment: null }),
    { status: 404, message: 'Appointment not found.' }
  )
})

test('doctorReviewService accepts comment up to 2000 characters', async () => {
  const calls = []
  const repository = createRepository({ calls })
  const service = createDoctorReviewService({ repository })

  const maxComment = 'a'.repeat(2000)
  const result = await service.createReview({
    appointmentId: 'appt-1',
    patientId: 'patient-1',
    rating: 5,
    comment: maxComment,
  })

  assert.equal(result.status, 'created')
  assert.equal(calls[0][1].comment, maxComment)
})

test('doctorReviewService rejects comment exceeding 2000 characters', async ()  => {
  const service = createDoctorReviewService({
    repository: createRepository(),
  })

  const tooLongComment = 'a'.repeat(2001)
  await assert.rejects(
    service.createReview({ appointmentId: 'appt-1', patientId: 'patient-1', rating: 5, comment: tooLongComment }),
    /Feedback must not exceed 2000 characters/
  )
})

test('doctorReviewService accepts null, undefined, empty, and whitespace-only comments', async () => {
  const calls = []
  const repository = createRepository({ calls })
  const service = createDoctorReviewService({ repository })

  for (const comment of [null, undefined, '', '   ']) {
    const result = await service.createReview({
      appointmentId: 'appt-1',
      patientId: 'patient-1',
      rating: 3,
      comment,
    })

    assert.equal(result.status, 'created')
  }

  // All four inputs normalize to null in the repository call
  assert.equal(calls.length, 4)
  for (const call of calls) {
    assert.equal(call[1].comment, null)
  }
})

test('doctorReviewService rejects non-string comment', async () => {
  const service = createDoctorReviewService({
    repository: createRepository(),
  })

  await assert.rejects(
    service.createReview({ appointmentId: 'appt-1', patientId: 'patient-1', rating: 3, comment: 123 }),
    /Feedback must be text/
  )
})

test('doctorReviewService trims comment whitespace before saving', async () => {
  const calls = []
  const repository = createRepository({ calls })
  const service = createDoctorReviewService({ repository })

  await service.createReview({
    appointmentId: 'appt-1',
    patientId: 'patient-1',
    rating: 3,
    comment: '  Great visit!  ',
  })

  assert.equal(calls[0][1].comment, 'Great visit!')
})
