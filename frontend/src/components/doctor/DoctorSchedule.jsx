import { useEffect, useMemo, useState } from 'react'
import SelectDropdown from '../common/SelectDropdown.jsx'
import { Icon } from '../patient/PatientDashboard.jsx'
import { loadDoctorAvailability, saveDoctorAvailability } from './doctorDemoState.js'
import './DoctorSchedule.css'

const days = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday']
const availabilityOptions = ['Available', 'Unavailable', 'On Leave']
const durationOptions = [{ value: '15', label: '15 minutes' }, { value: '30', label: '30 minutes' }, { value: '45', label: '45 minutes' }, { value: '60', label: '60 minutes' }]
const initialWeek = days.map((day, index) => ({ day, working: index < 5, start: index < 5 ? '08:00' : '', end: index < 5 ? '17:00' : '' }))
const initialBreaks = [{ id: 'lunch', name: 'Lunch break', start: '12:00', end: '13:00' }]

function isValidDate(value) {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return false
  const [year, month, day] = value.split('-').map(Number)
  const date = new Date(year, month - 1, day)
  return date.getFullYear() === year && date.getMonth() === month - 1 && date.getDate() === day
}

function getTodayDateValue() {
  const today = new Date()
  return `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}-${String(today.getDate()).padStart(2, '0')}`
}

