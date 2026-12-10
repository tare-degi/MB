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

function timeOfDay(value) {
  return typeof value === 'string' ? value.slice(0, 5) : null
}

/** Parameterized, authenticated-Doctor-owned weekly schedule queries. */
export function createDoctorScheduleRepository({ pool } = {}) {
  if (!pool || typeof pool.query !== 'function' || typeof pool.connect !== 'function') {
    throw new TypeError('A PostgreSQL pool with query() and connect() is required.')
  }

  return Object.freeze({
    async getOwnSchedule(userId) {
      const { rows } = await pool.query(`
        SELECT dp.id::text AS profile_id,
               weekdays.day_of_week,
               COALESCE(ds.is_available, false) AS is_available,
               ds.start_time,
               ds.end_time
          FROM users AS u
          JOIN doctor_profiles AS dp ON dp.user_id = u.id
          CROSS JOIN generate_series(1, 7) AS weekdays(day_of_week)
          LEFT JOIN doctor_schedules AS ds
            ON ds.doctor_id = dp.id
           AND ds.day_of_week = weekdays.day_of_week
         WHERE u.id = $1
           AND u.role = 'doctor'
           AND u.status = 'active'
           AND u.email_verified_at IS NOT NULL
         ORDER BY weekdays.day_of_week ASC
      `, [normalizeUserId(userId)])

      if (rows.length === 0) return null
      return rows.map(row => ({
        dayOfWeek: Number(row.day_of_week),
        isAvailable: row.is_available === true,
        startTime: timeOfDay(row.start_time),
        endTime: timeOfDay(row.end_time),
      }))
    },

    async replaceOwnSchedule(userId, schedule) {
      const normalizedUserId = normalizeUserId(userId)
      return withTransaction(pool, async client => {
        const { rows } = await client.query(`
          SELECT dp.id::text AS profile_id
            FROM users AS u
            JOIN doctor_profiles AS dp ON dp.user_id = u.id
           WHERE u.id = $1
             AND u.role = 'doctor'
             AND u.status = 'active'
             AND u.email_verified_at IS NOT NULL
           FOR UPDATE OF dp
        `, [normalizedUserId])
        if (rows.length === 0) return null

        const profileId = rows[0].profile_id
        for (const day of schedule) {
          await client.query(`
            INSERT INTO doctor_schedules (
              doctor_id, day_of_week, is_available, start_time, end_time
            )
            VALUES ($1, $2, $3, $4, $5)
            ON CONFLICT (doctor_id, day_of_week)
            DO UPDATE SET
              is_available = EXCLUDED.is_available,
              start_time = EXCLUDED.start_time,
              end_time = EXCLUDED.end_time,
              updated_at = now()
          `, [profileId, day.dayOfWeek, day.isAvailable, day.startTime, day.endTime])
        }
        return schedule
      })
    },
  })
}

export default createDoctorScheduleRepository
