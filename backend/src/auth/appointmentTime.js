export const CLINIC_TIMEZONE = 'Africa/Addis_Ababa'
export const SLOT_DURATION_MINUTES = 30
export const ADVANCE_BOOKING_DAYS = 60
export const MIN_BOOKING_NOTICE_MS = 60 * 60 * 1000 // 1 hour

// Ethiopia (Africa/Addis_Ababa) is permanently UTC+03:00 with no DST.
const CLINIC_UTC_OFFSET_MS = 3 * 60 * 60 * 1000
const ISO_DATE_PATTERN = /^(\d{4})-(\d{2})-(\d{2})$/
const TIME_HHMM_PATTERN = /^(\d{2}):(\d{2})$/

/** Returns true if `value` is a valid calendar YYYY-MM-DD date. */
export function isValidIsoDate(value) {
  if (typeof value !== 'string') return false
  const match = ISO_DATE_PATTERN.exec(value)
  if (!match) return false
  const year = Number(match[1])
  const month = Number(match[2])
  const day = Number(match[3])
  if (month < 1 || month > 12 || day < 1 || day > 31) return false
  const check = new Date(Date.UTC(year, month - 1, day))
  return (
    check.getUTCFullYear() === year
    && check.getUTCMonth() === month - 1
    && check.getUTCDate() === day
  )
}

/** Returns true if `value` is a valid 24-hour HH:MM time (00:00 .. 23:59). */
export function isValidTimeHHMM(value) {
  if (typeof value !== 'string') return false
  const match = TIME_HHMM_PATTERN.exec(value)
  if (!match) return false
  const hours = Number(match[1])
  const minutes = Number(match[2])
  return hours >= 0 && hours <= 23 && minutes >= 0 && minutes <= 59
}

/** Converts HH:MM to total minutes since midnight. */
export function timeToMinutes(timeStr) {
  const [hours, minutes] = timeStr.split(':').map(Number)
  return hours * 60 + minutes
}

/** Formats minutes since midnight (0..1439) as HH:MM. */
export function minutesToTime(totalMinutes) {
  const hours = Math.floor(totalMinutes / 60)
  const minutes = totalMinutes % 60
  return `${String(hours).padStart(2, '0')}:${String(minutes).padStart(2, '0')}`
}

/**
 * Converts a wall-clock date/time in `Africa/Addis_Ababa` to UTC epoch milliseconds.
 */
export function clinicDateTimeToUtcMs(dateStr, timeStr) {
  const [year, month, day] = dateStr.split('-').map(Number)
  const [hours, minutes] = timeStr.split(':').map(Number)
  return Date.UTC(year, month - 1, day, hours, minutes, 0, 0) - CLINIC_UTC_OFFSET_MS
}

/**
 * Returns the current clinic wall-clock date (`YYYY-MM-DD`), time (`HH:MM`),
 * and UTC epoch milliseconds in `Africa/Addis_Ababa`.
 */
export function getClinicNow(nowMs = Date.now()) {
  const formatter = new Intl.DateTimeFormat('en-CA', {
    timeZone: CLINIC_TIMEZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  })
  const parts = Object.fromEntries(
    formatter.formatToParts(new Date(nowMs)).map(part => [part.type, part.value])
  )
  const hour = parts.hour === '24' ? '00' : parts.hour
  return {
    date: `${parts.year}-${parts.month}-${parts.day}`,
    time: `${hour}:${parts.minute}`,
    epochMs: nowMs,
  }
}

/** Adds `days` calendar days to a validated YYYY-MM-DD string. */
export function addCalendarDays(dateStr, days) {
  const [year, month, day] = dateStr.split('-').map(Number)
  const dt = new Date(Date.UTC(year, month - 1, day + days))
  const y = dt.getUTCFullYear()
  const m = String(dt.getUTCMonth() + 1).padStart(2, '0')
  const d = String(dt.getUTCDate()).padStart(2, '0')
  return `${y}-${m}-${d}`
}

/** Returns ISO day of week (1 = Monday ... 7 = Sunday) for a YYYY-MM-DD date. */
export function isoDayOfWeek(dateStr) {
  const [year, month, day] = dateStr.split('-').map(Number)
  const jsDay = new Date(Date.UTC(year, month - 1, day)).getUTCDay()
  return jsDay === 0 ? 7 : jsDay
}

/**
 * Generates fixed 30-minute slot start times ('HH:MM') that fit completely inside
 * `[startTime, endTime)`.
 */
export function generate30MinuteSlots(startTime, endTime) {
  if (!isValidTimeHHMM(startTime) || !isValidTimeHHMM(endTime)) return []
  const startMin = timeToMinutes(startTime)
  const endMin = timeToMinutes(endTime)
  if (endMin - startMin < SLOT_DURATION_MINUTES) return []
  const slots = []
  for (let min = startMin; min + SLOT_DURATION_MINUTES <= endMin; min += SLOT_DURATION_MINUTES) {
    slots.push(minutesToTime(min))
  }
  return slots
}
