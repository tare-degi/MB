import { apiDelete, apiGet, apiPost, apiPut } from './client.js'

const APPROVAL_STATUSES = new Set(['pending', 'approved', 'rejected'])
let profileRequest = null

export function validateDoctorProfileResponse(payload) {
  if (!payload
    || !payload.user
    || typeof payload.user.id !== 'string'
    || typeof payload.user.name !== 'string'
    || typeof payload.user.email !== 'string'
    || payload.user.emailVerified !== true
    || !payload.profile
    || typeof payload.profile.id !== 'string'
    || !APPROVAL_STATUSES.has(payload.profile.approvalStatus)
    || typeof payload.profile.directoryStatus !== 'string'
    || !Array.isArray(payload.specialties)
    || payload.specialties.some(specialty => !specialty
      || typeof specialty.id !== 'string'
      || typeof specialty.name !== 'string'
      || typeof specialty.isPrimary !== 'boolean')) {
    throw new Error('Carepoint returned an invalid Doctor profile. Please try again later.')
  }
  return payload
}

export function getDoctorProfile() {
  if (!profileRequest) {
    const request = apiGet('/api/doctor/me')
      .then(validateDoctorProfileResponse)
      .finally(() => {
        if (profileRequest === request) profileRequest = null
      })
    profileRequest = request
  }
  return profileRequest
}

export async function updateDoctorOrdinaryProfile(profile) {
  return apiPut('/api/doctor/professional-profile', profile)
}

export async function uploadDoctorProfilePhoto(file) {
  if (!(typeof File !== 'undefined' && file instanceof File) && !(file && typeof file === 'object' && typeof file.name === 'string')) {
    throw new Error('Select an image file to upload.')
  }
  const form = new FormData()
  form.append('photo', file)
  return apiPost('/api/doctor/profile-photo', form, { timeoutMs: 60000 })
}

export async function removeDoctorProfilePhoto() {
  return apiDelete('/api/doctor/profile-photo')
}
