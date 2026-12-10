import { Router } from 'express'
import { pool } from '../db/pool.js'
import { createDoctorPhotoStorage } from '../storage/doctorPhotoStorage.js'
import { PatientAppointmentError } from '../auth/patientAppointmentService.js'

// Largest value a PostgreSQL BIGINT can hold. Used to reject ids that would
// otherwise overflow the column and surface as a database error.
const BIGINT_MAX = 9223372036854775807n

// The shared public projection. Only active, approved doctors with a public
// directory status are selected; password hashes, email and phone are omitted.
//
// The LATERAL subquery aggregates every specialty into one JSON array, which
// keeps the query at one row per doctor and removes the need for GROUP BY.
// Because it is a LEFT JOIN, a doctor with no specialty rows still appears, with
// `specialties` as null; the mapper turns that into an empty array.
//
// `is_primary` is surfaced per specialty, and the API also names the primary
// specialty explicitly. The schema guarantees at most one primary, but not that
// one exists, so an unflagged doctor reports a null primary rather than a guess.
const PUBLIC_DOCTOR_SELECT = `
  SELECT u.id,
         u.first_name,
         u.last_name,
         dp.title,
         dp.bio,
         dp.years_of_experience,
         dp.consultation_fee,
         dp.practice_location,
         dp.clinic_name,
         dp.photo_url,
         dp.languages,
         dp.directory_status,
         spec.specialties
    FROM users AS u
    JOIN doctor_profiles AS dp ON dp.user_id = u.id
    LEFT JOIN LATERAL (
      SELECT json_agg(
               json_build_object(
                 'id', s.id::text,
                 'name', s.name,
                 'slug', s.slug,
                 'isPrimary', ds.is_primary
               )
               ORDER BY ds.is_primary DESC, s.name ASC
             ) AS specialties
        FROM doctor_specialties AS ds
        JOIN specialties AS s ON s.id = ds.specialty_id
       WHERE ds.doctor_id = dp.id
    ) AS spec ON TRUE
   WHERE u.role = 'doctor'
     AND u.status = 'active'
     AND dp.approval_status = 'approved'
     AND dp.directory_status = 'available'
`

// Validates the raw `:id` path segment as a positive BIGINT.
// Returns the normalised id as a string (the form `pg` accepts safely), or null
// when it could never match a row. BigInt is used so that an over-long numeric
// id is rejected here instead of raising an "out of range" database error.
function parseDoctorId(value) {
  if (typeof value !== 'string' || !/^\d+$/.test(value)) return null

  let id
  try {
    id = BigInt(value)
  } catch {
    return null
  }

  if (id < 1n || id > BIGINT_MAX) return null
  return id.toString()
}

// Maps one database row onto the public API shape. Only columns selected above
// are read, and nothing is fabricated: missing values stay null and a missing
// primary specialty stays null.
function toPublicDoctor(row) {
  const specialties = Array.isArray(row.specialties) ? row.specialties : []
  const primary = specialties.find(specialty => specialty.isPrimary) ?? null

  const displayName = [row.title, row.first_name, row.last_name]
    .filter(part => typeof part === 'string' && part.trim() !== '')
    .join(' ')

  return {
    id: row.id,
    firstName: row.first_name,
    lastName: row.last_name,
    displayName,
    title: row.title,
    specialties,
    primarySpecialty: primary
      ? { id: primary.id, name: primary.name, slug: primary.slug }
      : null,
    yearsOfExperience: row.years_of_experience,
    practiceLocation: row.practice_location,
    clinicName: row.clinic_name,
    // NUMERIC is returned by `pg` as a string to preserve exact precision, so
    // the fee is passed through unchanged rather than lossily converted.
    consultationFee: row.consultation_fee,
    bio: row.bio,
    photoUrl: row.photo_url,
    languages: row.languages,
    directoryStatus: row.directory_status,
  }
}

// An invalid id and an ineligible doctor are reported identically, so the API
// does not reveal whether an account exists but is not public.
function doctorNotFound() {
  const error = new Error('Doctor not found')
  error.status = 404
  return error
}

