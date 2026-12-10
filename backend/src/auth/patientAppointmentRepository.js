import { withTransaction } from '../db/transaction.js'
import {
  formatDateValue,
  formatTimeValue,
  insertPendingAppointmentOnClient,
  normalizeBigIntId,
} from './sharedAppointmentWriter.js'

/** Parameterized PostgreSQL repository for patient appointment availability and booking. */
export function createPatientAppointmentRepository({ pool } = {}) {
  if (!pool || typeof pool.query !== 'function' || typeof pool.connect !== 'function') {
    throw new TypeError('A PostgreSQL pool with query() and connect() is required.')
  }

  return Object.freeze({
    /**
     * Fetches a bookable doctor's weekly schedule and occupied slot ranges
     * within `[fromDate, toDate]` without exposing any patient PII.
     */
    async getDoctorAvailabilityData(doctorId, { fromDate, toDate }) {
      const normalizedDoctorId = normalizeBigIntId(doctorId, 'Doctor ID')

      const { rows: doctorRows } = await pool.query(`
        SELECT u.id::text AS doctor_user_id,
               dp.id::text AS doctor_profile_id
          FROM users AS u
          JOIN doctor_profiles AS dp ON dp.user_id = u.id
         WHERE u.id = $1
           AND u.role = 'doctor'
           AND u.status = 'active'
           AND dp.approval_status = 'approved'
           AND dp.directory_status = 'available'
         LIMIT 1
      `, [normalizedDoctorId])

      if (doctorRows.length === 0) return null
      const doctorProfileId = doctorRows[0].doctor_profile_id

      const { rows: availabilityRows } = await pool.query(`
        SELECT available_date,
               start_time,
               end_time
          FROM doctor_date_availabilities
         WHERE doctor_id = $1
           AND available_date BETWEEN $2::date AND $3::date
         ORDER BY available_date ASC, start_time ASC
      `, [doctorProfileId, fromDate, toDate])

      const { rows: occupiedRows } = await pool.query(`
        SELECT scheduled_date,
               scheduled_time,
               duration_minutes
          FROM appointments
         WHERE doctor_id = $1
           AND scheduled_date BETWEEN $2::date AND $3::date
           AND status IN ('pending', 'confirmed')
         ORDER BY scheduled_date ASC, scheduled_time ASC
      `, [normalizedDoctorId, fromDate, toDate])

      return {
        doctorId: normalizedDoctorId,
        dateAvailabilities: availabilityRows.map(row => ({
          availableDate: formatDateValue(row.available_date),
          startTime: formatTimeValue(row.start_time),
          endTime: formatTimeValue(row.end_time),
        })),
        occupiedSlots: occupiedRows.map(row => ({
          scheduledDate: formatDateValue(row.scheduled_date),
          scheduledTime: formatTimeValue(row.scheduled_time),
          durationMinutes: Number(row.duration_minutes),
        })),
      }
    },

    /**
     * Atomically validates doctor eligibility, schedule window, specialty, and
     * duplicate/overlap constraints, then inserts a pending appointment.
     */
    async createAppointment({
      patientId,
      doctorId,
      specialtyId = null,
      scheduledDate,
      scheduledTime,
      visitType,
      consultationMode,
      reason,
      afterCreate = null,
    }) {
      return withTransaction(pool, client => insertPendingAppointmentOnClient(client, {
        patientId,
        doctorId,
        specialtyId,
        scheduledDate,
        scheduledTime,
        visitType,
        consultationMode,
        reason,
        requireDateAvailability: true,
        afterCreate,
      }))
    },
  })
}

export default createPatientAppointmentRepository
