import { withTransaction } from '../db/transaction.js'
import { insertPendingAppointmentOnClient } from './sharedAppointmentWriter.js'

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

const ALLOWED_STATUSES = new Set(['pending', 'confirmed', 'rejected', 'rescheduled', 'cancelled', 'completed', 'no_show'])

function normalizeStatus(value) {
  if (typeof value !== 'string') throw new TypeError('Appointment status must be a string.')
  const status = value.toLowerCase().trim()
  if (!ALLOWED_STATUSES.has(status)) throw new TypeError('Invalid appointment status.')
  return status
}

const STATUS_TRANSITIONS = new Map([
  ['pending', new Set(['confirmed', 'rejected', 'rescheduled'])],
  ['confirmed', new Set(['completed', 'rescheduled', 'cancelled', 'no_show'])],
  ['rescheduled', new Set(['confirmed', 'cancelled'])],
])

function canTransition(currentStatus, nextStatus) {
  const allowed = STATUS_TRANSITIONS.get(currentStatus)
  return Boolean(allowed && allowed.has(nextStatus))
}

/** Parameterized, authenticated-Doctor-owned appointment queries. */
export function createDoctorAppointmentRepository({ pool } = {}) {
  if (!pool || typeof pool.query !== 'function' || typeof pool.connect !== 'function') {
    throw new TypeError('A PostgreSQL pool with query() and connect() is required.')
  }

  return Object.freeze({
    async listOwnAppointments(userId, { status = null, fromDate = null, toDate = null, search = null } = {}) {
      const normalizedUserId = normalizeUserId(userId)
      let sql = `
        SELECT a.id::text AS appointment_id,
               a.patient_id::text AS patient_id,
               u.first_name AS patient_first_name,
               u.last_name AS patient_last_name,
               u.email AS patient_email,
               s.id::text AS specialty_id,
               s.name AS specialty_name,
               a.scheduled_date,
               a.scheduled_time,
               a.duration_minutes,
               a.visit_type,
               a.consultation_mode,
               a.reason,
               a.status,
               a.reference,
               a.cancelled_at,
               a.cancellation_reason,
               a.created_at,
               a.updated_at
          FROM appointments AS a
          JOIN users AS u ON u.id = a.patient_id
          LEFT JOIN specialties AS s ON s.id = a.specialty_id
         WHERE a.doctor_id = $1
      `
      const params = [normalizedUserId]
      let paramIndex = 2

      if (status) {
        sql += ` AND a.status = $${paramIndex}`
        params.push(status)
        paramIndex += 1
      }
      if (fromDate) {
        sql += ` AND a.scheduled_date >= $${paramIndex}`
        params.push(fromDate)
        paramIndex += 1
      }
      if (toDate) {
        sql += ` AND a.scheduled_date <= $${paramIndex}`
        params.push(toDate)
        paramIndex += 1
      }
      if (search) {
        sql += ` AND (lower(u.first_name) LIKE lower($${paramIndex}) OR lower(u.last_name) LIKE lower($${paramIndex}))`
        params.push(`%${search}%`)
        paramIndex += 1
      }

      sql += ` ORDER BY a.scheduled_date ASC, a.scheduled_time ASC`

      const { rows } = await pool.query(sql, params)
      return rows.map(row => ({
        appointmentId: row.appointment_id,
        patientId: row.patient_id,
        patientName: `${row.patient_first_name} ${row.patient_last_name}`.trim(),
        patientEmail: row.patient_email,
        specialtyId: row.specialty_id ?? null,
        specialtyName: row.specialty_name ?? null,
        scheduledDate: row.scheduled_date,
        scheduledTime: row.scheduled_time,
        durationMinutes: row.duration_minutes,
        visitType: row.visit_type,
        consultationMode: row.consultation_mode,
        reason: row.reason,
        status: row.status,
        reference: row.reference,
        cancelledAt: row.cancelled_at ?? null,
        cancellationReason: row.cancellation_reason ?? null,
        createdAt: row.created_at,
        updatedAt: row.updated_at,
      }))
    },

    async getOwnAppointment(userId, appointmentId) {
      const normalizedUserId = normalizeUserId(userId)
      const { rows } = await pool.query(`
        SELECT a.id::text AS appointment_id,
               a.patient_id::text AS patient_id,
               u.first_name AS patient_first_name,
               u.last_name AS patient_last_name,
               u.email AS patient_email,
               s.id::text AS specialty_id,
               s.name AS specialty_name,
               a.scheduled_date,
               a.scheduled_time,
               a.duration_minutes,
               a.visit_type,
               a.consultation_mode,
               a.reason,
               a.status,
               a.reference,
               a.cancelled_at,
               a.cancellation_reason,
               a.created_at,
               a.updated_at
          FROM appointments AS a
          JOIN users AS u ON u.id = a.patient_id
          LEFT JOIN specialties AS s ON s.id = a.specialty_id
         WHERE a.id = $1
           AND a.doctor_id = $2
      `, [appointmentId, normalizedUserId])
      if (rows.length === 0) return null
      const row = rows[0]
      return {
        appointmentId: row.appointment_id,
        patientId: row.patient_id,
        patientName: `${row.patient_first_name} ${row.patient_last_name}`.trim(),
        patientEmail: row.patient_email,
        specialtyId: row.specialty_id ?? null,
        specialtyName: row.specialty_name ?? null,
        scheduledDate: row.scheduled_date,
        scheduledTime: row.scheduled_time,
        durationMinutes: row.duration_minutes,
        visitType: row.visit_type,
        consultationMode: row.consultation_mode,
        reason: row.reason,
        status: row.status,
        reference: row.reference,
        cancelledAt: row.cancelled_at ?? null,
        cancellationReason: row.cancellation_reason ?? null,
        createdAt: row.created_at,
        updatedAt: row.updated_at,
      }
    },

    async updateOwnAppointmentStatus(userId, appointmentId, nextStatus, { reason = null } = {}) {
      const normalizedUserId = normalizeUserId(userId)
      const normalizedNextStatus = normalizeStatus(nextStatus)
      return withTransaction(pool, async client => {
        const { rows } = await client.query(`
          SELECT a.status AS current_status
            FROM appointments AS a
           WHERE a.id = $1
             AND a.doctor_id = $2
        `, [appointmentId, normalizedUserId])
        if (rows.length === 0) return null

        const currentStatus = rows[0].current_status
        if (!canTransition(currentStatus, normalizedNextStatus)) {
          return Object.freeze({ status: 'invalid_transition', currentStatus, nextStatus: normalizedNextStatus })
        }

        const updateParams = [normalizedNextStatus]
        let paramIndex = 3
        let extraSql = ''
        if (normalizedNextStatus === 'cancelled') {
          extraSql = `, cancelled_at = now(), cancellation_reason = $${paramIndex}`
          updateParams.push(reason ?? null)
          paramIndex += 1
        }
        if (normalizedNextStatus === 'rescheduled') {
          extraSql = `, status = 'pending'`
          // Reschedule keeps status pending so the patient sees the new request
        }

        const { rows: updated } = await client.query(`
          UPDATE appointments
             SET status = $1${extraSql},
                 updated_at = now()
           WHERE id = $2
             AND doctor_id = $3
          RETURNING id::text AS appointment_id,
                    status,
                    updated_at
        `, [normalizedNextStatus, appointmentId, normalizedUserId])

        if (updated.length === 0) return null
        return Object.freeze({
          appointmentId: updated[0].appointment_id,
          status: updated[0].status,
          previousStatus: currentStatus,
          updatedAt: updated[0].updated_at,
        })
      })
    },

    async rescheduleAppointment({
      doctorId,
      appointmentId,
      scheduledDate,
      scheduledTime,
      reason = null,
      afterCreate = null,
    }) {
      const normalizedDoctorId = normalizeUserId(doctorId)
      const normalizedAppointmentId = normalizeUserId(appointmentId)

      try {
        return await withTransaction(pool, async client => {
          // 1. Lock the original appointment scoped to both ID and authenticated Doctor.
          const { rows: origRows } = await client.query(`
            SELECT id::text AS id,
                   patient_id::text AS patient_id,
                   doctor_id::text AS doctor_id,
                   specialty_id::text AS specialty_id,
                   visit_type,
                   consultation_mode,
                   reason,
                   status
              FROM appointments
             WHERE id = $1
               AND doctor_id = $2
               FOR UPDATE
          `, [normalizedAppointmentId, normalizedDoctorId])

          if (origRows.length === 0) {
            return { status: 'not_found' }
          }
          const original = origRows[0]
          if (original.status !== 'pending' && original.status !== 'confirmed') {
            return { status: 'invalid_status', currentStatus: original.status }
          }

          // 2. Verify no replacement appointment already exists.
          const { rows: replRows } = await client.query(`
            SELECT id::text AS id
              FROM appointments
             WHERE rescheduled_from_appointment_id = $1
             LIMIT 1
          `, [normalizedAppointmentId])
          if (replRows.length > 0) {
            return { status: 'already_rescheduled' }
          }

          // 3. Create replacement appointment via shared writer with savepoint protection
          //    against internal 23P01/23505 catches that leave PostgreSQL subtransaction aborted.
          const effectiveReason = typeof reason === 'string' && reason.trim()
            ? reason.trim()
            : original.reason

          await client.query('SAVEPOINT before_reschedule_insert')
          const writeOutcome = await insertPendingAppointmentOnClient(client, {
            patientId: original.patient_id,
            doctorId: normalizedDoctorId,
            specialtyId: original.specialty_id ?? null,
            scheduledDate,
            scheduledTime,
            visitType: original.visit_type,
            consultationMode: original.consultation_mode,
            reason: effectiveReason,
            offerId: null,
            offerSlotId: null,
            rescheduledFromAppointmentId: normalizedAppointmentId,
            requireDateAvailability: true,
            afterCreate: async (replacementAppointment, txClient) => {
              // 4. Mark original appointment as rescheduled inside the same transaction.
              const { rowCount } = await txClient.query(`
                UPDATE appointments
                   SET status = 'rescheduled',
                       updated_at = now()
                 WHERE id = $1
                   AND doctor_id = $2
                   AND status IN ('pending', 'confirmed')
              `, [normalizedAppointmentId, normalizedDoctorId])
              if (rowCount !== 1) {
                throw new Error('Failed to mark original appointment as rescheduled.')
              }

              // 5. Create Patient notification inside the same transaction.
              if (typeof afterCreate === 'function') {
                await afterCreate(replacementAppointment, original, txClient)
              }
            },
          })

          if (writeOutcome.status === 'slot_conflict' || writeOutcome.status === 'slot_already_booked') {
            await client.query('ROLLBACK TO SAVEPOINT before_reschedule_insert')
            await client.query('RELEASE SAVEPOINT before_reschedule_insert')
            return writeOutcome
          }
          await client.query('RELEASE SAVEPOINT before_reschedule_insert')

          if (writeOutcome.status !== 'created') {
            return writeOutcome
          }

          return {
            status: 'created',
            originalAppointmentId: normalizedAppointmentId,
            appointment: writeOutcome.appointment,
          }
        })
      } catch (error) {
        if (error?.code === '23505'
          && error?.constraint === 'appointments_one_replacement_per_original_idx') {
          return { status: 'already_rescheduled' }
        }
        throw error
      }
    },
  })
}

export default createDoctorAppointmentRepository