export function createDoctorsRouter({
  pool: dbPool = pool,
  doctorPhotoStorage = null,
  patientAppointmentService = null,
} = {}) {
  const router = Router()
  const photoStorage = doctorPhotoStorage ?? createDoctorPhotoStorage()

  router.get('/photos/:filename', async (req, res, next) => {
    try {
      const photo = await photoStorage.openPublicPhoto(`/api/doctors/photos/${req.params.filename}`)
      if (!photo) return res.status(404).json({ error: 'Photo not found.' })
      res.setHeader('Content-Type', photo.mimeType)
      res.setHeader('Content-Length', String(photo.size))
      res.setHeader('Cache-Control', 'public, max-age=3600')
      res.setHeader('X-Content-Type-Options', 'nosniff')
      photo.stream.on('error', next)
      return photo.stream.pipe(res)
    } catch (error) {
      return next(error)
    }
  })

// GET /api/doctors — the public doctor directory.
// Ordered by name so repeated requests return a stable, predictable list.
router.get('/', async (req, res) => {
  const { rows } = await dbPool.query(`
    ${PUBLIC_DOCTOR_SELECT}
    ORDER BY u.last_name ASC, u.first_name ASC, u.id ASC
  `)

  res.status(200).json(rows.map(toPublicDoctor))
})

// GET /api/doctors/:id — one public doctor, addressed by the account id
// (`users.id`) because that is the id the frontend uses in its routes.
router.get('/:id', async (req, res) => {
  const id = parseDoctorId(req.params.id)
  if (id === null) throw doctorNotFound()

  const { rows } = await dbPool.query(
    `
      ${PUBLIC_DOCTOR_SELECT}
        AND u.id = $1
    `,
    [id]
  )

  if (rows.length === 0) throw doctorNotFound()

  res.status(200).json(toPublicDoctor(rows[0]))
})

// GET /api/doctors/:id/availability — public doctor schedule availability.
router.get('/:id/availability', async (req, res, next) => {
  if (!patientAppointmentService || typeof patientAppointmentService.getDoctorAvailability !== 'function') {
    return res.status(503).json({ error: 'Appointment availability is currently unavailable.' })
  }
  try {
    const from = typeof req.query?.from === 'string' ? req.query.from : null
    const days = req.query?.days !== undefined ? req.query.days : 7
    const availability = await patientAppointmentService.getDoctorAvailability(req.params.id, { from, days })
    if (!availability) throw doctorNotFound()
    return res.status(200).json(availability)
  } catch (error) {
    if (error instanceof PatientAppointmentError) {
      return res.status(error.status).json({ error: error.message, code: error.code })
    }
    return next(error)
  }
})

// GET /api/doctors/:id/reviews — public doctor reviews and rating summary.
// No authentication required: reviews are public patient feedback.
// Returns at most 20 most recent reviews plus rating aggregate.
router.get('/:id/reviews', async (req, res) => {
  const id = parseDoctorId(req.params.id)
  if (id === null) throw doctorNotFound()

  const { rows: reviews } = await dbPool.query(`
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
     LIMIT 20
  `, [id])

  const { rows: ratingRows } = await dbPool.query(`
    SELECT COUNT(*)::int AS review_count,
           COALESCE(ROUND(AVG(r.rating)::numeric, 2), 0) AS average_rating
      FROM doctor_reviews AS r
     WHERE r.doctor_id = $1
  `, [id])

  const reviewList = reviews.map(row => ({
    reviewId: row.review_id,
    appointmentId: row.appointment_id,
    patientId: row.patient_id,
    patientName: `${row.patient_first_name} ${row.patient_last_name}`.trim(),
    rating: row.rating,
    comment: row.comment ?? null,
    createdAt: row.created_at,
  }))

  res.status(200).json({
    reviews: reviewList,
    rating: {
      reviewCount: ratingRows[0].review_count,
      averageRating: Number(ratingRows[0].average_rating),
    },
  })
})

  return router
}

export default createDoctorsRouter()
