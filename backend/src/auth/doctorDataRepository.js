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

/** Parameterized, session-identity-scoped Doctor profile read and write queries. */
export function createDoctorDataRepository({ pool } = {}) {
  if (!pool || typeof pool.query !== 'function' || typeof pool.connect !== 'function') {
    throw new TypeError('A PostgreSQL pool with query() and connect() is required.')
  }

  const eligibleDoctorWhere = `
    FROM users AS u
    JOIN doctor_profiles AS dp ON dp.user_id = u.id
   WHERE u.id = $1
     AND u.role = 'doctor'
     AND u.status = 'active'
     AND u.email_verified_at IS NOT NULL`

  return Object.freeze({
    async findDoctorProfile(userId) {
      const { rows } = await pool.query(`
        SELECT u.id::text AS user_id,
               u.email,
               u.first_name,
               u.last_name,
               (u.email_verified_at IS NOT NULL) AS email_verified,
               dp.id::text AS profile_id,
               dp.title,
               dp.bio,
               dp.years_of_experience,
               dp.consultation_fee,
               dp.practice_location,
               dp.clinic_name,
               dp.photo_url,
               dp.languages,
               dp.directory_status,
               dp.approval_status,
               dp.approved_at,
               dp.qualifications,
               dp.education_history,
               dp.submitted_at,
               dp.approval_notes,
               specialty_data.specialties
          FROM users AS u
          JOIN doctor_profiles AS dp ON dp.user_id = u.id
          LEFT JOIN LATERAL (
            SELECT json_agg(
                     json_build_object(
                       'id', s.id::text,
                       'name', s.name,
                       'isPrimary', ds.is_primary
                     )
                     ORDER BY ds.is_primary DESC, s.name ASC, s.id ASC
                   ) AS specialties
              FROM doctor_specialties AS ds
              JOIN specialties AS s ON s.id = ds.specialty_id
             WHERE ds.doctor_id = dp.id
          ) AS specialty_data ON true
         WHERE u.id = $1
           AND u.role = 'doctor'
           AND u.status = 'active'
           AND u.email_verified_at IS NOT NULL
         LIMIT 1
      `, [normalizeUserId(userId)])
      return rows[0] ?? null
    },

    async findDoctorPhotoState(userId) {
      const { rows } = await pool.query(`
        SELECT dp.id::text AS profile_id,
               dp.photo_url
          ${eligibleDoctorWhere}
         LIMIT 1
      `, [normalizeUserId(userId)])
      return rows[0] ?? null
    },

    async updateDoctorPhotoUrl(userId, photoUrl) {
      const normalizedPhotoUrl = photoUrl === null ? null : String(photoUrl)
      const { rows } = await pool.query(`
        UPDATE doctor_profiles AS dp
           SET photo_url = $2,
               updated_at = now()
          FROM users AS u
         WHERE dp.user_id = u.id
           AND u.id = $1
           AND u.role = 'doctor'
           AND u.status = 'active'
           AND u.email_verified_at IS NOT NULL
        RETURNING dp.id::text AS profile_id,
                  dp.photo_url
      `, [normalizeUserId(userId), normalizedPhotoUrl])
      return rows[0] ?? null
    },

    /**
     * Updates the authenticated Doctor's ordinary presentation profile. Only the
     * explicitly allowed fields are written; approval workflow state, reviewer
     * fields, directory eligibility inputs, specialties, and qualifications-owned
     * authoritative fields are never modified here.
     *
     * Returns the freshly written ordinary fields, or null when the session
     * identity no longer matches an eligible Doctor profile.
     */
    async updateOrdinaryProfile(userId, { bio, consultationFee, practiceLocation, clinicName, languages }) {
      const { rows } = await pool.query(`
        UPDATE doctor_profiles AS dp
           SET bio = $2,
               consultation_fee = $3,
               practice_location = $4,
               clinic_name = $5,
               languages = $6::text[],
               updated_at = now()
          FROM users AS u
         WHERE dp.user_id = u.id
           AND u.id = $1
           AND u.role = 'doctor'
           AND u.status = 'active'
           AND u.email_verified_at IS NOT NULL
        RETURNING dp.id::text AS profile_id,
                  dp.bio,
                  dp.consultation_fee,
                  dp.practice_location,
                  dp.clinic_name,
                  dp.languages
      `, [
        normalizeUserId(userId),
        bio,
        consultationFee,
        practiceLocation,
        clinicName,
        languages,
      ])
      return rows[0] ?? null
    },
  })
}

export default createDoctorDataRepository
