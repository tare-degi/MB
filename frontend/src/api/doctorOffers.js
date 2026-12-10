import { apiGet, apiPost } from './client.js'

const DOCTOR_PATIENTS_PATH = '/api/doctor/patients'
const DOCTOR_OFFERS_PATH = '/api/doctor/offers'
const OFFER_MESSAGES_BASE_PATH = '/api/offers'

export const OFFER_STATUSES = Object.freeze(['draft', 'published', 'withdrawn', 'expired'])
export const MAX_SLOTS_PER_REQUEST = 50
export const MAX_MESSAGE_BODY_LENGTH = 2000

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/
const TIME_HHMM_RE = /^([01]\d|2[0-3]):[0-5]\d$/
const POSITIVE_ID_RE = /^\d+$/

function assertPositiveId(value, label) {
  if (typeof value === 'number' && Number.isSafeInteger(value) && value > 0) {
    return String(value)
  }
  if (typeof value === 'string' && POSITIVE_ID_RE.test(value.trim()) && Number(value.trim()) > 0) {
    return value.trim()
  }
  throw new Error(`${label} is invalid.`)
}

function isValidIsoCalendarDate(value) {
  if (!ISO_DATE_RE.test(value)) return false
  const [y, m, d] = value.split('-').map(Number)
  const dt = new Date(Date.UTC(y, m - 1, d))
  return dt.getUTCFullYear() === y && dt.getUTCMonth() === m - 1 && dt.getUTCDate() === d
}

export function validateOfferExpiresAt(expiresAt, nowMs = Date.now()) {
  if (expiresAt === undefined || expiresAt === null || expiresAt === '') return null
  if (typeof expiresAt !== 'string') {
    throw new Error('Expiration timestamp must be a valid date/time string.')
  }
  const parsed = Date.parse(expiresAt)
  if (!Number.isFinite(parsed)) {
    throw new Error('Expiration timestamp is invalid.')
  }
  if (parsed <= nowMs) {
    throw new Error('Expiration timestamp must be in the future.')
  }
  return new Date(parsed).toISOString()
}

export function validateOfferSlots(slots, { required = false } = {}) {
  if (slots === undefined || slots === null) {
    if (required) throw new Error('Provide at least one appointment slot.')
    return []
  }
  if (!Array.isArray(slots)) {
    throw new Error('Slots must be an array.')
  }
  if (required && slots.length === 0) {
    throw new Error('Provide at least one appointment slot.')
  }
  if (slots.length > MAX_SLOTS_PER_REQUEST) {
    throw new Error(`At most ${MAX_SLOTS_PER_REQUEST} slots may be added at once.`)
  }

  const seen = new Set()
  const normalized = []
  for (const item of slots) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      throw new Error('Each slot must have a scheduledDate and scheduledTime.')
    }
    const scheduledDate = typeof item.scheduledDate === 'string' ? item.scheduledDate.trim() : ''
    const scheduledTime = typeof item.scheduledTime === 'string' ? item.scheduledTime.trim().slice(0, 5) : ''
    if (!isValidIsoCalendarDate(scheduledDate)) {
      throw new Error('Slot date must be a valid YYYY-MM-DD date.')
    }
    if (!TIME_HHMM_RE.test(scheduledTime)) {
      throw new Error('Slot time must be a valid HH:MM time.')
    }
    const key = `${scheduledDate}T${scheduledTime}`
    if (seen.has(key)) {
      throw new Error(`Duplicate slot in request: ${scheduledDate} ${scheduledTime}.`)
    }
    seen.add(key)
    normalized.push({ scheduledDate, scheduledTime })
  }
  return normalized
}

export function validateOfferMessageBody(body) {
  if (typeof body !== 'string') {
    throw new Error('Message body must be a string.')
  }
  const trimmed = body.trim()
  if (!trimmed) {
    throw new Error('Message body must not be empty.')
  }
  if (trimmed.length > MAX_MESSAGE_BODY_LENGTH) {
    throw new Error(`Message body must not exceed ${MAX_MESSAGE_BODY_LENGTH} characters.`)
  }
  return trimmed
}

export function isOfferExpired(offer, nowMs = Date.now()) {
  if (!offer || typeof offer !== 'object') return false
  if (offer.status === 'expired') return true
  if ((offer.status === 'draft' || offer.status === 'published') && offer.expiresAt) {
    const ms = Date.parse(offer.expiresAt)
    return Number.isFinite(ms) && ms <= nowMs
  }
  return false
}

function assertOfferShape(offer, label = 'offer') {
  if (!offer || typeof offer !== 'object' || Array.isArray(offer) || typeof offer.id !== 'string') {
    throw new Error(`The ${label} endpoint did not return a valid offer.`)
  }
  if (!Array.isArray(offer.slots)) {
    throw new Error(`The ${label} endpoint returned an offer without slots.`)
  }
  return offer
}

export function searchActivePatients({ search, limit = 20 } = {}) {
  if (typeof search !== 'string') {
    return Promise.reject(new Error('Search query must be a string.'))
  }
  const trimmed = search.trim()
  if (trimmed.length < 2) {
    return Promise.reject(new Error('Enter at least 2 characters to search patients.'))
  }
  if (trimmed.length > 100) {
    return Promise.reject(new Error('Search query must not exceed 100 characters.'))
  }
  const parsedLimit = Number(limit)
  if (!Number.isInteger(parsedLimit) || parsedLimit < 1 || parsedLimit > 50) {
    return Promise.reject(new Error('Limit must be an integer between 1 and 50.'))
  }

  const url = `${DOCTOR_PATIENTS_PATH}?search=${encodeURIComponent(trimmed)}&limit=${parsedLimit}`
  return apiGet(url).then(payload => {
    if (!payload || !Array.isArray(payload.patients)) {
      throw new Error('The patient lookup endpoint did not return a list.')
    }
    for (const p of payload.patients) {
      if (!p || typeof p.id !== 'string' || typeof p.firstName !== 'string' || typeof p.lastName !== 'string') {
        throw new Error('The patient lookup endpoint returned an invalid patient entry.')
      }
    }
    return payload.patients
  })
}

