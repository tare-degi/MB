import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import { ApiRequestError } from '../../api/client.js'
import {
  deleteDoctorDateAvailability,
  getDoctorDateAvailabilities,
  publishDoctorDateAvailabilities,
  updateDoctorDateAvailability,
} from '../../api/doctorDateAvailability.js'
import {
  ADVANCE_HORIZON_DAYS,
  addDays,
  buildPublishPayload,
  getCalendarGridForMonth,
  getClinicTodayDate,
  getMonthsInHorizon,
  selectDatesByWeekdays,
  validateTimeWindows,
} from './doctorDateAvailabilityModel.js'
import './DoctorSchedulePage.css'

const WEEKDAY_HEADERS = [
  { dow: 1, short: 'Mon' },
  { dow: 2, short: 'Tue' },
  { dow: 3, short: 'Wed' },
  { dow: 4, short: 'Thu' },
  { dow: 5, short: 'Fri' },
  { dow: 6, short: 'Sat' },
  { dow: 7, short: 'Sun' },
]

function formatReadableDate(dateStr) {
  const [y, m, d] = dateStr.split('-').map(Number)
  return new Intl.DateTimeFormat('en', {
    weekday: 'short',
    month: 'short',
    day: 'numeric',
    year: 'numeric',
  }).format(new Date(y, m - 1, d, 12))
}

function formatMonthLabel(monthKey) {
  const [y, m] = monthKey.split('-').map(Number)
  return new Intl.DateTimeFormat('en', { month: 'long', year: 'numeric' }).format(new Date(y, m - 1, 1, 12))
}

function requestErrorMessage(error, fallback) {
  if (error instanceof ApiRequestError && error.status === 401) {
    return 'Your sign-in session has expired. Sign in again to manage your availability.'
  }
  if (error instanceof ApiRequestError && error.status === 403) {
    return 'Your account cannot update availability. Refresh your session and try again.'
  }
  if (error instanceof ApiRequestError && error.message) {
    return error.message
  }
  return fallback
}

