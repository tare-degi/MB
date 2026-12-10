import { apiGet, apiPut } from './client.js'

export const ISO_WEEKDAYS = Object.freeze([
  { dayOfWeek: 1, name: 'Monday' },
  { dayOfWeek: 2, name: 'Tuesday' },
  { dayOfWeek: 3, name: 'Wednesday' },
  { dayOfWeek: 4, name: 'Thursday' },
  { dayOfWeek: 5, name: 'Friday' },
  { dayOfWeek: 6, name: 'Saturday' },
  { dayOfWeek: 7, name: 'Sunday' },
])

const TIME_PATTERN = /^(?:[01]\d|2[0-3]):[0-5]\d$/

export function validateDoctorScheduleResponse(payload) {
  if (!payload || !Array.isArray(payload.schedule) || payload.schedule.length !== 7) {
    throw new Error('Carepoint returned an invalid weekly schedule.')
  }
  const weekdays = new Set()
  const schedule = payload.schedule.map(day => {
    if (!day
      || !Number.isInteger(day.dayOfWeek)
      || day.dayOfWeek < 1
      || day.dayOfWeek > 7
      || weekdays.has(day.dayOfWeek)
      || typeof day.isAvailable !== 'boolean'
      || (day.isAvailable
        ? typeof day.startTime !== 'string'
          || typeof day.endTime !== 'string'
          || !TIME_PATTERN.test(day.startTime)
          || !TIME_PATTERN.test(day.endTime)
        : day.startTime !== null || day.endTime !== null)) {
      throw new Error('Carepoint returned an invalid weekly schedule.')
    }
    weekdays.add(day.dayOfWeek)
    return {
      dayOfWeek: day.dayOfWeek,
      isAvailable: day.isAvailable,
      startTime: day.startTime,
      endTime: day.endTime,
    }
  }).sort((left, right) => left.dayOfWeek - right.dayOfWeek)
  if (weekdays.size !== 7) throw new Error('Carepoint returned an invalid weekly schedule.')
  return schedule
}

export async function getDoctorSchedule() {
  return validateDoctorScheduleResponse(await apiGet('/api/doctor/schedule'))
}

export async function saveDoctorSchedule(schedule) {
  return validateDoctorScheduleResponse(await apiPut('/api/doctor/schedule', { schedule }))
}
