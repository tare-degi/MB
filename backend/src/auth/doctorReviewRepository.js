import { withTransaction } from '../db/transaction.js'

const MAX_DATABASE_ID = 9_223_372_036_854_775_807n

function normalizeUserId(value) {
  let id
  if (typeof value === 'bigint') id = value
  else if (typeof value === 'number' && Number.isSafeInteger(value)) id = BigInt(value)
  else if (typeof value === 'string' && /^\d+$/.test(value)) id = BigInt(value)
  else throw new TypeError('User ID must be a positive PostgreSQL BIGINT.')

  if (id < 1n || id > MAX_DATABASE_ID) throw new TypeError('User ID must be a positive PostgreSQL BIGINT.')
  return id.toString()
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

/** Parameterized, doctor-scoped review queries. */
export function createDoctorReviewRepository({ pool } = {}) {
  if (!pool || typeof pool.query !== 'function' || typeof pool.connect !== 'function') {
    throw new TypeError('A PostgreSQL pool with query() and connect() is required.')
  }

  return Object.freeze({
    async listOwnReviews(doctorId) {
      const normalizedDoctorId = normalizeUserId(doctorId)
      const { rows } = await pool.query(`
        SELECT r.id::text AS review_id,
               r.appointment_id::text AS appointment_id,
               r.patient_id::text AS patient_id,
               u.first_name AS patient_first_name,
               u.last_name AS patient_last_name,
               r.rating,
               r.comment,
               r.created_at
          FROM doctor_reviews AS r
          JOIN users AS u ON u.id = r.patient_id
         WHERE r.doctor_id = $1
         ORDER BY r.created_at DESC
      `, [normalizedDoctorId])
      return rows.map(row => ({
        reviewId: row.review_id,
        appointmentId: row.appointment_id,
        patientId: row.patient_id,
        patientName: `${row.patient_first_name} ${row.patient_last_name}`.trim(),
        rating: row.rating,
        comment: row.comment ?? null,
        createdAt: row.created_at,
      }))
    },

    async getAverageRating(doctorId) {
      const normalizedDoctorId = normalizeUserId(doctorId)
      const { rows } = await pool.query(`
        SELECT COUNT(*)::int AS review_count,
               COALESCE(ROUND(AVG(r.rating)::numeric, 2), 0) AS average_rating
          FROM doctor_reviews AS r
         WHERE r.doctor_id = $1
      `, [normalizedDoctorId])
      return { reviewCount: rows[0].review_count, averageRating: Number(rows[0].average_rating) }
    },

    async createReview({ appointmentId, patientId, rating, comment = null }) {
      const normalizedAppointmentId = String(appointmentId)
      const normalizedPatientId = normalizeUserId(patientId)
      const normalizedRating = normalizeRating(rating)
      const normalizedComment = normalizeComment(comment)
      return withTransaction(pool, async client => {
        const { rows } = await client.query(`
          SELECT a.status, a.patient_id, a.doctor_id
            FROM appointments AS a
           WHERE a.id = $1
           FOR UPDATE
        `, [normalizedAppointmentId])
        if (rows.length === 0) return null
        const appointment = rows[0]
        if (appointment.status !== 'completed') {
          return Object.freeze({ status: 'not_completed' })
        }
        if (String(appointment.patient_id) !== normalizedPatientId) {
          return Object.freeze({ status: 'not_patient' })
        }

        const { rows: existing } = await client.query(`
          SELECT id::text AS review_id FROM doctor_reviews WHERE appointment_id = $1
        `, [normalizedAppointmentId])
        if (existing.length > 0) {
          return Object.freeze({ status: 'already_reviewed', reviewId: existing[0].review_id })
        }

        const { rows: inserted } = await client.query(`
          INSERT INTO doctor_reviews (appointment_id, patient_id, doctor_id, rating, comment)
          VALUES ($1, $2, $3, $4, $5)
          RETURNING id::text AS review_id, created_at
        `, [normalizedAppointmentId, normalizedPatientId, String(appointment.doctor_id), normalizedRating, comment])
        return Object.freeze({
          status: 'created',
          reviewId: inserted[0].review_id,
          createdAt: inserted[0].created_at,
          doctorId: String(appointment.doctor_id),
        })
      })
    },
  })
}

export default createDoctorReviewRepository