export default function DoctorSchedulePage() {
  const today = useMemo(() => getClinicTodayDate(), [])
  const defaultMaxDate = useMemo(() => addDays(today, ADVANCE_HORIZON_DAYS), [today])

  const [minDate, setMinDate] = useState(today)
  const [maxDate, setMaxDate] = useState(defaultMaxDate)
  const [availabilities, setAvailabilities] = useState([])
  const [loading, setLoading] = useState(true)
  const [loadError, setLoadError] = useState('')

  const months = useMemo(() => getMonthsInHorizon(minDate, maxDate), [minDate, maxDate])
  const [monthIndex, setMonthIndex] = useState(0)
  const activeMonth = months[monthIndex] ?? months[0]
  const calendarCells = useMemo(
    () => (activeMonth ? getCalendarGridForMonth(activeMonth) : []),
    [activeMonth]
  )

  const [selectedDates, setSelectedDates] = useState([])
  const [windows, setWindows] = useState([{ startTime: '09:00', endTime: '12:00' }])
  const [publishError, setPublishError] = useState('')
  const [publishSuccess, setPublishSuccess] = useState('')
  const [publishing, setPublishing] = useState(false)
  const publishLock = useRef(false)

  const [editingId, setEditingId] = useState(null)
  const [editStart, setEditStart] = useState('')
  const [editEnd, setEditEnd] = useState('')
  const [manageError, setManageError] = useState('')
  const [manageBusyId, setManageBusyId] = useState(null)

  const loadAvailabilities = useCallback(async () => {
    setLoading(true)
    setLoadError('')
    try {
      const data = await getDoctorDateAvailabilities()
      if (data.minDate) setMinDate(data.minDate)
      if (data.maxDate) setMaxDate(data.maxDate)
      setAvailabilities(Array.isArray(data.availabilities) ? data.availabilities : [])
    } catch (error) {
      setLoadError(requestErrorMessage(error, 'Your published availability could not be loaded.'))
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    loadAvailabilities()
  }, [loadAvailabilities])

  const publishedByDate = useMemo(() => {
    const map = new Map()
    for (const item of availabilities) {
      const list = map.get(item.availableDate) ?? []
      list.push(item)
      map.set(item.availableDate, list)
    }
    return map
  }, [availabilities])

  const selectedSet = useMemo(() => new Set(selectedDates), [selectedDates])

  function toggleDate(dateStr) {
    if (!dateStr || dateStr < minDate || dateStr > maxDate) return
    setPublishError('')
    setPublishSuccess('')
    setSelectedDates(current => (
      current.includes(dateStr)
        ? current.filter(d => d !== dateStr)
        : [...current, dateStr].sort()
    ))
  }

  function addDatesFromMonth(weekdays) {
    setPublishError('')
    setPublishSuccess('')
    const matching = selectDatesByWeekdays(calendarCells, weekdays, { minDate, maxDate })
    setSelectedDates(current => Array.from(new Set([...current, ...matching])).sort())
  }

  function addWindow() {
    setPublishError('')
    setWindows(current => [...current, { startTime: '14:00', endTime: '17:00' }])
  }

  function updateWindow(index, field, value) {
    setPublishError('')
    setWindows(current => current.map((w, idx) => (idx === index ? { ...w, [field]: value } : w)))
  }

  function removeWindow(index) {
    setPublishError('')
    setWindows(current => current.filter((_, idx) => idx !== index))
  }

  async function handlePublish(event) {
    event.preventDefault()
    setPublishError('')
    setPublishSuccess('')
    if (selectedDates.length === 0) {
      setPublishError('Select at least one calendar date to publish.')
      return
    }
    const windowErr = validateTimeWindows(windows)
    if (windowErr) {
      setPublishError(windowErr)
      return
    }
    if (publishLock.current) return
    publishLock.current = true
    setPublishing(true)
    try {
      const entries = buildPublishPayload(selectedDates, windows)
      const result = await publishDoctorDateAvailabilities(entries)
      const count = result?.availabilities?.length ?? entries.length
      setPublishSuccess(`Published ${count} availability window${count === 1 ? '' : 's'} for ${selectedDates.length} date${selectedDates.length === 1 ? '' : 's'}.`)
      setSelectedDates([])
      await loadAvailabilities()
    } catch (error) {
      setPublishError(requestErrorMessage(error, 'Availability could not be published. Please try again.'))
    } finally {
      publishLock.current = false
      setPublishing(false)
    }
  }

  function startEdit(item) {
    setManageError('')
    setEditingId(item.id)
    setEditStart(item.startTime)
    setEditEnd(item.endTime)
  }

  async function saveEdit(item) {
    setManageError('')
    const err = validateTimeWindows([{ startTime: editStart, endTime: editEnd }])
    if (err) {
      setManageError(err)
      return
    }
    setManageBusyId(item.id)
    try {
      await updateDoctorDateAvailability(item.id, { startTime: editStart, endTime: editEnd })
      setEditingId(null)
      await loadAvailabilities()
    } catch (error) {
      setManageError(requestErrorMessage(error, 'Could not update availability window.'))
    } finally {
      setManageBusyId(null)
    }
  }

  async function removeAvailability(item) {
    setManageError('')
    setManageBusyId(item.id)
    try {
      await deleteDoctorDateAvailability(item.id)
      await loadAvailabilities()
    } catch (error) {
      setManageError(requestErrorMessage(error, 'Could not remove availability window.'))
    } finally {
      setManageBusyId(null)
    }
  }

  return (
    <section className="doctor-schedule-page" aria-labelledby="doctor-schedule-title">
      <div className="patient-dashboard-heading doctor-workspace-heading">
        <div>
          <span className="patient-overline">DOCTOR WORKSPACE</span>
          <h1 id="doctor-schedule-title">Date-based availability</h1>
          <p>Explicitly select future calendar dates and working windows within the 60-day booking horizon.</p>
        </div>
        <span className="doctor-schedule-dirty saved" role="status">
          {publishedByDate.size} published {publishedByDate.size === 1 ? 'date' : 'dates'}
        </span>
      </div>

      <p className="doctor-schedule-info">
        Availability applies <strong>only</strong> to the exact dates you publish (no automatic weekly repetition). Patients can only request 30-minute slots inside your published windows.
      </p>

      <div className="doctor-date-builder-grid">
        <div className="doctor-date-calendar-card">
          <div className="doctor-date-month-bar">
            <button
              type="button"
              className="doctor-date-nav-btn"
              disabled={monthIndex <= 0}
              onClick={() => setMonthIndex(i => Math.max(0, i - 1))}
            >
              Prev
            </button>
            <strong>{activeMonth ? formatMonthLabel(activeMonth) : ''}</strong>
            <button
              type="button"
              className="doctor-date-nav-btn"
              disabled={monthIndex >= months.length - 1}
              onClick={() => setMonthIndex(i => Math.min(months.length - 1, i + 1))}
            >
              Next
            </button>
          </div>

          <div className="doctor-date-bulk-row">
            <button type="button" className="doctor-date-bulk-btn" onClick={() => addDatesFromMonth([1, 2, 3, 4, 5])}>
              Select Mon–Fri in month
            </button>
            <button type="button" className="doctor-date-bulk-btn" onClick={() => addDatesFromMonth([1, 2, 3, 4, 5, 6, 7])}>
              Select all in month
            </button>
            {WEEKDAY_HEADERS.map(w => (
              <button
                key={w.dow}
                type="button"
                className="doctor-date-bulk-btn"
                onClick={() => addDatesFromMonth([w.dow])}
              >
                +{w.short}
              </button>
            ))}
            {selectedDates.length > 0 && (
              <button type="button" className="doctor-date-bulk-btn clear" onClick={() => setSelectedDates([])}>
                Clear ({selectedDates.length})
              </button>
            )}
          </div>

          <div className="doctor-date-grid" role="grid" aria-label="Availability calendar">
            {WEEKDAY_HEADERS.map(w => (
              <div key={w.dow} className="doctor-date-weekday">{w.short}</div>
            ))}
            {calendarCells.map((dateStr, idx) => {
              if (!dateStr) return <div key={`empty-${idx}`} className="doctor-date-cell empty" />
              const inHorizon = dateStr >= minDate && dateStr <= maxDate
              const isSelected = selectedSet.has(dateStr)
              const hasPublished = publishedByDate.has(dateStr)
              const dayNum = Number(dateStr.slice(8, 10))
              return (
                <button
                  key={dateStr}
                  type="button"
                  disabled={!inHorizon}
                  onClick={() => toggleDate(dateStr)}
                  aria-pressed={isSelected}
                  className={`doctor-date-cell${isSelected ? ' selected' : ''}${hasPublished ? ' published' : ''}`}
                >
                  <span>{dayNum}</span>
                  {hasPublished && <i className="doctor-date-dot" title="Has published availability" />}
                </button>
              )
            })}
          </div>
        </div>

        <form className="doctor-date-windows-card" onSubmit={handlePublish} noValidate>
          <span className="patient-overline">TIME WINDOWS FOR SELECTED DATES</span>
          <p className="doctor-date-subnote">
            Configure one or more non-overlapping time windows (e.g., 09:00–12:00 and 14:00–17:00).
          </p>

          <div className="doctor-date-windows-list">
            {windows.map((win, idx) => (
              <div className="doctor-date-window-row" key={idx}>
                <label>
                  <span>Start</span>
                  <input
                    type="time"
                    value={win.startTime}
                    disabled={publishing}
                    onChange={e => updateWindow(idx, 'startTime', e.target.value)}
                  />
                </label>
                <label>
                  <span>End</span>
                  <input
                    type="time"
                    value={win.endTime}
                    disabled={publishing}
                    onChange={e => updateWindow(idx, 'endTime', e.target.value)}
                  />
                </label>
                {windows.length > 1 && (
                  <button
                    type="button"
                    className="doctor-date-remove-win"
                    disabled={publishing}
                    onClick={() => removeWindow(idx)}
                  >
                    Remove
                  </button>
                )}
              </div>
            ))}
          </div>

          <button type="button" className="doctor-date-add-win" disabled={publishing} onClick={addWindow}>
            + Add another window
          </button>

          <div className="doctor-date-preview">
            <strong>Preview ({selectedDates.length} {selectedDates.length === 1 ? 'date' : 'dates'} selected)</strong>
            {selectedDates.length === 0 ? (
              <p>Select dates on the calendar to preview before publishing.</p>
            ) : (
              <ul>
                {selectedDates.slice(0, 8).map(d => (
                  <li key={d}>
                    <span>{formatReadableDate(d)}</span>
                    <span>{windows.map(w => `${w.startTime}–${w.endTime}`).join(', ')}</span>
                  </li>
                ))}
                {selectedDates.length > 8 && (
                  <li className="more">…and {selectedDates.length - 8} more selected dates</li>
                )}
              </ul>
            )}
          </div>

          {publishError && <p className="doctor-schedule-save-error" role="alert">{publishError}</p>}
          {publishSuccess && <p className="doctor-schedule-save-success" role="status">{publishSuccess}</p>}

          <div className="doctor-schedule-actions">
            <button type="submit" className="patient-primary-action" disabled={publishing || selectedDates.length === 0}>
              {publishing ? 'Publishing…' : 'Publish availability'}
            </button>
          </div>
        </form>
      </div>

      <div className="doctor-published-section">
        <span className="patient-overline">PUBLISHED AVAILABILITY</span>
        {manageError && <p className="doctor-schedule-save-error" role="alert">{manageError}</p>}
        {loading ? (
          <div className="doctor-schedule-state" role="status">Loading published availability…</div>
        ) : loadError ? (
          <div className="doctor-schedule-state error" role="alert">
            <p>{loadError}</p>
            <button type="button" className="doctor-workspace-retry" onClick={loadAvailabilities}>Try again</button>
          </div>
        ) : availabilities.length === 0 ? (
          <div className="doctor-schedule-state">
            No upcoming dates published yet. Select dates above and click <strong>Publish availability</strong> to offer slots to patients.
          </div>
        ) : (
          <div className="doctor-published-list">
            {availabilities.map(item => (
              <div className="doctor-published-row" key={item.id}>
                <div className="doctor-published-date">{formatReadableDate(item.availableDate)}</div>
                {editingId === item.id ? (
                  <div className="doctor-published-edit">
                    <input type="time" value={editStart} onChange={e => setEditStart(e.target.value)} />
                    <span>–</span>
                    <input type="time" value={editEnd} onChange={e => setEditEnd(e.target.value)} />
                    <button
                      type="button"
                      className="doctor-date-nav-btn"
                      disabled={manageBusyId === item.id}
                      onClick={() => saveEdit(item)}
                    >
                      Save
                    </button>
                    <button type="button" className="doctor-date-bulk-btn" onClick={() => setEditingId(null)}>
                      Cancel
                    </button>
                  </div>
                ) : (
                  <>
                    <div className="doctor-published-time">{item.startTime} – {item.endTime}</div>
                    <div className="doctor-published-actions">
                      <button
                        type="button"
                        className="doctor-date-bulk-btn"
                        disabled={manageBusyId === item.id}
                        onClick={() => startEdit(item)}
                      >
                        Edit
                      </button>
                      <button
                        type="button"
                        className="doctor-date-bulk-btn clear"
                        disabled={manageBusyId === item.id}
                        onClick={() => removeAvailability(item)}
                      >
                        Remove
                      </button>
                    </div>
                  </>
                )}
              </div>
            ))}
          </div>
        )}
      </div>
    </section>
  )
}
