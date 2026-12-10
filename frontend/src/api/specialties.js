import { apiGet } from './client.js'

// Public specialty catalogue endpoint.
const SPECIALTIES_PATH = '/api/specialties'

// A record is usable when it carries the identity fields the interface relies
// on. `description` is optional because no current screen requires it.
function isUsableSpecialty(value) {
  return Boolean(value)
    && typeof value === 'object'
    && typeof value.name === 'string'
    && value.name.trim() !== ''
    && typeof value.slug === 'string'
    && value.slug.trim() !== ''
}

export async function fetchSpecialties() {
  const payload = await apiGet(SPECIALTIES_PATH)

  if (!Array.isArray(payload)) {
    throw new Error('The specialties endpoint did not return a list.')
  }

  const usable = payload.filter(isUsableSpecialty)

  // An empty or malformed payload counts as unusable so every consumer can fall
  // back to its bundled demo data instead of rendering an empty interface.
  if (!usable.length) {
    throw new Error('The specialties endpoint returned no usable records.')
  }

  return usable
}

// Module-level cache: the catalogue is requested at most once per page load,
// even if the provider mounts more than once (React StrictMode) or several
// components ask for it. A failed request clears the cache so a later mount can
// retry instead of replaying the rejection forever.
let specialtiesRequest = null

export function loadSpecialtiesOnce() {
  if (!specialtiesRequest) {
    specialtiesRequest = fetchSpecialties().catch(error => {
      specialtiesRequest = null
      throw error
    })
  }

  return specialtiesRequest
}
