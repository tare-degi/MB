// Maps the public doctor API shape (backend/src/routes/doctors.routes.js) onto
// the structure the Carepoint UI already expects (src/data/doctorDirectory.js).
//
// Nothing is invented here: ratings, reviews, verification and qualifications
// stay empty/unknown because the API does not publish them.

const CARD_COLORS = ['coral', 'lavender', 'yellow', 'blue', 'mint', 'peach']

function hashString(value) {
  let hash = 0
  for (let index = 0; index < value.length; index += 1) {
    hash = (hash * 31 + value.charCodeAt(index)) % 2147483647
  }
  return hash
}

// Deterministic card colour so a doctor keeps the same accent across renders.
function colorFor(specialty, id) {
  const seed = specialty || String(id ?? 'doctor')
  return CARD_COLORS[hashString(seed) % CARD_COLORS.length]
}

// The API exposes lowercase `directory_status`. Map it onto the frontend's
// Title Case availability and UPPER status. Unknown values fail closed.
function statusFromDirectoryStatus(value) {
  const normalized = typeof value === 'string' ? value.trim().toLowerCase() : ''
  if (normalized === 'available') return { status: 'AVAILABLE', availability: 'Available' }
  if (normalized === 'on_leave') return { status: 'ON_LEAVE', availability: 'On Leave' }
  return { status: 'UNAVAILABLE', availability: 'Unavailable' }
}

function buildName(apiDoctor) {
  const displayName = typeof apiDoctor.displayName === 'string' ? apiDoctor.displayName.trim() : ''
  if (displayName) return displayName

  const parts = [apiDoctor.title, apiDoctor.firstName, apiDoctor.lastName]
    .filter(part => typeof part === 'string' && part.trim() !== '')
    .map(part => part.trim())

  return parts.join(' ') || 'Doctor'
}

function specialtyNames(apiDoctor) {
  const names = []
  const seen = new Set()
  const add = value => {
    const name = typeof value === 'string' ? value.trim() : ''
    const key = name.toLocaleLowerCase()
    if (name && !seen.has(key)) {
      seen.add(key)
      names.push(name)
    }
  }

  const primary = apiDoctor.primarySpecialty
  add(primary && typeof primary === 'object' ? primary.name : '')
  const list = Array.isArray(apiDoctor.specialties) ? apiDoctor.specialties : []
  list.forEach(item => add(item && typeof item === 'object' ? item.name : ''))
  return names
}

function textOrEmpty(value) {
  return typeof value === 'string' ? value.trim() : ''
}

export function mapApiDoctor(apiDoctor) {
  if (!apiDoctor || typeof apiDoctor !== 'object') return null

  const id = apiDoctor.id
  if ((typeof id !== 'string' && typeof id !== 'number') || String(id).trim() === '') return null

  const specialties = specialtyNames(apiDoctor)
  const specialty = specialties[0] || ''
  const { status, availability } = statusFromDirectoryStatus(apiDoctor.directoryStatus)

  return {
    id: String(id),
    name: buildName(apiDoctor),
    specialty,
    specialties,
    experience: Number.isFinite(apiDoctor.yearsOfExperience) ? apiDoctor.yearsOfExperience : null,
    rating: null,
    reviewCount: 0,
    location: textOrEmpty(apiDoctor.practiceLocation),
    clinic: textOrEmpty(apiDoctor.clinicName),
    availability,
    status,
    // The API has no verification field, so verification stays unknown. The UI
    // must not render a Verified badge for these records.
    verification: null,
    image: textOrEmpty(apiDoctor.photoUrl),
    color: colorFor(specialty, apiDoctor.id),
    // No qualification data is published, so this stays empty.
    qualifications: '',
    consultationFee: apiDoctor.consultationFee == null ? '' : apiDoctor.consultationFee,
    bio: textOrEmpty(apiDoctor.bio),
    languages: Array.isArray(apiDoctor.languages)
      ? apiDoctor.languages.filter(item => typeof item === 'string' && item.trim() !== '').map(item => item.trim())
      : [],
    // Marks the record as API-backed so booking/credentials guards can treat it
    // differently from the demo directory.
    source: 'api',
  }
}

export function mapApiDoctors(apiDoctors) {
  if (!Array.isArray(apiDoctors)) return []
  return apiDoctors.map(mapApiDoctor).filter(Boolean)
}
