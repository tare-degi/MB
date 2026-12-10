// Client-side presentation metadata for the specialty catalogue.
//
// The backend owns identity (id, name, slug, description). Everything the
// Carepoint design needs beyond that — the short homepage blurb, the icon key,
// the colour token — lives here so the homepage never depends on API prose.

// The six curated cards shown on the homepage. `slug` is the stable link to the
// matching API row; `name` is only used when the catalogue is unavailable.
export const curatedHomepageSpecialties = [
  { slug: 'cardiology', name: 'Cardiology', detail: 'Heart & circulation', color: 'coral', icon: 'heart' },
  { slug: 'dermatology', name: 'Dermatology', detail: 'Skin, hair & nails', color: 'lavender', icon: 'skin' },
  { slug: 'pediatrics', name: 'Pediatrics', detail: 'Care for little ones', color: 'yellow', icon: 'child' },
  { slug: 'neurology', name: 'Neurology', detail: 'Brain & nervous system', color: 'blue', icon: 'brain' },
  { slug: 'dentistry', name: 'Dentistry', detail: 'Oral & dental care', color: 'mint', icon: 'tooth' },
  { slug: 'general-medicine', name: 'General Medicine', detail: 'Everyday health', color: 'peach', icon: 'cross' },
]

// The demo doctor forms predate the API. These eleven names remain the offline
// fallback so both forms keep working when the catalogue cannot be loaded.
export const fallbackSpecialtyNames = [
  'Cardiology',
  'Dermatology',
  'Pediatrics',
  'Neurology',
  'Dentistry',
  'General Medicine',
  'Orthopedics',
  'Psychiatry',
  'Gynecology',
  'Ophthalmology',
  'ENT',
]

function normalizeSlug(value) {
  return typeof value === 'string' ? value.trim().toLowerCase() : ''
}

// Overlay the live catalogue onto the six curated cards. Matching is by slug
// (case-insensitive); the API name wins when a match exists, while the curated
// detail, colour, icon, order, and link target are always preserved. If the
// catalogue is empty or unusable, the original six-card fallback is returned.
export function buildHomepageSpecialties(apiSpecialties = []) {
  if (!Array.isArray(apiSpecialties) || !apiSpecialties.length) {
    return curatedHomepageSpecialties
  }

  const bySlug = new Map()
  apiSpecialties.forEach(specialty => {
    const slug = normalizeSlug(specialty?.slug)
    if (slug && !bySlug.has(slug)) bySlug.set(slug, specialty)
  })

  return curatedHomepageSpecialties.map(card => {
    const match = bySlug.get(card.slug)
    const apiName = typeof match?.name === 'string' ? match.name.trim() : ''
    return apiName ? { ...card, name: apiName } : card
  })
}

// Specialty names for the doctor forms: the live catalogue when available,
// otherwise the bundled eleven-name fallback.
export function specialtyNamesFrom(apiSpecialties = []) {
  if (!Array.isArray(apiSpecialties) || !apiSpecialties.length) {
    return fallbackSpecialtyNames
  }

  const names = apiSpecialties
    .map(specialty => (typeof specialty?.name === 'string' ? specialty.name.trim() : ''))
    .filter(Boolean)

  return names.length ? names : fallbackSpecialtyNames
}
