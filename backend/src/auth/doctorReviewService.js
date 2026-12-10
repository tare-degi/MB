export class DoctorReviewError extends Error {
  constructor(message, status) {
    super(message)
    this.name = 'DoctorReviewError'
    this.status = status
  }
}

const MAX_COMMENT_LENGTH = 2000

function normalizeRating(value) {
  const rating = Number(value)
  if (!Number.isInteger(rating) || rating < 1 || rating > 5) throw new TypeError('Rating must be an integer between 1 and 5.')
  return rating
}

function normalizeComment(value) {
  if (value === null || value === undefined) return null
  if (typeof value !== 'string') throw new TypeError('Feedback must be text.')
  const trimmed = value.trim()
  if (trimmed.length === 0) return null
  if (trimmed.length > MAX_COMMENT_LENGTH) throw new TypeError(`Feedback must not exceed ${MAX_COMMENT_LENGTH} characters.`)
  return trimmed
}

/** Doctor review business logic: list reviews and submit a new review. */
export function createDoctorReviewService({ repository, auditService = null } = {}) {
  if (!repository
    || typeof repository.listOwnReviews !== 'function'
    || typeof repository.getAverageRating !== 'function'
    || typeof repository.createReview !== 'function') {
    throw new TypeError('A doctor review repository is required.')
  }
  if (auditService !== null && typeof auditService.record !== 'function') {
    throw new TypeError('An audit service with record() is required.')
  }

  return Object.freeze({
    async listOwnReviews(doctorId) {
      return repository.listOwnReviews(doctorId)
    },

    async getAverageRating(doctorId) {
      return repository.getAverageRating(doctorId)
    },

    async createReview({ appointmentId, patientId, rating, comment }) {
      const normalizedRating = normalizeRating(rating)
      const normalizedComment = normalizeComment(comment)
      const result = await repository.createReview({ appointmentId, patientId, rating: normalizedRating, comment: normalizedComment })
      if (result === null) {
        throw new DoctorReviewError('Appointment not found.', 404)
      }
      if (result.status === 'not_completed') {
        throw new DoctorReviewError('Reviews can only be submitted for completed appointments.', 409)
      }
      if (result.status === 'not_patient') {
        throw new DoctorReviewError('Only the patient who booked the appointment can review it.', 403)
      }
      if (result.status === 'already_reviewed') {
        throw new DoctorReviewError('This appointment already has a review.', 409)
      }
      if (auditService) {
        await auditService.record({
          userId: patientId,
          eventType: 'review_submitted',
          success: true,
          metadata: {
            appointmentId,
            reviewId: result.reviewId,
            doctorId: result.doctorId,
            rating: normalizedRating,
          },
        })
      }
      return result
    },
  })
}

export default createDoctorReviewService
