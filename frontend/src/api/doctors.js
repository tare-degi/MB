import { apiGet } from './client.js'

// Public doctor directory endpoint.
const DOCTORS_PATH = '/api/doctors'

// A usable record must at least carry an id. Every other field is optional and
// is normalised by the mapping helper (src/data/doctorMapper.js).
function isUsableDoctor(value) {
  return Boolean(value)
    && typeof value === 'object'
    && (typeof value.id === 'string' || typeof value.id === 'number')
    && String(value.id).trim() !== ''
}

export async function fetchDoctors() {
  const payload = await apiGet(DOCTORS_PATH)

  if (!Array.isArray(payload)) {
    throw new Error('The doctors endpoint did not return a list.')
  }

  // An empty directory is a valid successful response. Keep it distinct from
  // request failures so the public directory can show its true empty state.
  return payload.filter(isUsableDoctor)
}

// Module-level cache: the directory is requested at most once per page load,
// even if the provider mounts more than once (React StrictMode) or several
// components ask for it. A failed request clears the cache so a later mount can
// retry instead of replaying the rejection forever.
let doctorsRequest = null

export function loadDoctorsOnce({ refresh = false } = {}) {
  if (refresh || !doctorsRequest) {
    const request = fetchDoctors()
    doctorsRequest = request.catch(error => {
      // Do not let an older failed request clear a newer retry's cache entry.
      if (doctorsRequest === requestWithCatch) doctorsRequest = null
      throw error
    })
    const requestWithCatch = doctorsRequest
  }

  return doctorsRequest
}
