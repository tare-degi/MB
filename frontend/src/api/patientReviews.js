import { apiPost } from './client.js'

const REVIEWS_PATH = '/api/patient/reviews'

function normalizeReview(value) {
  if (!value || typeof value !== 'object') return null
  return {
    reviewId: value.review_id,
    appointmentId: value.appointment_id,
    patientId: value.patient_id,
    rating: Number(value.rating),
    comment: value.comment ?? null,
    createdAt: value.created_at,
    doctorId: value.doctor_id,
  }
}

export function submitPatientReview(appointmentId, rating, comment = null) {
  return apiPost(REVIEWS_PATH, {
    appointmentId,
    rating,
    comment: comment ?? undefined,
  }).then(payload => {
    if (!payload || typeof payload.review_id !== 'string') {
      throw new Error('The review submission endpoint did not return a review.')
    }
    return normalizeReview(payload)
  })
}
