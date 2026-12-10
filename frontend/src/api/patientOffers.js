import { apiGet, apiPost } from './client.js'

const PATIENT_OFFERS_PATH = '/api/patient/offers'
const OFFER_MESSAGES_BASE_PATH = '/api/offers'

export const PATIENT_OFFER_STATUSES = Object.freeze(['published', 'withdrawn', 'expired'])
export const MAX_MESSAGE_BODY_LENGTH = 2000

const POSITIVE_ID_RE = /^\d+$/

export function assertPositiveId(value, label) {
  if (typeof value === 'number' && Number.isSafeInteger(value) && value > 0) {
    return String(value)
  }
  if (typeof value === 'string' && POSITIVE_ID_RE.test(value.trim()) && Number(value.trim()) > 0) {
    return value.trim()
  }
  throw new Error(`${label} is invalid.`)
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

export function isOfferExpired(offer) {
  if (!offer || typeof offer !== 'object') return false
  if (offer.status === 'expired') return true
  if (offer.status === 'withdrawn') return false
  if (typeof offer.expiresAt === 'string' && offer.expiresAt) {
    const ms = Date.parse(offer.expiresAt)
    if (Number.isFinite(ms) && ms <= Date.now()) return true
  }
  return false
}

function assertOfferShape(offer, context) {
  if (!offer || typeof offer !== 'object' || typeof offer.id !== 'string') {
    throw new Error(`The ${context} endpoint did not return a valid offer.`)
  }
  return offer
}

export function fetchPatientOffers() {
  return apiGet(PATIENT_OFFERS_PATH).then(payload => {
    if (!payload || !Array.isArray(payload.offers)) {
      throw new Error('The offers endpoint did not return a list.')
    }
    return payload.offers
  })
}

export function fetchPatientOffer(offerId) {
  let id
  try {
    id = assertPositiveId(offerId, 'Offer ID')
  } catch (err) {
    return Promise.reject(err)
  }
  return apiGet(`${PATIENT_OFFERS_PATH}/${encodeURIComponent(id)}`).then(payload => {
    return assertOfferShape(payload?.offer, 'offer detail')
  })
}

export function bookPatientOfferSlot(offerId, slotId, {
  specialtyId = null,
  visitType = 'first_visit',
  consultationMode = 'in_person',
  reason,
} = {}) {
  let normalizedOfferId
  let normalizedSlotId
  try {
    normalizedOfferId = assertPositiveId(offerId, 'Offer ID')
    normalizedSlotId = assertPositiveId(slotId, 'Slot ID')
  } catch (err) {
    return Promise.reject(err)
  }

  const body = {}
  if (specialtyId !== null && specialtyId !== undefined) {
    body.specialtyId = specialtyId
  }
  if (typeof visitType === 'string' && visitType.trim()) {
    body.visitType = visitType.trim()
  }
  if (typeof consultationMode === 'string' && consultationMode.trim()) {
    body.consultationMode = consultationMode.trim()
  }
  if (typeof reason === 'string' && reason.trim()) {
    body.reason = reason.trim()
  }

  return apiPost(
    `${PATIENT_OFFERS_PATH}/${encodeURIComponent(normalizedOfferId)}/slots/${encodeURIComponent(normalizedSlotId)}/book`,
    body,
  ).then(payload => {
    if (!payload || !payload.appointment) {
      throw new Error('The booking endpoint did not return an appointment.')
    }
    return payload.appointment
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

  return apiGet(
    `${OFFER_MESSAGES_BASE_PATH}/${encodeURIComponent(id)}/messages?${params.join('&')}`,
  ).then(payload => {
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

  return apiPost(
    `${OFFER_MESSAGES_BASE_PATH}/${encodeURIComponent(id)}/messages`,
    { body: trimmedBody },
  ).then(payload => {
    if (!payload || !payload.message || typeof payload.message.id !== 'string') {
      throw new Error('The send message endpoint did not return a valid message.')
    }
    return payload.message
  })
}
