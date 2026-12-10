import {
  ADVANCE_BOOKING_DAYS,
  MIN_BOOKING_NOTICE_MS,
  addCalendarDays,
  clinicDateTimeToUtcMs,
  getClinicNow,
  isValidIsoDate,
  isValidTimeHHMM,
} from './appointmentTime.js'

const ALLOWED_STATUSES = new Set(['pending', 'confirmed', 'rejected', 'rescheduled', 'cancelled', 'completed', 'no_show'])
const MAX_REASON_LENGTH = 1000

function normalizeStatus(value) {
  if (typeof value !== 'string') throw new TypeError('Appointment status must be a string.')
  const status = value.toLowerCase().trim()
  if (!ALLOWED_STATUSES.has(status)) throw new TypeError('Invalid appointment status.')
  return status
}

export class DoctorAppointmentError extends Error {
  constructor(message, status, code = 'doctor_appointment_error') {
    super(message)
    this.name = 'DoctorAppointmentError'
    this.status = status
    this.code = code
  }
}

function normalizePositiveId(value, label) {
  if (typeof value === 'number' && Number.isSafeInteger(value) && value > 0) {
    return String(value)
  }
  if (typeof value === 'string' && /^\d+$/.test(value.trim()) && BigInt(value.trim()) > 0n) {
    return value.trim()
  }
  throw new DoctorAppointmentError(`${label} is invalid.`, 400, 'invalid_id')
}

