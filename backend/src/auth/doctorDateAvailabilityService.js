import {
  ADVANCE_BOOKING_DAYS,
  SLOT_DURATION_MINUTES,
  addCalendarDays,
  getClinicNow,
  isValidIsoDate,
  isValidTimeHHMM,
  timeToMinutes,
} from './appointmentTime.js'

export class DoctorDateAvailabilityError extends Error {
  constructor(message, status, code = 'availability_error') {
    super(message)
    this.name = 'DoctorDateAvailabilityError'
    this.status = status
    this.code = code
  }
}

function validateWindow(win) {
  if (!win || typeof win !== 'object' || Array.isArray(win)) {
    throw new DoctorDateAvailabilityError('Provide valid start and end times.', 400, 'invalid_window')
  }
  const startTime = typeof win.startTime === 'string' ? win.startTime.trim().slice(0, 5) : ''
  const endTime = typeof win.endTime === 'string' ? win.endTime.trim().slice(0, 5) : ''
  if (!isValidTimeHHMM(startTime) || !isValidTimeHHMM(endTime)) {
    throw new DoctorDateAvailabilityError('Times must be valid 24-hour HH:MM values.', 400, 'invalid_time')
  }
  const startMin = timeToMinutes(startTime)
  const endMin = timeToMinutes(endTime)
  if (endMin <= startMin) {
    throw new DoctorDateAvailabilityError('End time must be later than start time.', 400, 'invalid_time_order')
  }
  if (endMin - startMin < SLOT_DURATION_MINUTES) {
    throw new DoctorDateAvailabilityError(
      `Each availability window must be at least ${SLOT_DURATION_MINUTES} minutes.`,
      400,
      'window_too_short'
    )
  }
  return { startTime, endTime, startMin, endMin }
}

function validatePublishEntries(entries, { minDate, maxDate }) {
  if (!Array.isArray(entries) || entries.length === 0) {
    throw new DoctorDateAvailabilityError('Select at least one date and time window to publish.', 400, 'empty_entries')
  }
  if (entries.length > ADVANCE_BOOKING_DAYS + 1) {
    throw new DoctorDateAvailabilityError('Too many dates in a single publish request.', 400, 'too_many_entries')
  }

  const seenDates = new Set()
  const validated = []

  for (const entry of entries) {
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
      throw new DoctorDateAvailabilityError('Each entry must specify a date and time windows.', 400, 'invalid_entry')
    }
    const availableDate = typeof entry.availableDate === 'string' ? entry.availableDate.trim() : ''
    if (!isValidIsoDate(availableDate)) {
      throw new DoctorDateAvailabilityError('Provide valid dates in YYYY-MM-DD format.', 400, 'invalid_date')
    }
    if (availableDate < minDate || availableDate > maxDate) {
      throw new DoctorDateAvailabilityError(
        `Dates must fall between ${minDate} and ${maxDate}.`,
        400,
        'date_out_of_horizon'
      )
    }
    if (seenDates.has(availableDate)) {
      throw new DoctorDateAvailabilityError(
        `Duplicate date ${availableDate} in publish request.`,
        400,
        'duplicate_date'
      )
    }
    seenDates.add(availableDate)

    if (!Array.isArray(entry.windows) || entry.windows.length === 0) {
      throw new DoctorDateAvailabilityError(
        `Provide at least one availability window for ${availableDate}.`,
        400,
        'empty_windows'
      )
    }

    const windows = entry.windows.map(validateWindow).sort((a, b) => a.startMin - b.startMin)
    for (let i = 1; i < windows.length; i += 1) {
      if (windows[i].startMin < windows[i - 1].endMin) {
        throw new DoctorDateAvailabilityError(
          `Overlapping time windows on ${availableDate} are not permitted.`,
          400,
          'overlapping_windows'
        )
      }
    }

    validated.push({
      availableDate,
      windows: windows.map(({ startTime, endTime }) => ({ startTime, endTime })),
    })
  }

  return validated
}

/** Doctor date-specific availability management service. */
export function createDoctorDateAvailabilityService({
  repository,
  now = () => Date.now(),
} = {}) {
  if (!repository
    || typeof repository.listOwnAvailabilities !== 'function'
    || typeof repository.publishOwnAvailabilities !== 'function'
    || typeof repository.updateOwnAvailability !== 'function'
    || typeof repository.deleteOwnAvailability !== 'function') {
    throw new TypeError('A doctor date availability repository is required.')
  }

  return Object.freeze({
    async listOwnAvailabilities(userId, { from = null, to = null } = {}) {
      const clinicNow = getClinicNow(now())
      const minDate = clinicNow.date
      const maxDate = addCalendarDays(minDate, ADVANCE_BOOKING_DAYS)

      const fromDate = from ? String(from).trim() : minDate
      const toDate = to ? String(to).trim() : maxDate
      if (!isValidIsoDate(fromDate) || !isValidIsoDate(toDate) || toDate < fromDate) {
        throw new DoctorDateAvailabilityError('Provide a valid date range.', 400, 'invalid_date_range')
      }

      const items = await repository.listOwnAvailabilities(userId, { fromDate, toDate })
      if (items === null) return null
      return {
        minDate,
        maxDate,
        availabilities: items,
      }
    },

    async publishOwnAvailabilities(userId, entries) {
      const clinicNow = getClinicNow(now())
      const minDate = clinicNow.date
      const maxDate = addCalendarDays(minDate, ADVANCE_BOOKING_DAYS)
      const validated = validatePublishEntries(entries, { minDate, maxDate })

      const result = await repository.publishOwnAvailabilities(userId, validated)
      if (result === null) {
        throw new DoctorDateAvailabilityError('Doctor profile not found.', 404, 'doctor_not_found')
      }
      if (result.status === 'overlap_conflict') {
        throw new DoctorDateAvailabilityError(
          `The window ${result.startTime}–${result.endTime} on ${result.availableDate} overlaps an existing published window.`,
          409,
          'overlap_conflict'
        )
      }
      return result.availabilities
    },

    async updateOwnAvailability(userId, availabilityId, { startTime, endTime }) {
      const win = validateWindow({ startTime, endTime })
      const result = await repository.updateOwnAvailability(userId, availabilityId, {
        startTime: win.startTime,
        endTime: win.endTime,
      })
      if (result.status === 'doctor_not_found' || result.status === 'not_found') {
        throw new DoctorDateAvailabilityError('Availability window not found.', 404, 'not_found')
      }
      if (result.status === 'has_active_appointments') {
        throw new DoctorDateAvailabilityError(
          `Cannot narrow availability on ${result.availableDate} because pending or confirmed appointments already exist in this window.`,
          409,
          'has_active_appointments'
        )
      }
      if (result.status === 'overlap_conflict') {
        throw new DoctorDateAvailabilityError(
          `This time range overlaps another published window on ${result.availableDate}.`,
          409,
          'overlap_conflict'
        )
      }
      return result.availability
    },

    async deleteOwnAvailability(userId, availabilityId) {
      const result = await repository.deleteOwnAvailability(userId, availabilityId)
      if (result.status === 'doctor_not_found' || result.status === 'not_found') {
        throw new DoctorDateAvailabilityError('Availability window not found.', 404, 'not_found')
      }
      if (result.status === 'has_active_appointments') {
        throw new DoctorDateAvailabilityError(
          `Cannot remove availability on ${result.availableDate} because pending or confirmed appointments already exist in this window.`,
          409,
          'has_active_appointments'
        )
      }
      return { deleted: true, id: result.id }
    },
  })
}

export default createDoctorDateAvailabilityService
