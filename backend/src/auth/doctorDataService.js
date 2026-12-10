const MAX_TEXT_LENGTH = 4000
const MAX_SHORT_TEXT_LENGTH = 200
const MAX_LANGUAGES = 20

// Ordinary Doctor Profile updates are limited to presentation fields that do not
// participate in professional qualification review. Unknown keys (including
// qualifications-owned and privileged fields) are rejected rather than silently
// dropped, so a client cannot smuggle approval, ownership, specialty, or
// qualification data into this write path.
const ORDINARY_PROFILE_FIELDS = new Set([
  'bio',
  'consultationFee',
  'practiceLocation',
  'clinicName',
  'languages',
])

export class DoctorProfessionalProfileInputError extends Error {
  constructor(message = 'Provide a valid professional profile.') {
    super(message)
    this.name = 'DoctorProfessionalProfileInputError'
    this.status = 400
  }
}

export class DoctorProfessionalProfileConflictError extends Error {
  constructor(message = 'An approved professional profile can no longer be changed.') {
    super(message)
    this.name = 'DoctorProfessionalProfileConflictError'
    this.status = 409
  }
}

export class DoctorProfilePhotoError extends Error {
  constructor(message = 'The profile photo could not be processed.', status = 400) {
    super(message)
    this.name = 'DoctorProfilePhotoError'
    this.status = status
  }
}

const MAX_PHOTO_BYTES = 5 * 1024 * 1024

function controlsOnly(value) {
  return /[\0\r\n]/.test(value)
}

function requiredText(value, label, maxLength = MAX_TEXT_LENGTH) {
  if (typeof value !== 'string' || controlsOnly(value) || !value.trim() || value.trim().length > maxLength) {
    throw new DoctorProfessionalProfileInputError(`Enter a valid ${label}.`)
  }
  return value.trim()
}

function optionalText(value, label, maxLength = MAX_TEXT_LENGTH) {
  if (value === undefined || value === null || value === '') return null
  if (typeof value !== 'string' || controlsOnly(value)) {
    throw new DoctorProfessionalProfileInputError(`Enter a valid ${label}.`)
  }
  const trimmed = value.trim()
  if (!trimmed) return null
  if (trimmed.length > maxLength) throw new DoctorProfessionalProfileInputError(`Enter a valid ${label}.`)
  return trimmed
}

function normalizeConsultationFee(value) {
  if (value === undefined || value === null || value === '') return null
  const raw = typeof value === 'number' ? String(value) : value
  if (typeof raw !== 'string' || !/^\d{1,7}(?:\.\d{1,2})?$/.test(raw)) {
    throw new DoctorProfessionalProfileInputError('Enter a valid consultation fee.')
  }
  return raw
}

function normalizeLanguages(value) {
  if (value === undefined || value === null) return []
  if (!Array.isArray(value) || value.length > MAX_LANGUAGES) {
    throw new DoctorProfessionalProfileInputError('Enter a valid list of languages.')
  }
  const seen = new Set()
  const languages = []
  for (const entry of value) {
    const language = requiredText(entry, 'language', 60)
    const key = language.toLowerCase()
    if (seen.has(key)) continue
    seen.add(key)
    languages.push(language)
  }
  return languages
}

function normalizeOrdinaryProfile(payload) {
  if (!payload || typeof payload !== 'object' || Array.isArray(payload)) {
    throw new DoctorProfessionalProfileInputError()
  }
  for (const key of Object.keys(payload)) {
    if (!ORDINARY_PROFILE_FIELDS.has(key)) throw new DoctorProfessionalProfileInputError()
  }

  return Object.freeze({
    bio: requiredText(payload.bio, 'professional bio'),
    consultationFee: normalizeConsultationFee(payload.consultationFee),
    practiceLocation: requiredText(payload.practiceLocation, 'practice location', MAX_SHORT_TEXT_LENGTH),
    clinicName: optionalText(payload.clinicName, 'clinic name', MAX_SHORT_TEXT_LENGTH),
    languages: Object.freeze(normalizeLanguages(payload.languages)),
  })
}
function freezeSpecialties(specialties) {
  return (specialties ?? []).map(specialty => Object.freeze({
    id: String(specialty.id),
    name: specialty.name,
    isPrimary: specialty.isPrimary === true,
  }))
}

