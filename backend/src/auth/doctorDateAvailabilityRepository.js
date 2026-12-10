import { withTransaction } from '../db/transaction.js'
import { timeToMinutes } from './appointmentTime.js'

const MAX_DATABASE_ID = 9_223_372_036_854_775_807n

function normalizeBigIntId(value, label = 'ID') {
  let id
  if (typeof value === 'bigint') id = value
  else if (typeof value === 'number' && Number.isSafeInteger(value)) id = BigInt(value)
  else if (typeof value === 'string' && /^\d+$/.test(value)) id = BigInt(value)
  else throw new TypeError(`${label} must be a positive PostgreSQL BIGINT.`)

  if (id < 1n || id > MAX_DATABASE_ID) {
    throw new TypeError(`${label} must be a positive PostgreSQL BIGINT.`)
  }
  return id.toString()
}

function formatDateValue(value) {
  if (value instanceof Date) {
    const y = value.getUTCFullYear()
    const m = String(value.getUTCMonth() + 1).padStart(2, '0')
    const d = String(value.getUTCDate()).padStart(2, '0')
    return `${y}-${m}-${d}`
  }
  return typeof value === 'string' ? value.slice(0, 10) : String(value ?? '')
}

function formatTimeValue(value) {
  return typeof value === 'string' ? value.slice(0, 5) : ''
}

function mapRow(row) {
  return {
    id: row.id,
    availableDate: formatDateValue(row.available_date),
    startTime: formatTimeValue(row.start_time),
    endTime: formatTimeValue(row.end_time),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  }
}

class OverlapConflictError extends Error {
  constructor(payload) {
    super('Availability overlap conflict')
    this.payload = payload
  }
}

