import { apiGet, apiPost } from './client.js'

export async function fetchDoctorAvailability(doctorId, { from = null, days = 14 } = {}) {
  const params = new URLSearchParams()
  if (from) params.set('from', from)
  if (days != null) params.set('days', String(days))
  const query = params.toString()
  return apiGet(`/api/doctors/${encodeURIComponent(String(doctorId))}/availability${query ? `?${query}` : ''}`)
}

export async function createPatientAppointment({
  doctorId,
  specialtyId = null,
  scheduledDate,
  scheduledTime,
  visitType = 'first_visit',
  consultationMode = 'in_person',
  reason,
}) {
  const payload = {
    doctorId: String(doctorId),
    scheduledDate,
    scheduledTime,
    visitType,
    consultationMode,
    reason,
  }
  if (specialtyId !== null && specialtyId !== undefined && specialtyId !== '') {
    payload.specialtyId = String(specialtyId)
  }
  const result = await apiPost('/api/patient/appointments', payload)
  return result.appointment
}