/** Exposes only the authenticated Doctor's own safe account and profile fields. */
export function createDoctorDataService({
  repository,
  auditService = null,
  now = () => new Date(),
  photoStorage = null,
} = {}) {
  if (!repository || typeof repository.findDoctorProfile !== 'function') {
    throw new TypeError('A Doctor data repository is required.')
  }
  if (auditService !== null && typeof auditService.record !== 'function') {
    throw new TypeError('A Doctor data audit service must expose record().')
  }
  if (typeof now !== 'function') throw new TypeError('A Doctor data clock must be a function.')

  function profileView(row) {
    return Object.freeze({
      id: String(row.profile_id),
      title: row.title ?? null,
      bio: row.bio ?? null,
      yearsOfExperience: row.years_of_experience ?? null,
      consultationFee: row.consultation_fee ?? null,
      practiceLocation: row.practice_location ?? null,
      clinicName: row.clinic_name ?? null,
      photoUrl: row.photo_url ?? null,
      languages: row.languages ?? [],
      approvalStatus: row.approval_status,
      approvedAt: row.approved_at ?? null,
      directoryStatus: row.directory_status,
      qualifications: row.qualifications ?? null,
      educationHistory: row.education_history ?? null,
      submittedAt: row.submitted_at ?? null,
      // The Doctor owns this field, so unlike the public projection there is
      // nothing secret to hide: it is the review feedback they need to act on.
      approvalNotes: row.approval_notes ?? null,
    })
  }

  return Object.freeze({
    async getOwnProfile(userId) {
      const row = await repository.findDoctorProfile(userId)
      if (!row) return null

      return Object.freeze({
        user: Object.freeze({
          id: String(row.user_id),
          name: `${row.first_name} ${row.last_name}`.trim(),
          email: row.email,
          emailVerified: row.email_verified === true,
        }),
        profile: profileView(row),
        specialties: Object.freeze(freezeSpecialties(row.specialties)),
      })
    },

    async updateOrdinaryProfile(userId, payload) {
      if (typeof repository.updateOrdinaryProfile !== 'function') {
        throw new TypeError('A Doctor data repository with updateOrdinaryProfile() is required.')
      }
      const update = normalizeOrdinaryProfile(payload)
      const result = await repository.updateOrdinaryProfile(userId, update)
      if (result === null) return null
      return Object.freeze({
        status: 'saved',
        profile: Object.freeze({
          bio: result.bio ?? null,
          consultationFee: result.consultation_fee ?? null,
          practiceLocation: result.practice_location ?? null,
          clinicName: result.clinic_name ?? null,
          languages: result.languages ?? [],
        }),
      })
    },

    async uploadProfilePhoto(userId, file) {
      if (!photoStorage || typeof photoStorage.createUploadTarget !== 'function'
        || typeof photoStorage.readHead !== 'function' || typeof photoStorage.removeFile !== 'function'
        || typeof photoStorage.removeByPhotoUrl !== 'function') {
        throw new TypeError('A doctor photo storage service is required.')
      }
      if (typeof repository.findDoctorPhotoState !== 'function' || typeof repository.updateDoctorPhotoUrl !== 'function') {
        throw new TypeError('A Doctor data repository with photo methods is required.')
      }
      if (!file || typeof file.path !== 'string' || !file.path) {
        throw new DoctorProfilePhotoError('Select a JPG, JPEG, PNG, or WebP image to upload.')
      }

      const tempPath = file.path
      let targetPath = null
      const maxBytes = Number.isSafeInteger(photoStorage.maxBytes) ? photoStorage.maxBytes : MAX_PHOTO_BYTES
      if (Number.isSafeInteger(file.size) && file.size > maxBytes) {
        throw new DoctorProfilePhotoError(`The selected image is too large. The maximum upload size is ${Math.floor(maxBytes / (1024 * 1024))} MB.`)
      }

      try {
        const inspection = photoStorage.inspectImage
          ? photoStorage.inspectImage(await photoStorage.readHead(tempPath))
          : (await import('../storage/doctorPhotoStorage.js')).inspectImageBuffer(await photoStorage.readHead(tempPath))
        if (!inspection) {
          throw new DoctorProfilePhotoError('Upload a valid JPG, JPEG, PNG, or WebP image.')
        }

        const current = await repository.findDoctorPhotoState(userId)
        if (!current) throw new DoctorProfilePhotoError('Doctor profile not found.', 404)

        const target = await photoStorage.createUploadTarget(inspection.extension)
        await (photoStorage.moveFile ? photoStorage.moveFile(tempPath, target.path) : (await import('node:fs/promises')).rename(tempPath, target.path))
        targetPath = target.path
        file.path = target.path

        try {
          const updated = await repository.updateDoctorPhotoUrl(userId, target.photoUrl)
          if (!updated) throw new DoctorProfilePhotoError('Doctor profile not found.', 404)
        } catch (error) {
          // Database update failed after the new file was moved into permanent
          // storage, so remove only that new permanent file and preserve the
          // previous database reference/photo state.
          await photoStorage.removeFile(targetPath).catch(() => {})
          targetPath = null
          file.path = tempPath
          throw error
        }

        // Only after the new reference is saved do we remove the previous photo.
        await photoStorage.removeByPhotoUrl(current.photo_url).catch(() => {})
        return Object.freeze({ photoUrl: target.photoUrl })
      } finally {
        // Always clean up the original temporary upload. The permanent file must
        // remain on successful uploads and is only removed on DB-update failure.
        await photoStorage.removeFile(tempPath).catch(() => {})
      }
    },

    async removeProfilePhoto(userId) {
      if (!photoStorage || typeof photoStorage.removeByPhotoUrl !== 'function') {
        throw new TypeError('A doctor photo storage service is required.')
      }
      if (typeof repository.findDoctorPhotoState !== 'function' || typeof repository.updateDoctorPhotoUrl !== 'function') {
        throw new TypeError('A Doctor data repository with photo methods is required.')
      }
      const current = await repository.findDoctorPhotoState(userId)
      if (!current) return null
      const updated = await repository.updateDoctorPhotoUrl(userId, null)
      if (!updated) return null
      await photoStorage.removeByPhotoUrl(current.photo_url).catch(() => {})
      return Object.freeze({ photoUrl: null })
    },
  })
}

export default createDoctorDataService
