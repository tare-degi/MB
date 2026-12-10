import { apiGet, apiPatch } from './client.js'

const DOCTORS_PATH = '/api/admin/doctors'
const DOCTOR_PATH = '/api/admin/doctors/:id'
const DOCTOR_STATUS_PATH = '/api/admin/doctors/:id/status'
const DOCTOR_APPROVAL_PATH = '/api/admin/doctors/:id/approval'
const DOCTOR_DIRECTORY_STATUS_PATH = '/api/admin/doctors/:id/directory-status'

function normalizeDoctor(value) {
  if (!value || typeof value !== 'object') return null
  const firstName = typeof value.firstName === 'string' ? value.firstName : undefined
  const lastName = typeof value.lastName === 'string' ? value.lastName : undefined
  const displayName = value.name || [firstName, lastName].filter(Boolean).join(' ') || String(value.email || '')

  return {
    id: String(value.id),
    email: String(value.email),
    firstName,
    lastName,
    name: displayName,
    phone: value.phone ?? null,
    status: String(value.status),
    emailVerified: value.emailVerified === true,
    createdAt: value.createdAt ? String(value.createdAt) : undefined,
    profile: value.profile ? {
      id: String(value.profile.id),
      title: value.profile.title ?? null,
      bio: value.profile.bio ?? null,
      yearsOfExperience: value.profile.yearsOfExperience ?? null,
      consultationFee: value.profile.consultationFee ?? null,
      practiceLocation: value.profile.practiceLocation ?? null,
      clinicName: value.profile.clinicName ?? null,
      photoUrl: value.profile.photoUrl ?? null,
      languages: Array.isArray(value.profile.languages) ? value.profile.languages : [],
      directoryStatus: value.profile.directoryStatus ?? null,
      approvalStatus: value.profile.approvalStatus ?? null,
      approvedAt: value.profile.approvedAt ?? null,
      approvedByUserId: value.profile.approvedByUserId ? String(value.profile.approvedByUserId) : null,
      qualifications: value.profile.qualifications ?? null,
      educationHistory: value.profile.educationHistory ?? null,
      submittedAt: value.profile.submittedAt ?? null,
      approvalNotes: value.profile.approvalNotes ?? null,
    } : null,
    specialties: Array.isArray(value.specialties)
      ? value.specialties.map(s => ({
          id: String(s.id),
          name: String(s.name),
          isPrimary: s.isPrimary === true,
        }))
      : [],
    invitation: value.invitation ? {
      invitedByEmail: value.invitation.invitedByEmail ?? null,
      invitedAt: value.invitation.invitedAt ?? null,
      acceptedAt: value.invitation.acceptedAt ?? null,
    } : null,
  }
}

export async function fetchDoctorAdmin({
  page = 1,
  limit = 20,
  search = undefined,
  specialty = undefined,
  status = undefined,
  approvalStatus = undefined,
  directoryStatus = undefined,
  sortBy = undefined,
  sortOrder = undefined,
} = {}) {
  const params = new URLSearchParams({ page: String(page), limit: String(limit) })
  if (search) params.set('search', search)
  if (specialty) params.set('specialty', specialty)
  if (status && status !== 'all') params.set('status', status)
  if (approvalStatus && approvalStatus !== 'all') params.set('approvalStatus', approvalStatus)
  if (directoryStatus && directoryStatus !== 'all') params.set('directoryStatus', directoryStatus)
  if (sortBy) params.set('sortBy', sortBy)
  if (sortOrder) params.set('sortOrder', sortOrder)

  const payload = await apiGet(`${DOCTORS_PATH}?${params.toString()}`)
  if (!payload || typeof payload !== 'object' || !Array.isArray(payload.doctors)) {
    throw new Error('The doctor list endpoint did not return a list.')
  }
  return {
    doctors: payload.doctors.map(normalizeDoctor),
    pagination: payload.pagination || null,
  }
}

export async function fetchDoctorProfile(doctorId) {
  if (!doctorId || typeof doctorId !== 'string' || !/^\d+$/.test(doctorId)) {
    throw new Error('A valid doctor identifier is required.')
  }
  const payload = await apiGet(DOCTOR_PATH.replace(':id', encodeURIComponent(doctorId)))
  const doctorData = payload?.doctor ?? payload?.profile
  if (!payload || typeof payload !== 'object' || !doctorData) {
    throw new Error('The doctor profile endpoint did not return a profile.')
  }
  return normalizeDoctor(doctorData)
}

export async function updateDoctorStatus(doctorId, status) {
  if (!doctorId || typeof doctorId !== 'string' || !/^\d+$/.test(doctorId)) {
    throw new Error('A valid doctor identifier is required.')
  }
  if (!status || typeof status !== 'string') {
    throw new Error('A valid account status is required.')
  }
  const payload = await apiPatch(
    DOCTOR_STATUS_PATH.replace(':id', encodeURIComponent(doctorId)),
    { status },
  )
  const doctorData = payload?.doctor ?? payload
  if (!doctorData) {
    throw new Error('The doctor status update endpoint did not return the updated doctor.')
  }
  return normalizeDoctor(doctorData)
}

export async function reviewDoctorApproval(doctorId, { approvalStatus, approvalNotes = null } = {}) {
  if (!doctorId || typeof doctorId !== 'string' || !/^\d+$/.test(doctorId)) {
    throw new Error('A valid doctor identifier is required.')
  }
  if (!approvalStatus || (approvalStatus !== 'approved' && approvalStatus !== 'rejected')) {
    throw new Error('Approval decision must be approved or rejected.')
  }
  const payload = await apiPatch(
    DOCTOR_APPROVAL_PATH.replace(':id', encodeURIComponent(doctorId)),
    { approvalStatus, approvalNotes },
  )
  const doctorData = payload?.doctor ?? payload
  if (!doctorData) {
    throw new Error('The doctor approval endpoint did not return the updated doctor.')
  }
  return normalizeDoctor(doctorData)
}

export async function updateDoctorDirectoryStatus(doctorId, directoryStatus) {
  if (!doctorId || typeof doctorId !== 'string' || !/^\d+$/.test(doctorId)) {
    throw new Error('A valid doctor identifier is required.')
  }
  if (!directoryStatus || typeof directoryStatus !== 'string') {
    throw new Error('A valid directory status is required.')
  }
  const payload = await apiPatch(
    DOCTOR_DIRECTORY_STATUS_PATH.replace(':id', encodeURIComponent(doctorId)),
    { directoryStatus },
  )
  const doctorData = payload?.doctor ?? payload
  if (!doctorData) {
    throw new Error('The directory status update endpoint did not return the updated doctor.')
  }
  return normalizeDoctor(doctorData)
}
