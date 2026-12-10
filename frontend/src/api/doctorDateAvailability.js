import { apiDelete, apiGet, apiPost, apiPut } from './client.js'

const BASE_PATH = '/api/doctor/availability-dates'

export async function getDoctorDateAvailabilities({ from = null, to = null } = {}) {
  const params = new URLSearchParams()
  if (from) params.set('from', from)
  if (to) params.set('to', to)
  const query = params.toString()
  return apiGet(`${BASE_PATH}${query ? `?${query}` : ''}`)
}

export async function publishDoctorDateAvailabilities(entries) {
  return apiPost(BASE_PATH, { entries })
}

export async function updateDoctorDateAvailability(availabilityId, { startTime, endTime }) {
  return apiPut(`${BASE_PATH}/${encodeURIComponent(String(availabilityId))}`, {
    startTime,
    endTime,
  })
}

export async function deleteDoctorDateAvailability(availabilityId) {
  return apiDelete(`${BASE_PATH}/${encodeURIComponent(String(availabilityId))}`)
}
