const CLINIC_TIMEZONE = 'Africa/Addis_Ababa'
const TIME_PATTERN = /^(?:[01]\d|2[0-3]):[0-5]\d$/
export const ADVANCE_HORIZON_DAYS = 60

export function getClinicTodayDate(nowMs = Date.now()) {
  const formatter = new Intl.DateTimeFormat('en-CA', {
    timeZone: CLINIC_TIMEZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  })
  const parts = Object.fromEntries(
    formatter.formatToParts(new Date(nowMs)).map(part => [part.type, part.value])
  )
  return `${parts.year}-${parts.month}-${parts.day}`
}

export function addDays(dateStr, days) {
  const [y, m, d] = dateStr.split('-').map(Number)
  const dt = new Date(Date.UTC(y, m - 1, d + days))
  return `${dt.getUTCFullYear()}-${String(dt.getUTCMonth() + 1).padStart(2, '0')}-${String(dt.getUTCDate()).padStart(2, '0')}`
}

export function isoWeekday(dateStr) {
  const [y, m, d] = dateStr.split('-').map(Number)
  const day = new Date(Date.UTC(y, m - 1, d)).getUTCDay()
  return day === 0 ? 7 : day
}

export function timeToMinutes(timeStr) {
  const [h, m] = timeStr.split(':').map(Number)
  return h * 60 + m
}

export function getHorizonDates(minDate, maxDate) {
  const dates = []
  let cursor = minDate
  while (cursor <= maxDate) {
    dates.push(cursor)
    cursor = addDays(cursor, 1)
  }
  return dates
}

export function getMonthsInHorizon(minDate, maxDate) {
  const seen = new Set()
  const months = []
  let cursor = minDate
  while (cursor <= maxDate) {
    const key = cursor.slice(0, 7)
    if (!seen.has(key)) {
      seen.add(key)
      months.push(key)
    }
    cursor = addDays(cursor, 1)
  }
  return months
}

export function getCalendarGridForMonth(monthKey) {
  const [year, month] = monthKey.split('-').map(Number)
  const firstDate = `${monthKey}-01`
  const firstDow = isoWeekday(firstDate) // 1..7 (Mon..Sun)
  const daysInMonth = new Date(Date.UTC(year, month, 0)).getUTCDate()
  const cells = []
  for (let i = 1; i < firstDow; i += 1) {
    cells.push(null)
  }
  for (let day = 1; day <= daysInMonth; day += 1) {
    cells.push(`${monthKey}-${String(day).padStart(2, '0')}`)
  }
  return cells
}

/**
 * Selects only explicit calendar dates within `[minDate, maxDate]` for the given
 * month (or week slice) that match `weekdays` (e.g. [1,2,3,4,5]).
 * Never creates a recurring schedule.
 */
export function selectDatesByWeekdays(datesPool, weekdays, { minDate, maxDate }) {
  const allowed = new Set(weekdays)
  return datesPool.filter(dateStr => (
    dateStr
    && dateStr >= minDate
    && dateStr <= maxDate
    && allowed.has(isoWeekday(dateStr))
  ))
}

export function validateTimeWindows(windows) {
  if (!Array.isArray(windows) || windows.length === 0) {
    return 'Add at least one availability time window.'
  }
  const normalized = []
  for (const win of windows) {
    if (!TIME_PATTERN.test(win.startTime ?? '') || !TIME_PATTERN.test(win.endTime ?? '')) {
      return 'Enter valid 24-hour HH:MM start and end times.'
    }
    const startMin = timeToMinutes(win.startTime)
    const endMin = timeToMinutes(win.endTime)
    if (endMin <= startMin) {
      return 'End time must be later than start time.'
    }
    if (endMin - startMin < 30) {
      return 'Each availability window must be at least 30 minutes.'
    }
    normalized.push({ startMin, endMin, startTime: win.startTime, endTime: win.endTime })
  }
  normalized.sort((a, b) => a.startMin - b.startMin)
  for (let i = 1; i < normalized.length; i += 1) {
    if (normalized[i].startMin < normalized[i - 1].endMin) {
      return 'Availability windows on the same date cannot overlap.'
    }
  }
  return ''
}

export function buildPublishPayload(selectedDates, windows) {
  const sortedDates = Array.from(new Set(selectedDates)).sort()
  const cleanWindows = windows.map(w => ({
    startTime: w.startTime,
    endTime: w.endTime,
  }))
  return sortedDates.map(availableDate => ({
    availableDate,
    windows: cleanWindows,
  }))
}
