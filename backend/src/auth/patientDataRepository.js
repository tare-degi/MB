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

/** Parameterized, session-identity-scoped patient read queries. */
export function createPatientDataRepository({ pool } = {}) {
  if (!pool || typeof pool.query !== 'function') throw new TypeError('A PostgreSQL pool is required.')

  return Object.freeze({
    async findPatientProfile(userId) {
      const { rows } = await pool.query(`
        SELECT u.id::text AS id,
               u.email,
               u.first_name,
               u.last_name,
               u.phone,
               u.status,
               u.email_verified_at,
               u.created_at AS account_created_at,
               p.date_of_birth,
               p.gender,
               p.address
          FROM users AS u
          LEFT JOIN patient_profiles AS p ON p.user_id = u.id
         WHERE u.id = $1
           AND u.role = 'patient'
           AND u.status = 'active'
           AND u.email_verified_at IS NOT NULL
         LIMIT 1
      `, [normalizeUserId(userId)])
      return rows[0] ?? null
    },

    async listPatientAppointments(userId) {
      const { rows } = await pool.query(`
        SELECT a.id::text AS id,
               a.scheduled_date,
               a.scheduled_time,
               a.duration_minutes,
               a.visit_type,
               a.consultation_mode,
               a.reason,
               a.status,
               a.reference,
               a.created_at,
               doctor.id::text AS doctor_id,
               doctor.first_name AS doctor_first_name,
               doctor.last_name AS doctor_last_name,
               dp.title AS doctor_title,
               dp.practice_location AS doctor_practice_location,
               s.name AS specialty,
               EXISTS (
                 SELECT 1 FROM doctor_reviews AS dr
                 WHERE dr.appointment_id = a.id
               ) AS reviewed
           FROM appointments AS a
           JOIN users AS doctor
             ON doctor.id = a.doctor_id
            AND doctor.role = 'doctor'
           LEFT JOIN doctor_profiles AS dp ON dp.user_id = doctor.id
           LEFT JOIN specialties AS s ON s.id = a.specialty_id
          WHERE a.patient_id = $1
          ORDER BY a.scheduled_date DESC, a.scheduled_time DESC, a.id DESC
      `, [normalizeUserId(userId)])
      return rows
    },
  })
}

export default createPatientDataRepository