/** Parameterized repository for Doctor-owned date-specific availability windows. */
export function createDoctorDateAvailabilityRepository({ pool } = {}) {
  if (!pool || typeof pool.query !== 'function' || typeof pool.connect !== 'function') {
    throw new TypeError('A PostgreSQL pool with query() and connect() is required.')
  }

  async function findDoctorContext(queryable, userId, { lockProfile = false } = {}) {
    const lockClause = lockProfile ? '\n       FOR UPDATE OF dp' : ''
    const { rows } = await queryable.query(`
      SELECT u.id::text AS user_id,
             dp.id::text AS profile_id
        FROM users AS u
        JOIN doctor_profiles AS dp ON dp.user_id = u.id
       WHERE u.id = $1
         AND u.role = 'doctor'
         AND u.status = 'active'
         AND u.email_verified_at IS NOT NULL
       LIMIT 1${lockClause}
    `, [normalizeBigIntId(userId, 'User ID')])
    return rows[0] ?? null
  }

  return Object.freeze({
    async listOwnAvailabilities(userId, { fromDate, toDate }) {
      const doctor = await findDoctorContext(pool, userId)
      if (!doctor) return null

      const { rows } = await pool.query(`
        SELECT id::text AS id,
               available_date,
               start_time,
               end_time,
               created_at,
               updated_at
          FROM doctor_date_availabilities
         WHERE doctor_id = $1
           AND available_date BETWEEN $2::date AND $3::date
         ORDER BY available_date ASC, start_time ASC
      `, [doctor.profile_id, fromDate, toDate])

      return rows.map(mapRow)
    },

    async publishOwnAvailabilities(userId, entries) {
      const normalizedUserId = normalizeBigIntId(userId, 'User ID')
      try {
        return await withTransaction(pool, async client => {
          const doctor = await findDoctorContext(client, normalizedUserId)
          if (!doctor) return null

          const inserted = []
          for (const entry of entries) {
            for (const win of entry.windows) {
              try {
                const { rows } = await client.query(`
                  INSERT INTO doctor_date_availabilities (
                    doctor_id, available_date, start_time, end_time
                  )
                  VALUES ($1, $2::date, $3::time, $4::time)
                  RETURNING id::text AS id,
                            available_date,
                            start_time,
                            end_time,
                            created_at,
                            updated_at
                `, [doctor.profile_id, entry.availableDate, win.startTime, win.endTime])
                inserted.push(mapRow(rows[0]))
              } catch (error) {
                if (error?.code === '23P01') {
                  throw new OverlapConflictError({
                    status: 'overlap_conflict',
                    availableDate: entry.availableDate,
                    startTime: win.startTime,
                    endTime: win.endTime,
                  })
                }
                throw error
              }
            }
          }
          return { status: 'published', availabilities: inserted }
        })
      } catch (error) {
        if (error instanceof OverlapConflictError) return error.payload
        throw error
      }
    },

    async updateOwnAvailability(userId, availabilityId, { startTime, endTime }) {
      const normalizedUserId = normalizeBigIntId(userId, 'User ID')
      const normalizedAvailId = normalizeBigIntId(availabilityId, 'Availability ID')

      try {
        return await withTransaction(pool, async client => {
          const doctor = await findDoctorContext(client, normalizedUserId, { lockProfile: true })
          if (!doctor) return { status: 'doctor_not_found' }

          const { rows: existingRows } = await client.query(`
            SELECT id::text AS id,
                   available_date,
                   start_time,
                   end_time
              FROM doctor_date_availabilities
             WHERE id = $1
               AND doctor_id = $2
             LIMIT 1
             FOR UPDATE
          `, [normalizedAvailId, doctor.profile_id])

          if (existingRows.length === 0) return { status: 'not_found' }
          const existing = existingRows[0]
          const availableDate = formatDateValue(existing.available_date)
          const oldStart = formatTimeValue(existing.start_time)
          const oldEnd = formatTimeValue(existing.end_time)

          // Check whether any active (pending/confirmed) appointments inside the
          // existing window would become invalid under the new [startTime, endTime) window.
          const { rows: apptRows } = await client.query(`
            SELECT scheduled_time,
                   duration_minutes
              FROM appointments
             WHERE doctor_id = $1
               AND scheduled_date = $2::date
               AND status IN ('pending', 'confirmed')
          `, [doctor.user_id, availableDate])

          const oldStartMin = timeToMinutes(oldStart)
          const oldEndMin = timeToMinutes(oldEnd)
          const newStartMin = timeToMinutes(startTime)
          const newEndMin = timeToMinutes(endTime)

          for (const appt of apptRows) {
            const apptStartMin = timeToMinutes(formatTimeValue(appt.scheduled_time))
            const apptEndMin = apptStartMin + Number(appt.duration_minutes)
            const wasInsideOld = apptStartMin >= oldStartMin && apptEndMin <= oldEndMin
            if (wasInsideOld && (apptStartMin < newStartMin || apptEndMin > newEndMin)) {
              return { status: 'has_active_appointments', availableDate }
            }
          }

          try {
            const { rows: updatedRows } = await client.query(`
              UPDATE doctor_date_availabilities
                 SET start_time = $1::time,
                     end_time = $2::time,
                     updated_at = now()
               WHERE id = $3
                 AND doctor_id = $4
              RETURNING id::text AS id,
                        available_date,
                        start_time,
                        end_time,
                        created_at,
                        updated_at
            `, [startTime, endTime, normalizedAvailId, doctor.profile_id])
            return { status: 'updated', availability: mapRow(updatedRows[0]) }
          } catch (error) {
            if (error?.code === '23P01') {
              throw new OverlapConflictError({ status: 'overlap_conflict', availableDate })
            }
            throw error
          }
        })
      } catch (error) {
        if (error instanceof OverlapConflictError) return error.payload
        throw error
      }
    },

    async deleteOwnAvailability(userId, availabilityId) {
      const normalizedUserId = normalizeBigIntId(userId, 'User ID')
      const normalizedAvailId = normalizeBigIntId(availabilityId, 'Availability ID')

      return withTransaction(pool, async client => {
        const doctor = await findDoctorContext(client, normalizedUserId, { lockProfile: true })
        if (!doctor) return { status: 'doctor_not_found' }

        const { rows: existingRows } = await client.query(`
          SELECT id::text AS id,
                 available_date,
                 start_time,
                 end_time
            FROM doctor_date_availabilities
           WHERE id = $1
             AND doctor_id = $2
           LIMIT 1
           FOR UPDATE
        `, [normalizedAvailId, doctor.profile_id])

        if (existingRows.length === 0) return { status: 'not_found' }
        const existing = existingRows[0]
        const availableDate = formatDateValue(existing.available_date)
        const oldStartMin = timeToMinutes(formatTimeValue(existing.start_time))
        const oldEndMin = timeToMinutes(formatTimeValue(existing.end_time))

        const { rows: apptRows } = await client.query(`
          SELECT scheduled_time,
                 duration_minutes
            FROM appointments
           WHERE doctor_id = $1
             AND scheduled_date = $2::date
             AND status IN ('pending', 'confirmed')
        `, [doctor.user_id, availableDate])

        for (const appt of apptRows) {
          const apptStartMin = timeToMinutes(formatTimeValue(appt.scheduled_time))
          const apptEndMin = apptStartMin + Number(appt.duration_minutes)
          if (apptStartMin < oldEndMin && apptEndMin > oldStartMin) {
            return { status: 'has_active_appointments', availableDate }
          }
        }

        await client.query(`
          DELETE FROM doctor_date_availabilities
           WHERE id = $1
             AND doctor_id = $2
        `, [normalizedAvailId, doctor.profile_id])

        return { status: 'deleted', id: normalizedAvailId }
      })
    },
  })
}

export default createDoctorDateAvailabilityRepository
