import {
  ADVANCE_BOOKING_DAYS,
  CLINIC_TIMEZONE,
  MIN_BOOKING_NOTICE_MS,
  SLOT_DURATION_MINUTES,
  addCalendarDays,
  clinicDateTimeToUtcMs,
  generate30MinuteSlots,
  getClinicNow,
  isValidIsoDate,
  isValidTimeHHMM,
  isoDayOfWeek,
  timeToMinutes,
} from './appointmentTime.js'

const ALLOWED_VISIT_TYPES = new Set(['first_visit', 'follow_up', 'ongoing_care'])
const ALLOWED_CONSULTATION_MODES = new Set(['in_person', 'video'])
const MAX_REASON_LENGTH = 1000
const DEFAULT_AVAILABILITY_DAYS = 7
const MAX_AVAILABILITY_DAYS = 61

export class PatientAppointmentError extends Error {
  constructor(message, status, code = 'appointment_error') {
    super(message)
    this.name = 'PatientAppointmentError'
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
  throw new PatientAppointmentError(`${label} is invalid.`, 400, 'invalid_id')
}

function slotOverlapsOccupied(slotDate, slotStartMin, occupiedSlots) {
  const slotEndMin = slotStartMin + SLOT_DURATION_MINUTES
  for (const occ of occupiedSlots) {
    if (occ.scheduledDate !== slotDate) continue
    const occStartMin = timeToMinutes(occ.scheduledTime)
    const occEndMin = occStartMin + occ.durationMinutes
    if (slotStartMin < occEndMin && slotEndMin > occStartMin) {
      return true
    }
  }
  return false
}

/** Patient appointment availability and creation service. */
export function createPatientAppointmentService({
  repository,
  patientClinicRegistrationService = null,
  auditService = null,
  now = () => Date.now(),
} = {}) {
  if (!repository
    || typeof repository.getDoctorAvailabilityData !== 'function'
    || typeof repository.createAppointment !== 'function') {
    throw new TypeError('A patient appointment repository is required.')
  }
  if (patientClinicRegistrationService !== null
    && typeof patientClinicRegistrationService.checkApproval !== 'function') {
    throw new TypeError('patientClinicRegistrationService must have checkApproval().')
  }
  if (auditService !== null && typeof auditService.record !== 'function') {
    throw new TypeError('An audit service with record() is required.')
  }

  return Object.freeze({
    /**
     * Returns available 30-minute slots for a bookable doctor over the requested
     * date window, strictly bounded to `[today, today + 60 days]` in `Africa/Addis_Ababa`.
     */
    async getDoctorAvailability(doctorId, { from = null, days = DEFAULT_AVAILABILITY_DAYS } = {}) {
      const normalizedDoctorId = normalizePositiveId(doctorId, 'Doctor ID')
      const clinicNow = getClinicNow(now())
      const minDate = clinicNow.date
      const maxDate = addCalendarDays(minDate, ADVANCE_BOOKING_DAYS)

      const fromDate = from == null || from === '' ? minDate : String(from).trim()
      if (!isValidIsoDate(fromDate)) {
        throw new PatientAppointmentError('Provide a valid start date in YYYY-MM-DD format.', 400, 'invalid_date')
      }
      if (fromDate < minDate || fromDate > maxDate) {
        throw new PatientAppointmentError(
          `Availability can only be requested between ${minDate} and ${maxDate}.`,
          400,
          'date_out_of_horizon'
        )
      }

      const parsedDays = typeof days === 'number' ? days : Number.parseInt(String(days), 10)
      if (!Number.isInteger(parsedDays) || parsedDays < 1 || parsedDays > MAX_AVAILABILITY_DAYS) {
        throw new PatientAppointmentError(
          `Days must be an integer between 1 and ${MAX_AVAILABILITY_DAYS}.`,
          400,
          'invalid_days'
        )
      }

      const requestedEnd = addCalendarDays(fromDate, parsedDays - 1)
      const toDate = requestedEnd > maxDate ? maxDate : requestedEnd

      const data = await repository.getDoctorAvailabilityData(normalizedDoctorId, {
        fromDate,
        toDate,
      })
      if (!data) return null

      const windowsByDate = new Map()
      for (const win of (data.dateAvailabilities ?? [])) {
        const list = windowsByDate.get(win.availableDate) ?? []
        list.push(win)
        windowsByDate.set(win.availableDate, list)
      }
      const earliestAllowedMs = clinicNow.epochMs + MIN_BOOKING_NOTICE_MS

      const resultDays = []
      let cursor = fromDate
      while (cursor <= toDate) {
        const dow = isoDayOfWeek(cursor)
        const dayWindows = windowsByDate.get(cursor) ?? []
        const rawSlotSet = new Set()
        for (const win of dayWindows) {
          for (const slotTime of generate30MinuteSlots(win.startTime, win.endTime)) {
            rawSlotSet.add(slotTime)
          }
        }
        const rawSlots = Array.from(rawSlotSet).sort((a, b) => timeToMinutes(a) - timeToMinutes(b))

        const slots = rawSlots.map(slotTime => {
          const slotStartMs = clinicDateTimeToUtcMs(cursor, slotTime)
          const meetsNotice = slotStartMs >= earliestAllowedMs
          const isOccupied = slotOverlapsOccupied(cursor, timeToMinutes(slotTime), data.occupiedSlots)
          return {
            time: slotTime,
            available: meetsNotice && !isOccupied,
          }
        })

        resultDays.push({
          date: cursor,
          dayOfWeek: dow,
          isAvailable: dayWindows.length > 0,
          windows: dayWindows.map(w => ({ startTime: w.startTime, endTime: w.endTime })),
          slots,
        })
        cursor = addCalendarDays(cursor, 1)
      }

      return {
        doctorId: data.doctorId,
        timezone: CLINIC_TIMEZONE,
        slotDurationMinutes: SLOT_DURATION_MINUTES,
        advanceBookingDays: ADVANCE_BOOKING_DAYS,
        minimumNoticeMinutes: 60,
        days: resultDays,
      }
    },

    /**
     * Validates and creates a real PostgreSQL-backed pending appointment
     * for the authenticated patient.
     */
    async createAppointment({
      patientId,
      doctorId,
      specialtyId = null,
      scheduledDate,
      scheduledTime,
      visitType = 'first_visit',
      consultationMode = 'in_person',
      reason,
      ip = null,
    } = {}) {
      const normalizedPatientId = normalizePositiveId(patientId, 'Patient ID')
      const normalizedDoctorId = normalizePositiveId(doctorId, 'Doctor ID')
      const normalizedSpecialtyId = specialtyId !== null && specialtyId !== undefined && specialtyId !== ''
        ? normalizePositiveId(specialtyId, 'Specialty ID')
        : null

      if (normalizedPatientId === normalizedDoctorId) {
        throw new PatientAppointmentError('You cannot book an appointment with yourself.', 400, 'self_booking')
      }

      const dateStr = typeof scheduledDate === 'string' ? scheduledDate.trim() : ''
      if (!isValidIsoDate(dateStr)) {
        throw new PatientAppointmentError('Provide a valid appointment date in YYYY-MM-DD format.', 400, 'invalid_date')
      }

      const timeStr = typeof scheduledTime === 'string' ? scheduledTime.trim().slice(0, 5) : ''
      if (!isValidTimeHHMM(timeStr)) {
        throw new PatientAppointmentError('Provide a valid appointment time in HH:MM format.', 400, 'invalid_time')
      }

      const normalizedVisitType = typeof visitType === 'string' ? visitType.trim().toLowerCase() : ''
      if (!ALLOWED_VISIT_TYPES.has(normalizedVisitType)) {
        throw new PatientAppointmentError('Select a valid consultation visit type.', 400, 'invalid_visit_type')
      }

      const normalizedMode = typeof consultationMode === 'string' ? consultationMode.trim().toLowerCase() : ''
      if (!ALLOWED_CONSULTATION_MODES.has(normalizedMode)) {
        throw new PatientAppointmentError('Select a valid consultation mode.', 400, 'invalid_consultation_mode')
      }

      const trimmedReason = typeof reason === 'string' ? reason.trim() : ''
      if (!trimmedReason || trimmedReason.length > MAX_REASON_LENGTH) {
        throw new PatientAppointmentError(
          `Provide a reason for your visit (1 to ${MAX_REASON_LENGTH} characters).`,
          400,
          'invalid_reason'
        )
      }

      const clinicNow = getClinicNow(now())
      const minDate = clinicNow.date
      const maxDate = addCalendarDays(minDate, ADVANCE_BOOKING_DAYS)

      if (dateStr < minDate) {
        throw new PatientAppointmentError('Appointment date cannot be in the past.', 400, 'past_date')
      }
      if (dateStr > maxDate) {
        throw new PatientAppointmentError(
          `Appointments cannot be booked more than ${ADVANCE_BOOKING_DAYS} days in advance.`,
          400,
          'outside_horizon'
        )
      }

      const slotStartMs = clinicDateTimeToUtcMs(dateStr, timeStr)
      if (slotStartMs <= clinicNow.epochMs) {
        throw new PatientAppointmentError('Appointment time cannot be in the past.', 400, 'past_time')
      }
      if (slotStartMs < clinicNow.epochMs + MIN_BOOKING_NOTICE_MS) {
        throw new PatientAppointmentError(
          'Appointments must be booked at least 1 hour in advance.',
          400,
          'insufficient_notice'
        )
      }

      // PCRI enforcement: standard patient bookings require clinic registration approval.
      if (patientClinicRegistrationService) {
        const approved = await patientClinicRegistrationService.checkApproval(normalizedPatientId)
        if (!approved) {
          throw new PatientAppointmentError(
            'Clinic registration approval is required before booking appointments.',
            403,
            'pcr_approval_required'
          )
        }
      }

      const outcome = await repository.createAppointment({
        patientId: normalizedPatientId,
        doctorId: normalizedDoctorId,
        specialtyId: normalizedSpecialtyId,
        scheduledDate: dateStr,
        scheduledTime: timeStr,
        visitType: normalizedVisitType,
        consultationMode: normalizedMode,
        reason: trimmedReason,
        afterCreate: async (appointment, client) => {
          if (auditService) {
            await auditService.record({
              userId: normalizedPatientId,
              eventType: 'appointment_requested',
              success: true,
              ip,
              metadata: {
                appointmentId: appointment.id,
                doctorId: appointment.doctorId,
                scheduledDate: appointment.scheduledDate,
                scheduledTime: appointment.scheduledTime,
                reference: appointment.reference,
              },
            }, { queryable: client })
          }
        },
      })

      if (outcome.status === 'patient_ineligible') {
        throw new PatientAppointmentError('Your patient account is not eligible to book appointments.', 403, 'patient_ineligible')
      }
      if (outcome.status === 'doctor_unavailable') {
        throw new PatientAppointmentError('The selected doctor is not available for online booking.', 404, 'doctor_unavailable')
      }
      if (outcome.status === 'invalid_specialty') {
        throw new PatientAppointmentError('The selected specialty is not valid for this doctor.', 400, 'invalid_specialty')
      }
      if (outcome.status === 'slot_outside_schedule') {
        throw new PatientAppointmentError('The selected time does not match the doctor’s available schedule.', 400, 'slot_outside_schedule')
      }
      if (outcome.status === 'duplicate_booking') {
        throw new PatientAppointmentError('You already have an active booking request for this time slot.', 409, 'duplicate_booking')
      }
      if (outcome.status === 'slot_conflict') {
        throw new PatientAppointmentError('This time slot was just requested by another patient. Please choose another available time.', 409, 'slot_conflict')
      }

      return outcome.appointment
    },
  })
}

export default createPatientAppointmentService