function formatDate(value) {
  if (!isValidDate(value)) return value
  const [year, month, day] = value.split('-').map(Number)
  return new Intl.DateTimeFormat('en', { weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' }).format(new Date(year, month - 1, day, 12))
}

function DoctorSidebar() {
  return <aside className="patient-sidebar doctor-sidebar" aria-label="Doctor navigation">
    <span className="patient-sidebar-label">DOCTOR MENU</span>
    <nav>
      <a href="/doctor/dashboard"><Icon name="dashboard" />Dashboard</a>
      <a href="/doctor/appointments"><Icon name="calendar" />Appointments</a>
      <a className="active" href="/doctor/schedule" aria-current="page"><Icon name="clock" />Schedule</a>
      <a href="/doctor/profile"><Icon name="person" />Profile</a>
      <a href="/doctor/qualifications"><Icon name="check" />Qualifications</a>
      <a href="/doctor/dashboard#doctor-notifications"><Icon name="bell" />Notifications</a>
    </nav>
    <div className="patient-sidebar-help"><span className="patient-help-icon"><Icon name="plus" size={17} /></span><b>Care for your community</b><p>Your expertise makes a difference every day.</p></div>
  </aside>
}

function DoctorTopbar() {
  return <header className="patient-dashboard-topbar doctor-dashboard-topbar">
    <a href="/" className="patient-brand" aria-label="Carepoint home"><span>+</span>Carepoint</a>
    <div className="patient-topbar-actions"><a href="/doctor/dashboard#doctor-notifications" className="patient-notification-button" aria-label="Doctor notifications"><Icon name="bell" /></a><a href="/doctor/profile" className="patient-avatar-link" aria-label="Dr. Sarah Ahmed profile"><span className="patient-avatar doctor-avatar">SA</span><span className="patient-avatar-name"><b>Dr. Sarah Ahmed</b><small>Cardiologist</small></span></a></div>
  </header>
}

function DayScheduleRow({ item, index, errors, onChange, onToggle }) {
  return <article className={`doctor-schedule-day${item.working ? '' : ' is-off'}`}>
    <div className="doctor-schedule-day-heading"><h3>{item.day}</h3><label className="doctor-working-toggle"><input type="checkbox" checked={item.working} onChange={() => onToggle(index)} /><span className="doctor-toggle-track" aria-hidden="true" /><span>{item.working ? 'Working' : 'Not Working'}</span></label></div>
    {item.working ? <div className="doctor-schedule-time-fields"><label>Start time<input type="time" value={item.start} onChange={event => onChange(index, 'start', event.target.value)} aria-invalid={Boolean(errors[`day-${index}`])} /></label><span className="doctor-time-separator" aria-hidden="true">to</span><label>End time<input type="time" value={item.end} onChange={event => onChange(index, 'end', event.target.value)} aria-invalid={Boolean(errors[`day-${index}`])} /></label></div> : <p className="doctor-schedule-day-off">No appointments available</p>}
    {errors[`day-${index}`] && <span className="doctor-schedule-error" role="alert">{errors[`day-${index}`]}</span>}
  </article>
}

export default function DoctorSchedule() {
  const [week, setWeek] = useState(initialWeek)
  const [breaks, setBreaks] = useState(initialBreaks)
  const [duration, setDuration] = useState('30')
  const [availability, setAvailability] = useState(loadDoctorAvailability)
  const [unavailableDates, setUnavailableDates] = useState([{ id: 'off-1', date: '2026-12-25', reason: 'Holiday' }])
  const [newOffDate, setNewOffDate] = useState('')
  const [newOffReason, setNewOffReason] = useState('')
  const [errors, setErrors] = useState({})
  const [message, setMessage] = useState('')
  const [minimumUnavailableDate, setMinimumUnavailableDate] = useState(getTodayDateValue)

  useEffect(() => {
    let midnightTimer
    const scheduleMidnightRefresh = () => {
      const now = new Date()
      const nextMidnight = new Date(now)
      nextMidnight.setHours(24, 0, 0, 25)
      midnightTimer = window.setTimeout(() => {
        setMinimumUnavailableDate(getTodayDateValue())
        scheduleMidnightRefresh()
      }, nextMidnight.getTime() - now.getTime())
    }
    scheduleMidnightRefresh()
    return () => window.clearTimeout(midnightTimer)
  }, [])

  const workingDays = useMemo(() => week.filter(item => item.working), [week])

  const updateDay = (index, field, value) => {
    setWeek(current => current.map((item, itemIndex) => itemIndex === index ? { ...item, [field]: value } : item))
    setErrors(current => ({ ...current, [`day-${index}`]: '' }))
    setMessage('')
  }

  const toggleDay = index => {
    setWeek(current => current.map((item, itemIndex) => itemIndex === index ? (item.working ? { ...item, working: false, start: '', end: '' } : { ...item, working: true, start: '08:00', end: '17:00' }) : item))
    setErrors(current => ({ ...current, [`day-${index}`]: '' }))
    setMessage('')
  }

  const updateBreak = (id, field, value) => {
    setBreaks(current => current.map(item => item.id === id ? { ...item, [field]: value } : item))
    setErrors(current => ({ ...current, [`break-${id}`]: '' }))
    setMessage('')
  }

  const addBreak = () => setBreaks(current => [...current, { id: `break-${Date.now()}`, name: `Break ${current.length + 1}`, start: '', end: '' }])
  const removeBreak = id => setBreaks(current => current.filter(item => item.id !== id))

  const addUnavailableDate = () => {
    const today = new Date()
    today.setHours(0, 0, 0, 0)
    const selectedDate = isValidDate(newOffDate) ? new Date(`${newOffDate}T12:00:00`) : null
    const nextErrors = { ...errors, date: '' }
    if (!isValidDate(newOffDate)) nextErrors.date = 'Choose a valid date.'
    else if (selectedDate < today) nextErrors.date = 'Choose today or a future date.'
    else if (unavailableDates.some(item => item.date === newOffDate)) nextErrors.date = 'This date is already marked unavailable.'
    if (!newOffReason.trim()) nextErrors.reason = 'Enter a reason for this unavailable date.'
    else nextErrors.reason = ''
    setErrors(nextErrors)
    if (nextErrors.date || nextErrors.reason) return
    setUnavailableDates(current => [...current, { id: `off-${Date.now()}`, date: newOffDate, reason: newOffReason.trim() }].sort((a, b) => a.date.localeCompare(b.date)))
    setNewOffDate('')
    setNewOffReason('')
    setMessage('')
  }

  const saveSchedule = event => {
    event.preventDefault()
    const nextErrors = {}
    week.forEach((item, index) => {
      if (!item.working) {
        if (item.start || item.end) nextErrors[`day-${index}`] = 'A non-working day cannot have active hours.'
      } else if (!item.start || !item.end || item.start >= item.end) {
        nextErrors[`day-${index}`] = 'Start time must be before end time.'
      }
    })
    breaks.forEach(item => {
      if (!item.start || !item.end || item.start >= item.end) nextErrors[`break-${item.id}`] = 'Break start must be before break end.'
      else if (!workingDays.length || workingDays.some(day => item.start < day.start || item.end > day.end)) nextErrors[`break-${item.id}`] = 'Break must fit inside working hours on every working day.'
    })
    if (!durationOptions.some(option => option.value === duration)) nextErrors.duration = 'Choose a valid appointment duration.'
    unavailableDates.forEach(item => { if (!isValidDate(item.date)) nextErrors[`off-${item.id}`] = 'This unavailable date is invalid.' })
    setErrors(nextErrors)
    if (Object.keys(nextErrors).length) {
      setMessage('Please correct the highlighted schedule details before saving.')
      return
    }
    setMessage('Schedule saved for this demo session. Changes are not stored permanently.')
  }

  return <div className="patient-dashboard doctor-dashboard doctor-schedule-page">
    <DoctorTopbar />
    <div className="patient-dashboard-shell"><DoctorSidebar />
      <main className="patient-dashboard-main doctor-dashboard-main doctor-schedule-main">
        <header className="doctor-schedule-heading"><div><span className="patient-overline">PRACTICE SETTINGS</span><h1>Schedule</h1><p>Set your availability and the times patients can request an appointment.</p></div><div className={`doctor-schedule-profile ${availability.toLowerCase().replace(' ', '-')}`}><span className="doctor-schedule-profile-avatar">SA</span><span><b>Dr. Sarah Ahmed</b><small>Cardiologist</small></span></div></header>
        <div className="doctor-schedule-demo-note"><b>DEMO</b> Your schedule changes are held in frontend state for this session. Backend saving is not connected.</div>
        {message && <div className={`doctor-schedule-message${Object.keys(errors).length ? ' has-errors' : ''}`} role="status">{message}</div>}

        <form onSubmit={saveSchedule} noValidate>
          <section className="doctor-schedule-settings-card" aria-labelledby="availability-heading">
            <div className="doctor-schedule-section-heading"><div><span className="patient-overline">STATUS & VISIT LENGTH</span><h2 id="availability-heading">Availability settings</h2></div><span className={`doctor-availability-indicator ${availability.toLowerCase().replace(' ', '-')}`}><i />{availability}</span></div>
            <div className="doctor-schedule-setting-grid">
              <SelectDropdown label="Overall availability" value={availability} options={availabilityOptions} onChange={value => { setAvailability(value); saveDoctorAvailability(value); setMessage('') }} />
              <SelectDropdown label="Appointment duration" value={duration} options={durationOptions} onChange={value => { setDuration(value); setErrors(current => ({ ...current, duration: '' })); setMessage('') }} error={errors.duration} />
            </div>
            {availability !== 'Available' && <p className="doctor-schedule-status-note">Patients will eventually see your status as {availability.toLowerCase()}. This demo setting is not yet connected to patient booking.</p>}
          </section>

          <section className="doctor-schedule-settings-card" aria-labelledby="weekly-heading">
            <div className="doctor-schedule-section-heading"><div><span className="patient-overline">RECURRING AVAILABILITY</span><h2 id="weekly-heading">Weekly working hours</h2><p>Choose the days and hours when patients can request a visit.</p></div></div>
            <div className="doctor-schedule-week-grid">{week.map((item, index) => <DayScheduleRow key={item.day} item={item} index={index} errors={errors} onChange={updateDay} onToggle={toggleDay} />)}</div>
          </section>

          <section className="doctor-schedule-settings-card" aria-labelledby="breaks-heading">
            <div className="doctor-schedule-section-heading doctor-schedule-section-actions"><div><span className="patient-overline">TIME RESERVED</span><h2 id="breaks-heading">Break times</h2><p>Breaks apply to each working day and must fit within that day’s hours.</p></div><button className="doctor-schedule-secondary-button" type="button" onClick={addBreak}><Icon name="plus" size={15} />Add break</button></div>
            {breaks.length ? <div className="doctor-break-list">{breaks.map(item => <article className="doctor-break-row" key={item.id}><div className="doctor-break-name"><Icon name="clock" size={17} /><b>{item.name}</b></div><label>Start<input aria-label={`${item.name} start time`} type="time" value={item.start} onChange={event => updateBreak(item.id, 'start', event.target.value)} aria-invalid={Boolean(errors[`break-${item.id}`])} /></label><span className="doctor-time-separator">to</span><label>End<input aria-label={`${item.name} end time`} type="time" value={item.end} onChange={event => updateBreak(item.id, 'end', event.target.value)} aria-invalid={Boolean(errors[`break-${item.id}`])} /></label><button className="doctor-schedule-remove-button" type="button" onClick={() => removeBreak(item.id)} aria-label={`Remove ${item.name}`}>Remove</button>{errors[`break-${item.id}`] && <span className="doctor-schedule-error doctor-break-error" role="alert">{errors[`break-${item.id}`]}</span>}</article>)}</div> : <div className="doctor-schedule-inline-empty">No breaks added to your schedule.</div>}
          </section>

          <section className="doctor-schedule-settings-card" aria-labelledby="days-off-heading">
            <div className="doctor-schedule-section-heading"><div><span className="patient-overline">ONE-TIME CLOSURES</span><h2 id="days-off-heading">Unavailable dates</h2><p>Add holidays, personal leave, conferences, or vacation days.</p></div></div>
            <div className="doctor-off-date-form"><label>Date<input type="date" min={minimumUnavailableDate} value={newOffDate} onChange={event => { setNewOffDate(event.target.value); setErrors(current => ({ ...current, date: '' })) }} aria-invalid={Boolean(errors.date)} />{errors.date && <span className="doctor-schedule-error" role="alert">{errors.date}</span>}</label><label>Reason<input type="text" value={newOffReason} onChange={event => { setNewOffReason(event.target.value); setErrors(current => ({ ...current, reason: '' })) }} placeholder="e.g. Personal leave" aria-invalid={Boolean(errors.reason)} />{errors.reason && <span className="doctor-schedule-error" role="alert">{errors.reason}</span>}</label><button className="doctor-schedule-secondary-button" type="button" onClick={addUnavailableDate}><Icon name="plus" size={15} />Add date</button></div>
            {unavailableDates.length ? <ul className="doctor-off-date-list">{unavailableDates.map(item => <li key={item.id}><span className="doctor-off-date-icon"><Icon name="calendar" size={17} /></span><span className="doctor-off-date-copy"><b>{formatDate(item.date)}</b><small>{item.reason}</small></span><button className="doctor-schedule-remove-button" type="button" onClick={() => setUnavailableDates(current => current.filter(date => date.id !== item.id))}>Remove</button></li>)}</ul> : <div className="doctor-schedule-inline-empty">No unavailable dates added.</div>}
          </section>

          <section className="doctor-schedule-preview" aria-labelledby="schedule-preview-heading"><div className="doctor-schedule-section-heading"><div><span className="patient-overline">LIVE SUMMARY</span><h2 id="schedule-preview-heading">Schedule preview</h2><p>This summary updates as you edit the weekly schedule.</p></div></div><div className="doctor-schedule-preview-list">{week.map(item => <article key={item.day}><b>{item.day}</b><span>{item.working ? `${item.start || 'Set start'} – ${item.end || 'Set end'}` : 'Not Available'}</span>{item.working && breaks.filter(breakItem => breakItem.start && breakItem.end).map(breakItem => <small key={breakItem.id}>{breakItem.name}: {breakItem.start} – {breakItem.end}</small>)}</article>)}</div><p className="doctor-schedule-duration-summary">Appointment duration <b>{duration} minutes</b></p></section>

          <div className="doctor-schedule-save-row"><p>Changes apply to this demo session only.</p><button className="doctor-schedule-save-button" type="submit"><Icon name="check" size={17} />Save Schedule</button></div>
        </form>
      </main>
    </div>
  </div>
}
