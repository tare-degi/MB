import { ISO_WEEKDAYS } from '../../api/doctorSchedule.js'

const TIME_PATTERN = /^(?:[01]\d|2[0-3]):[0-5]\d$/

export function updateScheduleDay(schedule, dayOfWeek, changes) {
  return schedule.map(day => day.dayOfWeek === dayOfWeek ? { ...day, ...changes } : day)
}

export function validateScheduleDraft(schedule) {
  const errors = {}
  for (const { dayOfWeek, name } of ISO_WEEKDAYS) {
    const day = schedule.find(item => item.dayOfWeek === dayOfWeek)
    if (!day) {
      errors[dayOfWeek] = `${name}: schedule data is missing. Reload and try again.`
    } else if (day.isAvailable) {
      if (!TIME_PATTERN.test(day.startTime ?? '') || !TIME_PATTERN.test(day.endTime ?? '')) {
        errors[dayOfWeek] = `${name}: enter a valid start and end time in 24-hour HH:mm format.`
      } else if (day.endTime <= day.startTime) {
        errors[dayOfWeek] = `${name}: the end time must be later than the start time.`
      }
    }
  }
  return errors
}

export function toDoctorSchedulePayload(schedule) {
  return ISO_WEEKDAYS.map(({ dayOfWeek }) => {
    const day = schedule.find(item => item.dayOfWeek === dayOfWeek)
    return {
      dayOfWeek,
      isAvailable: day?.isAvailable === true,
      startTime: day?.isAvailable === true ? day.startTime : null,
      endTime: day?.isAvailable === true ? day.endTime : null,
    }
  })
}

export function isScheduleDirty(schedule, savedSchedule) {
  if (!schedule || !savedSchedule) return false
  return JSON.stringify(toDoctorSchedulePayload(schedule))
    !== JSON.stringify(toDoctorSchedulePayload(savedSchedule))
}

export async function runScheduleSaveExclusive(lock, operation) {
  if (lock.current) return false
  lock.current = true
  try {
    await operation()
    return true
  } finally {
    lock.current = false
  }
}
