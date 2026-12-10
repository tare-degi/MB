const WEEKDAYS = new Set([1, 2, 3, 4, 5, 6, 7])
const TIME_PATTERN = /^(?:[01]\d|2[0-3]):[0-5]\d$/
const SCHEDULE_FIELDS = new Set(['dayOfWeek', 'isAvailable', 'startTime', 'endTime'])

export class DoctorScheduleInputError extends Error {
  constructor() {
    super('Provide a valid weekly schedule with one entry for each weekday.')
    this.name = 'DoctorScheduleInputError'
    this.status = 400
  }
}

function validateSchedule(schedule) {
  if (!Array.isArray(schedule) || schedule.length !== 7) throw new DoctorScheduleInputError()
  const seenDays = new Set()
  const validated = []

  for (const day of schedule) {
    if (!day || typeof day !== 'object' || Array.isArray(day)
      || Object.keys(day).some(key => !SCHEDULE_FIELDS.has(key))
      || Object.keys(day).length !== SCHEDULE_FIELDS.size
      || !Number.isInteger(day.dayOfWeek)
      || !WEEKDAYS.has(day.dayOfWeek)
      || seenDays.has(day.dayOfWeek)
      || typeof day.isAvailable !== 'boolean') {
      throw new DoctorScheduleInputError()
    }

    seenDays.add(day.dayOfWeek)
    if (day.isAvailable) {
      if (typeof day.startTime !== 'string'
        || typeof day.endTime !== 'string'
        || !TIME_PATTERN.test(day.startTime)
        || !TIME_PATTERN.test(day.endTime)
        || day.endTime <= day.startTime) {
        throw new DoctorScheduleInputError()
      }
      validated.push(Object.freeze({
        dayOfWeek: day.dayOfWeek,
        isAvailable: true,
        startTime: day.startTime,
        endTime: day.endTime,
      }))
    } else {
      if (day.startTime !== null || day.endTime !== null) throw new DoctorScheduleInputError()
      validated.push(Object.freeze({
        dayOfWeek: day.dayOfWeek,
        isAvailable: false,
        startTime: null,
        endTime: null,
      }))
    }
  }

  if (seenDays.size !== 7) throw new DoctorScheduleInputError()
  validated.sort((left, right) => left.dayOfWeek - right.dayOfWeek)
  return Object.freeze(validated)
}

function freezeSchedule(schedule) {
  return Object.freeze(schedule.map(day => Object.freeze({
    dayOfWeek: Number(day.dayOfWeek),
    isAvailable: day.isAvailable === true,
    startTime: day.startTime ?? null,
    endTime: day.endTime ?? null,
  })))
}

/** Read and replace only the authenticated Doctor's weekly schedule. */
export function createDoctorScheduleService({ repository } = {}) {
  if (!repository || typeof repository.getOwnSchedule !== 'function'
    || typeof repository.replaceOwnSchedule !== 'function') {
    throw new TypeError('A Doctor schedule repository is required.')
  }

  return Object.freeze({
    async getOwnSchedule(userId) {
      const schedule = await repository.getOwnSchedule(userId)
      return schedule === null ? null : freezeSchedule(schedule)
    },

    async updateOwnSchedule(userId, schedule) {
      const validated = validateSchedule(schedule)
      const updated = await repository.replaceOwnSchedule(userId, validated)
      return updated === null ? null : freezeSchedule(updated)
    },
  })
}

export default createDoctorScheduleService