/** Doctor appointment business logic: list, view, transition statuses, and reschedule. */
export function createDoctorAppointmentService({
  repository,
  patientNotificationService = null,
  auditService = null,
  now = () => Date.now(),
} = {}) {
  if (!repository
    || typeof repository.listOwnAppointments !== 'function'
    || typeof repository.getOwnAppointment !== 'function'
    || typeof repository.updateOwnAppointmentStatus !== 'function') {
    throw new TypeError('A doctor appointment repository with list, get, and update methods is required.')
  }
  if (patientNotificationService !== null
    && typeof patientNotificationService.createNotificationOnClient !== 'function') {
    throw new TypeError('A patient notification service with createNotificationOnClient() is required.')
  }
  if (auditService !== null && typeof auditService.record !== 'function') {
    throw new TypeError('An audit service with record() is required.')
  }

  return Object.freeze({
    async listOwnAppointments(userId, filters = {}) {
      return repository.listOwnAppointments(userId, filters)
    },

    async getOwnAppointment(userId, appointmentId) {
      return repository.getOwnAppointment(userId, appointmentId)
    },

    async updateOwnAppointmentStatus(userId, appointmentId, nextStatus, options = {}) {
      const normalizedStatus = normalizeStatus(nextStatus)
      const result = await repository.updateOwnAppointmentStatus(userId, appointmentId, normalizedStatus, options)
      if (result === null) {
        throw new DoctorAppointmentError('Appointment not found or not owned by this Doctor.', 404)
      }
      if (result.status === 'invalid_transition') {
        throw new DoctorAppointmentError(
          `Cannot move appointment from ${result.currentStatus} to ${result.nextStatus}.`,
          409
        )
      }
      if (auditService) {
        await auditService.record({
          userId,
          eventType: 'appointment_status_changed',
          success: true,
          metadata: {
            appointmentId,
            previousStatus: result.previousStatus,
            newStatus: result.status,
          },
        })
      }
      return result
    },

    async rescheduleAppointment({
      doctorId,
      appointmentId,
      scheduledDate,
      scheduledTime,
      reason = null,
    } = {}) {
      if (typeof repository.rescheduleAppointment !== 'function') {
        throw new TypeError('Repository does not support rescheduleAppointment().')
      }
      if (!patientNotificationService) {
        throw new TypeError('A patient notification service is required for rescheduling.')
      }

      const normalizedDoctorId = normalizePositiveId(doctorId, 'Doctor ID')
      const normalizedAppointmentId = normalizePositiveId(appointmentId, 'Appointment ID')

      const dateStr = typeof scheduledDate === 'string' ? scheduledDate.trim() : ''
      if (!isValidIsoDate(dateStr)) {
        throw new DoctorAppointmentError('Provide a valid scheduledDate in YYYY-MM-DD format.', 400, 'invalid_date')
      }
      const timeStr = typeof scheduledTime === 'string' ? scheduledTime.trim() : ''
      if (!isValidTimeHHMM(timeStr)) {
        throw new DoctorAppointmentError('Provide a valid scheduledTime in HH:MM format.', 400, 'invalid_time')
      }

      let normalizedReason = null
      if (reason !== undefined && reason !== null && reason !== '') {
        if (typeof reason !== 'string') {
          throw new DoctorAppointmentError('Reason must be a string.', 400, 'invalid_reason')
        }
        const trimmed = reason.trim()
        if (trimmed.length > MAX_REASON_LENGTH) {
          throw new DoctorAppointmentError(
            `Reason must not exceed ${MAX_REASON_LENGTH} characters.`,
            400,
            'reason_too_long'
          )
        }
        normalizedReason = trimmed || null
      }

      const clinicNow = getClinicNow(now())
      const minDate = clinicNow.date
      const maxDate = addCalendarDays(minDate, ADVANCE_BOOKING_DAYS)
      if (dateStr < minDate || dateStr > maxDate) {
        throw new DoctorAppointmentError(
          `Appointments can only be rescheduled between ${minDate} and ${maxDate}.`,
          400,
          'date_out_of_horizon'
        )
      }
      const slotUtcMs = clinicDateTimeToUtcMs(dateStr, timeStr)
      if (slotUtcMs < clinicNow.epochMs + MIN_BOOKING_NOTICE_MS) {
        throw new DoctorAppointmentError(
          'Appointments must be rescheduled at least 1 hour in advance.',
          400,
          'insufficient_notice'
        )
      }

      const outcome = await repository.rescheduleAppointment({
        doctorId: normalizedDoctorId,
        appointmentId: normalizedAppointmentId,
        scheduledDate: dateStr,
        scheduledTime: timeStr,
        reason: normalizedReason,
        afterCreate: async (replacementAppointment, originalRow, client) => {
          await patientNotificationService.createNotificationOnClient(client, {
            patientId: originalRow.patient_id,
            type: 'appointment_rescheduled',
            title: 'Appointment rescheduled',
            message: `Your appointment was rescheduled to ${replacementAppointment.scheduledDate} at ${replacementAppointment.scheduledTime}.`,
            appointmentId: replacementAppointment.id,
            idempotencyKey: `appointment_rescheduled:${originalRow.id}`,
          })
        },
      })

      switch (outcome.status) {
        case 'created':
          return {
            originalAppointmentId: outcome.originalAppointmentId,
            appointment: outcome.appointment,
          }
        case 'not_found':
          throw new DoctorAppointmentError('Appointment not found or not owned by this Doctor.', 404, 'appointment_not_found')
        case 'invalid_status':
          throw new DoctorAppointmentError(
            `Cannot reschedule an appointment in ${outcome.currentStatus} status.`,
            409,
            'invalid_status'
          )
        case 'already_rescheduled':
          throw new DoctorAppointmentError('This appointment has already been rescheduled.', 409, 'already_rescheduled')
        case 'slot_outside_schedule':
          throw new DoctorAppointmentError('Requested time is outside your published availability.', 409, 'slot_outside_schedule')
        case 'slot_conflict':
          throw new DoctorAppointmentError('Requested time conflicts with another appointment.', 409, 'slot_conflict')
        case 'duplicate_booking':
          throw new DoctorAppointmentError('Patient already has an active appointment at that time.', 409, 'duplicate_booking')
        case 'doctor_unavailable':
          throw new DoctorAppointmentError('Doctor is not currently eligible for appointments.', 422, 'doctor_unavailable')
        case 'patient_ineligible':
          throw new DoctorAppointmentError('Patient account is not active for appointments.', 409, 'patient_ineligible')
        default:
          throw new DoctorAppointmentError('Could not reschedule appointment.', 409, outcome.status || 'reschedule_error')
      }
    },
  })
}

export default createDoctorAppointmentService