export function fetchDoctorOffers({ status = null } = {}) {
  let url = DOCTOR_OFFERS_PATH
  if (status !== null && status !== undefined && status !== '') {
    const normalized = String(status).trim().toLowerCase()
    if (!OFFER_STATUSES.includes(normalized)) {
      return Promise.reject(new Error('Invalid offer status filter.'))
    }
    url += `?status=${encodeURIComponent(normalized)}`
  }
  return apiGet(url).then(payload => {
    if (!payload || !Array.isArray(payload.offers)) {
      throw new Error('The doctor offers endpoint did not return a list.')
    }
    return payload.offers.map(o => assertOfferShape(o, 'doctor offers'))
  })
}

export function fetchDoctorOffer(offerId) {
  let id
  try {
    id = assertPositiveId(offerId, 'Offer ID')
  } catch (err) {
    return Promise.reject(err)
  }
  return apiGet(`${DOCTOR_OFFERS_PATH}/${encodeURIComponent(id)}`).then(payload => {
    return assertOfferShape(payload?.offer, 'doctor offer')
  })
}

export function createDoctorOffer({ patientId, expiresAt = null, slots = [] } = {}) {
  let normalizedPatientId
  let normalizedExpiresAt
  let normalizedSlots
  try {
    normalizedPatientId = assertPositiveId(patientId, 'Patient ID')
    normalizedExpiresAt = validateOfferExpiresAt(expiresAt)
    normalizedSlots = validateOfferSlots(slots, { required: false })
  } catch (err) {
    return Promise.reject(err)
  }

  return apiPost(DOCTOR_OFFERS_PATH, {
    patientId: normalizedPatientId,
    expiresAt: normalizedExpiresAt,
    slots: normalizedSlots,
  }).then(payload => assertOfferShape(payload?.offer, 'create offer'))
}

export function addDoctorOfferSlots(offerId, { slots } = {}) {
  let id
  let normalizedSlots
  try {
    id = assertPositiveId(offerId, 'Offer ID')
    normalizedSlots = validateOfferSlots(slots, { required: true })
  } catch (err) {
    return Promise.reject(err)
  }

  return apiPost(`${DOCTOR_OFFERS_PATH}/${encodeURIComponent(id)}/slots`, {
    slots: normalizedSlots,
  }).then(payload => assertOfferShape(payload?.offer, 'add offer slots'))
}

export function publishDoctorOffer(offerId) {
  let id
  try {
    id = assertPositiveId(offerId, 'Offer ID')
  } catch (err) {
    return Promise.reject(err)
  }
  return apiPost(`${DOCTOR_OFFERS_PATH}/${encodeURIComponent(id)}/publish`, {}).then(payload => {
    return assertOfferShape(payload?.offer, 'publish offer')
  })
}

export function withdrawDoctorOffer(offerId) {
  let id
  try {
    id = assertPositiveId(offerId, 'Offer ID')
  } catch (err) {
    return Promise.reject(err)
  }
  return apiPost(`${DOCTOR_OFFERS_PATH}/${encodeURIComponent(id)}/withdraw`, {}).then(payload => {
    return assertOfferShape(payload?.offer, 'withdraw offer')
  })
}

export function fetchOfferMessages(offerId, { limit = 50, cursor = null } = {}) {
  let id
  try {
    id = assertPositiveId(offerId, 'Offer ID')
  } catch (err) {
    return Promise.reject(err)
  }
  const parsedLimit = Number(limit)
  if (!Number.isInteger(parsedLimit) || parsedLimit < 1 || parsedLimit > 100) {
    return Promise.reject(new Error('Limit must be an integer between 1 and 100.'))
  }

  const params = [`limit=${parsedLimit}`]
  if (typeof cursor === 'string' && cursor.trim()) {
    params.push(`cursor=${encodeURIComponent(cursor.trim())}`)
  }

  return apiGet(`${OFFER_MESSAGES_BASE_PATH}/${encodeURIComponent(id)}/messages?${params.join('&')}`).then(payload => {
    if (!payload
      || typeof payload.offerId !== 'string'
      || !Array.isArray(payload.messages)
      || typeof payload.hasMore !== 'boolean') {
      throw new Error('The offer messages endpoint did not return a valid message page.')
    }
    return payload
  })
}

export function sendOfferMessage(offerId, { body } = {}) {
  let id
  let trimmedBody
  try {
    id = assertPositiveId(offerId, 'Offer ID')
    trimmedBody = validateOfferMessageBody(body)
  } catch (err) {
    return Promise.reject(err)
  }

  return apiPost(`${OFFER_MESSAGES_BASE_PATH}/${encodeURIComponent(id)}/messages`, {
    body: trimmedBody,
  }).then(payload => {
    if (!payload || !payload.message || typeof payload.message.id !== 'string') {
      throw new Error('The send message endpoint did not return a valid message.')
    }
    return payload.message
  })
}
