import { apiGet, apiPatch } from './client.js'

const PATIENTS_PATH = '/api/admin/patients'
const PATIENT_PATH = '/api/admin/patients/:id'

function normalizePatient(value) {
  if (!value || typeof value !== 'object') return null
  const firstName = typeof value.firstName === 'string' ? value.firstName : (value.first_name ?? '')
  const lastName = typeof value.lastName === 'string' ? value.lastName : (value.last_name ?? '')
  const name = value.name || `${firstName} ${lastName}`.trim() || value.email || ''
  return {
    id: String(value.id),
    email: String(value.email),
    name,
    firstName: firstName || undefined,
    lastName: lastName || undefined,
    phone: value.phone ?? null,
    status: String(value.status),
    emailVerified: value.emailVerified === true,
    createdAt: value.createdAt ? String(value.createdAt) : undefined,
    dateOfBirth: value.dateOfBirth ?? null,
    gender: value.gender ?? null,
    address: value.address ?? null,
  }
}

export async function getAdminPatientStats() {
  const payload = await apiGet(`${PATIENTS_PATH}/stats`)
  if (!payload || typeof payload !== 'object' || !payload.stats) {
    throw new Error('The patient stats endpoint did not return stats.')
  }
  return {
    total: Number(payload.stats.total || 0),
    active: Number(payload.stats.active || 0),
    inactive: Number(payload.stats.inactive || 0),
    suspended: Number(payload.stats.suspended || 0),
    verified: Number(payload.stats.verified || 0),
    newThisMonth: Number(payload.stats.newThisMonth || 0),
  }
}

export async function getAdminPatients({
  page = 1,
  limit = 20,
  search = undefined,
  status = undefined,
  sortBy = undefined,
  sortOrder = undefined,
} = {}) {
  const params = new URLSearchParams({ page: String(page), limit: String(limit) })
  if (search) params.set('search', search)
  if (status && status !== 'all') params.set('status', status)
  if (sortBy) params.set('sortBy', sortBy)
  if (sortOrder) params.set('sortOrder', sortOrder)

  const payload = await apiGet(`${PATIENTS_PATH}?${params.toString()}`)
  if (!payload || typeof payload !== 'object' || !Array.isArray(payload.patients)) {
    throw new Error('The patient list endpoint did not return a list.')
  }
  return {
    patients: payload.patients.map(normalizePatient),
    pagination: payload.pagination || null,
  }
}

export async function getPatientProfile(patientId) {
  if (!patientId || typeof patientId !== 'string' || !/^\d+$/.test(patientId)) {
    throw new Error('A valid patient identifier is required.')
  }
  const payload = await apiGet(PATIENT_PATH.replace(':id', encodeURIComponent(patientId)))
  if (!payload || typeof payload !== 'object' || !payload.patient) {
    throw new Error('The patient detail endpoint did not return a patient.')
  }
  return normalizePatient(payload.patient)
}

export async function getPatientAppointments(patientId) {
  if (!patientId || typeof patientId !== 'string' || !/^\d+$/.test(patientId)) {
    throw new Error('A valid patient identifier is required.')
  }
  const payload = await apiGet(`${PATIENT_PATH.replace(':id', encodeURIComponent(patientId))}/appointments`)
  if (!payload || typeof payload !== 'object' || !Array.isArray(payload.appointments)) {
    throw new Error('The patient appointments endpoint did not return a list.')
  }
  return payload.appointments.map(appointment => ({
    id: String(appointment.id),
    scheduledDate: appointment.scheduledDate,
    scheduledTime: appointment.scheduledTime,
    durationMinutes: appointment.durationMinutes,
    visitType: appointment.visitType,
    consultationMode: appointment.consultationMode,
    reason: appointment.reason,
    status: appointment.status,
    reference: appointment.reference,
    createdAt: appointment.createdAt,
    reviewed: appointment.reviewed === true,
    doctor: appointment.doctor ? {
      id: String(appointment.doctor.id),
      name: appointment.doctor.name,
      specialty: appointment.doctor.specialty ?? null,
      practiceLocation: appointment.doctor.practiceLocation ?? null,
    } : null,
  }))
}

export async function updatePatientStatus(patientId, { status, reason = null } = {}) {
  if (!patientId || typeof patientId !== 'string' || !/^\d+$/.test(patientId)) {
    throw new Error('A valid patient identifier is required.')
  }
  if (!status || typeof status !== 'string') {
    throw new Error('A valid status is required.')
  }
  const payload = await apiPatch(
    `${PATIENT_PATH.replace(':id', encodeURIComponent(patientId))}/status`,
    { status, reason }
  )
  if (!payload || typeof payload !== 'object' || !payload.patient) {
    throw new Error('The status update endpoint did not return a patient.')
  }
  return normalizePatient(payload.patient)
}

