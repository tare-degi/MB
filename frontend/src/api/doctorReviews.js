import { apiGet } from './client.js'

const REVIEWS_PATH = '/api/doctor/reviews'
const PUBLIC_REVIEWS_PATH = '/api/doctors'

function normalizeReview(value) {
  if (!value || typeof value !== 'object') return null
  return {
    reviewId: value.review_id,
    appointmentId: value.appointment_id,
    patientId: value.patient_id,
    patientName: value.patient_name,
    rating: Number(value.rating),
    comment: value.comment ?? null,
    createdAt: value.created_at,
  }
}

let reviewsRequest = null

export function fetchDoctorReviews({ refresh = false } = {}) {
  if (!refresh && reviewsRequest) return reviewsRequest
  reviewsRequest = apiGet(REVIEWS_PATH).then(payload => {
    reviewsRequest = null
    if (!payload || !Array.isArray(payload.reviews)) {
      throw new Error('The reviews endpoint did not return a list.')
    }
    return {
      reviews: payload.reviews.map(normalizeReview),
      rating: {
        reviewCount: Number(payload.rating?.review_count ?? 0),
        averageRating: Number(payload.rating?.average_rating ?? 0),
      },
    }
  }).catch(error => {
    reviewsRequest = null
    throw error
  })
  return reviewsRequest
}

export function invalidateDoctorReviewsCache() {
  reviewsRequest = null
}

export async function fetchDoctorPublicReviews(doctorId) {
  if (!doctorId || String(doctorId).trim() === '') {
    throw new Error('A doctor id is required.')
  }
  const payload = await apiGet(`${PUBLIC_REVIEWS_PATH}/${String(doctorId)}/reviews`)
  if (!payload || !Array.isArray(payload.reviews)) {
    throw new Error('The public reviews endpoint did not return a list.')
  }
  return {
    reviews: payload.reviews.map(normalizeReview),
    rating: {
      reviewCount: Number(payload.rating?.review_count ?? 0),
      averageRating: Number(payload.rating?.average_rating ?? 0),
    },
  }
}
