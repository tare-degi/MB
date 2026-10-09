// ---------------------------------------------------------------------------
// Carepoint patient appointments — shared data source (DEMO)
// ---------------------------------------------------------------------------
// One shared store for appointments created from EITHER booking entry point:
//  1. the doctor details page ("Continue to appointment")
//  2. the Find Doctor card ("Book Appointment" → opens that flow)
// so a booking saved once appears on the patient dashboard, the patient
// appointments page, and the dashboard of the doctor it was booked with.
//
// The project is frontend-only: there is no backend, database, or API, so
// appointments are held in sessionStorage for the current browser session only.
// Nothing is sent to a server, and a booking here is a UI preview, not a real
// appointment. sessionStorage is per-tab: appointments only share state within
// one browser tab.
//
// A booking is created as PENDING because that is the existing status convention
// for a new patient request: it shows as "Pending" on the patient side and as a
// "Pending appointment request" the doctor can Accept or Reject. Only the
// patient booking flow can create appointments; the admin area has no
// appointment writer, and nothing in the admin code imports this store.
// ---------------------------------------------------------------------------

export const appointmentsStorageKey = 'carepoint-demo-appointments'

// The signed-in demo patient. Authentication is not connected to real accounts,
// so the patient area represents this one sample patient.
export const demoPatient = {
  id: 'patient-alex',
  name: 'Alex Morgan',
  initials: 'AM',
}

function isAppointmentRecord(value) {
  return Boolean(value) && typeof value === 'object' && typeof value.id === 'string' && typeof value.doctorId === 'string' && typeof value.patient === 'string'
}

export function loadAppointments() {
  try {
    const raw = window.sessionStorage.getItem(appointmentsStorageKey)
    if (!raw) return []
    const parsed = JSON.parse(raw)
    if (!Array.isArray(parsed)) return []
    return parsed.filter(isAppointmentRecord)
  } catch {
    return []
  }
}

export function loadAppointmentsForPatient(patientId = demoPatient.id) {
  return loadAppointments().filter(appointment => appointment.patientId === patientId)
}

export function loadAppointmentsForDoctor(doctorId) {
  if (!doctorId) return []
  return loadAppointments().filter(appointment => appointment.doctorId === doctorId)
}

// Local calendar key (YYYY-MM-DD) for a Date, matching the booking form's
// selected-date keys so stored dates line up with the demo dashboards.
export function toDateKey(date) {
  const month = String(date.getMonth() + 1).padStart(2, '0')
  const day = String(date.getDate()).padStart(2, '0')
  return `${date.getFullYear()}-${month}-${day}`
}

// Whole days from today for a stored YYYY-MM-DD date, used to translate stored
// appointments into the dayOffset/date conventions the demo dashboards expect.
export function daysFromToday(dateValue) {
  const match = String(dateValue || '').match(/^(\d{4})-(\d{2})-(\d{2})$/)
  if (!match) return 0
  const date = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]))
  const today = new Date()
  today.setHours(0, 0, 0, 0)
  date.setHours(0, 0, 0, 0)
  return Math.round((date - today) / 86400000)
}

export function formatAppointmentDateKey(dateValue, options = { weekday: 'short', month: 'short', day: 'numeric', year: 'numeric' }) {
  const match = String(dateValue || '').match(/^(\d{4})-(\d{2})-(\d{2})$/)
  if (!match) return ''
  return new Intl.DateTimeFormat('en', options).format(new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]), 12))
}

// Create and persist a booking. Validates the required pieces before writing so
// an incomplete booking can never be stored, and throws if the browser blocks
// or fills sessionStorage so the caller can report that it was not saved. The
// status is always PENDING — a booking is a patient request awaiting the
// doctor's confirmation, matching the existing status conventions.
export function saveAppointment({ doctor, date, time, visitType, reason, patient = demoPatient }) {
  if (!doctor || typeof doctor.id !== 'string' || !doctor.id) throw new Error('A doctor must be selected to book an appointment')
  if (!date) throw new Error('An appointment date is required')
  if (!time) throw new Error('An appointment time is required')
  if (!reason || !String(reason).trim()) throw new Error('A reason for the visit is required')

  const now = new Date()
  const record = {
    id: `APT-${now.getTime()}`,
    doctorId: doctor.id,
    doctorName: doctor.name || '',
    patientId: patient.id ?? demoPatient.id,
    patient: patient.name || demoPatient.name,
    patientInitials: String(patient.name || demoPatient.name).split(/\s+/).map(part => part[0]).slice(0, 2).join('').toUpperCase(),
    date,
    time,
    type: 'In-person visit',
    visitType: visitType || '',
    reason: String(reason).trim(),
    status: 'PENDING',
    reference: `CP-${now.getTime()}`,
    booked: toDateKey(now),
    createdAt: now.toISOString(),
  }

  window.sessionStorage.setItem(appointmentsStorageKey, JSON.stringify([record, ...loadAppointments()]))
  return record
}