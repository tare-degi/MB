import { isValidIsoDate, isValidTimeHHMM } from './appointmentTime.js'

const MAX_SLOTS_PER_REQUEST = 50
const ALLOWED_OFFER_STATUSES = new Set(['draft', 'published', 'withdrawn', 'expired'])

export class OfferError extends Error {
  constructor(message, status, code = 'offer_error') {
    super(message)
    this.name = 'OfferError'
    this.status = status
    this.code = code
  }
}

function normalizePositiveId(value, label) {
  if (typeof value === 'number' && Number.isSafeInteger(value) && value > 0) {
    return String(value)
  }
  if (typeof value === 'string' && /^\d+$/.test(value.trim()) && BigInt(value.trim()) > 0n) {
    return value.trim()
  }
  throw new OfferError(`${label} is invalid.`, 400, 'invalid_id')
}

function normalizeExpiresAt(value, nowMs) {
  if (value === undefined || value === null || value === '') return null
  if (typeof value !== 'string') {
    throw new OfferError('Expiration timestamp must be an ISO-8601 string.', 400, 'invalid_expires_at')
  }
  const parsed = Date.parse(value)
  if (!Number.isFinite(parsed)) {
    throw new OfferError('Expiration timestamp is invalid.', 400, 'invalid_expires_at')
  }
  if (parsed <= nowMs) {
    throw new OfferError('Expiration timestamp must be in the future.', 400, 'expires_at_in_past')
  }
  return new Date(parsed).toISOString()
}

function normalizeSlots(slots, { required = false } = {}) {
  if (slots === undefined || slots === null) {
    if (required) throw new OfferError('Provide at least one appointment slot.', 400, 'slots_required')
    return []
  }
  if (!Array.isArray(slots)) {
    throw new OfferError('Slots must be an array.', 400, 'invalid_slots')
  }
  if (required && slots.length === 0) {
    throw new OfferError('Provide at least one appointment slot.', 400, 'slots_required')
  }
  if (slots.length > MAX_SLOTS_PER_REQUEST) {
    throw new OfferError(`At most ${MAX_SLOTS_PER_REQUEST} slots may be added at once.`, 400, 'too_many_slots')
  }

  const seen = new Set()
  const normalized = []
  for (const item of slots) {
    if (!item || typeof item !== 'object' || Array.isArray(item)) {
      throw new OfferError('Each slot must be an object with scheduledDate and scheduledTime.', 400, 'invalid_slot')
    }
    const scheduledDate = typeof item.scheduledDate === 'string' ? item.scheduledDate.trim() : ''
    const scheduledTime = typeof item.scheduledTime === 'string' ? item.scheduledTime.trim() : ''
    if (!isValidIsoDate(scheduledDate)) {
      throw new OfferError('Slot scheduledDate must be a valid YYYY-MM-DD date.', 400, 'invalid_slot_date')
    }
    if (!isValidTimeHHMM(scheduledTime)) {
      throw new OfferError('Slot scheduledTime must be a valid HH:MM time.', 400, 'invalid_slot_time')
    }
    const key = `${scheduledDate}T${scheduledTime}`
    if (seen.has(key)) {
      throw new OfferError(`Duplicate slot in request: ${scheduledDate} ${scheduledTime}.`, 400, 'duplicate_slot')
    }
    seen.add(key)
    normalized.push({ scheduledDate, scheduledTime })
  }
  return normalized
}

/** Stage 2 Appointment Offers service: create, add slots, publish, withdraw, patient read. */
export function createOfferService({
  repository,
  patientNotificationService,
  auditService = null,
  now = () => Date.now(),
} = {}) {
  if (!repository
    || typeof repository.createOffer !== 'function'
    || typeof repository.addSlotsToDraftOffer !== 'function'
    || typeof repository.publishOffer !== 'function'
    || typeof repository.withdrawOffer !== 'function'
    || typeof repository.listDoctorOffers !== 'function'
    || typeof repository.getDoctorOffer !== 'function'
    || typeof repository.listPatientOffers !== 'function'
    || typeof repository.getPatientOffer !== 'function') {
    throw new TypeError('An offer repository is required.')
  }
  if (!patientNotificationService
    || typeof patientNotificationService.createNotificationOnClient !== 'function') {
    throw new TypeError('A patient notification service with createNotificationOnClient() is required.')
  }
  if (auditService !== null && typeof auditService.record !== 'function') {
    throw new TypeError('An audit service with record() is required.')
  }

  return Object.freeze({
    async createOffer({ doctorId, patientId, expiresAt = null, slots = [], ip = null } = {}) {
      const normalizedDoctorId = normalizePositiveId(doctorId, 'Doctor ID')
      const normalizedPatientId = normalizePositiveId(patientId, 'Patient ID')
      if (normalizedDoctorId === normalizedPatientId) {
        throw new OfferError('Doctor and Patient must be different users.', 400, 'same_participants')
      }

      const normalizedExpiresAt = normalizeExpiresAt(expiresAt, now())
      const normalizedSlots = normalizeSlots(slots, { required: false })

      const outcome = await repository.createOffer({
        doctorId: normalizedDoctorId,
        patientId: normalizedPatientId,
        expiresAt: normalizedExpiresAt,
        slots: normalizedSlots,
        afterCreate: async (offer, client) => {
          if (!auditService) return
          await auditService.record({
            eventType: 'offer_created',
            userId: normalizedDoctorId,
            success: true,
            ip,
            metadata: {
              offerId: offer.id,
              doctorId: offer.doctorId,
              patientId: offer.patientId,
              slotCount: String(offer.slots.length),
              newStatus: 'draft',
            },
          }, { queryable: client })
        },
      })

      if (outcome.status === 'doctor_ineligible') {
        throw new OfferError('Only active, approved doctors can create offers.', 403, 'doctor_ineligible')
      }
      if (outcome.status === 'patient_ineligible') {
        throw new OfferError('Selected patient is not an active registered patient.', 404, 'patient_not_found')
      }
      if (outcome.status === 'active_offer_exists') {
        throw new OfferError(
          'An active offer already exists for this doctor and patient.',
          409,
          'active_offer_exists'
        )
      }
      if (outcome.status === 'duplicate_slot') {
        throw new OfferError('Duplicate slot time in offer.', 409, 'duplicate_slot')
      }
      return outcome.offer
    },

    async addSlotsToDraftOffer({ doctorId, offerId, slots } = {}) {
      const normalizedDoctorId = normalizePositiveId(doctorId, 'Doctor ID')
      const normalizedOfferId = normalizePositiveId(offerId, 'Offer ID')
      const normalizedSlots = normalizeSlots(slots, { required: true })

      const outcome = await repository.addSlotsToDraftOffer({
        doctorId: normalizedDoctorId,
        offerId: normalizedOfferId,
        slots: normalizedSlots,
      })

      if (outcome.status === 'not_found') {
        throw new OfferError('Offer not found.', 404, 'offer_not_found')
      }
      if (outcome.status === 'not_draft') {
        throw new OfferError('Slots can only be added to a draft offer.', 409, 'offer_not_draft')
      }
      if (outcome.status === 'duplicate_slot') {
        throw new OfferError('One or more slot times already exist on this offer.', 409, 'duplicate_slot')
      }
      return outcome.offer
    },

    async publishOffer({ doctorId, offerId, ip = null } = {}) {
      const normalizedDoctorId = normalizePositiveId(doctorId, 'Doctor ID')
      const normalizedOfferId = normalizePositiveId(offerId, 'Offer ID')

      const outcome = await repository.publishOffer({
        doctorId: normalizedDoctorId,
        offerId: normalizedOfferId,
        afterPublish: async (offer, client) => {
          const availableCount = offer.slots.filter(s => s.status === 'available').length
          if (auditService) {
            await auditService.record({
              eventType: 'offer_published',
              userId: normalizedDoctorId,
              success: true,
              ip,
              metadata: {
                offerId: offer.id,
                doctorId: offer.doctorId,
                patientId: offer.patientId,
                slotCount: String(availableCount),
                previousStatus: 'draft',
                newStatus: 'published',
              },
            }, { queryable: client })
          }

          await patientNotificationService.createNotificationOnClient(client, {
            patientId: offer.patientId,
            type: 'offer_published',
            title: 'New appointment offer',
            message: 'Your doctor has published appointment options for you.',
            appointmentId: null,
            idempotencyKey: `offer_published:${offer.id}`,
          })
        },
      })

      if (outcome.status === 'not_found') {
        throw new OfferError('Offer not found.', 404, 'offer_not_found')
      }
      if (outcome.status === 'invalid_status') {
        throw new OfferError('Only draft offers can be published.', 409, 'invalid_offer_status')
      }
      if (outcome.status === 'offer_expired') {
        throw new OfferError('Cannot publish an offer whose expiration time has passed.', 409, 'offer_expired')
      }
      if (outcome.status === 'no_available_slots') {
        throw new OfferError('An offer must have at least one available slot before publishing.', 422, 'no_available_slots')
      }
      return outcome.offer
    },

    async withdrawOffer({ doctorId, offerId, ip = null } = {}) {
      const normalizedDoctorId = normalizePositiveId(doctorId, 'Doctor ID')
      const normalizedOfferId = normalizePositiveId(offerId, 'Offer ID')

      const outcome = await repository.withdrawOffer({
        doctorId: normalizedDoctorId,
        offerId: normalizedOfferId,
        afterWithdraw: async (offer, previousStatus, client) => {
          if (!auditService) return
          await auditService.record({
            eventType: 'offer_withdrawn',
            userId: normalizedDoctorId,
            success: true,
            ip,
            metadata: {
              offerId: offer.id,
              doctorId: offer.doctorId,
              patientId: offer.patientId,
              previousStatus,
              newStatus: 'withdrawn',
            },
          }, { queryable: client })
        },
      })

      if (outcome.status === 'not_found') {
        throw new OfferError('Offer not found.', 404, 'offer_not_found')
      }
      if (outcome.status === 'invalid_status') {
        throw new OfferError('Only draft or published offers can be withdrawn.', 409, 'invalid_offer_status')
      }
      return outcome.offer
    },

    async listDoctorOffers(doctorId, { status = null } = {}) {
      const normalizedDoctorId = normalizePositiveId(doctorId, 'Doctor ID')
      let normalizedStatus = null
      if (status !== null && status !== undefined && status !== '') {
        normalizedStatus = String(status).trim().toLowerCase()
        if (!ALLOWED_OFFER_STATUSES.has(normalizedStatus)) {
          throw new OfferError('Invalid offer status filter.', 400, 'invalid_status')
        }
      }
      return repository.listDoctorOffers(normalizedDoctorId, { status: normalizedStatus })
    },

    async getDoctorOffer(doctorId, offerId) {
      const normalizedDoctorId = normalizePositiveId(doctorId, 'Doctor ID')
      const normalizedOfferId = normalizePositiveId(offerId, 'Offer ID')
      const offer = await repository.getDoctorOffer(normalizedDoctorId, normalizedOfferId)
      if (!offer) throw new OfferError('Offer not found.', 404, 'offer_not_found')
      return offer
    },

    async listPatientOffers(patientId) {
      const normalizedPatientId = normalizePositiveId(patientId, 'Patient ID')
      return repository.listPatientOffers(normalizedPatientId)
    },

    async getPatientOffer(patientId, offerId) {
      const normalizedPatientId = normalizePositiveId(patientId, 'Patient ID')
      const normalizedOfferId = normalizePositiveId(offerId, 'Offer ID')
      const offer = await repository.getPatientOffer(normalizedPatientId, normalizedOfferId)
      if (!offer) throw new OfferError('Offer not found.', 404, 'offer_not_found')
      return offer
    },

    async searchActivePatients(doctorId, { search, limit } = {}) {
      if (typeof repository.searchActivePatients !== 'function') {
        throw new TypeError('Offer repository does not support searchActivePatients().')
      }
      const normalizedDoctorId = normalizePositiveId(doctorId, 'Doctor ID')

      if (search !== undefined && search !== null && typeof search !== 'string') {
        throw new OfferError('Search query must be a string.', 400, 'invalid_search')
      }
      const trimmedSearch = typeof search === 'string' ? search.trim() : ''
      if (trimmedSearch.length < 2) {
        throw new OfferError('Enter at least 2 characters to search patients.', 400, 'search_too_short')
      }
      if (trimmedSearch.length > 100) {
        throw new OfferError('Search query must not exceed 100 characters.', 400, 'invalid_search')
      }

      let parsedLimit = 20
      if (limit !== undefined && limit !== null && limit !== '') {
        if (typeof limit === 'number') {
          if (!Number.isInteger(limit) || limit < 1 || limit > 50) {
            throw new OfferError('Limit must be an integer between 1 and 50.', 400, 'invalid_limit')
          }
          parsedLimit = limit
        } else if (typeof limit === 'string' && /^\d+$/.test(limit.trim())) {
          const n = Number.parseInt(limit.trim(), 10)
          if (!Number.isInteger(n) || n < 1 || n > 50) {
            throw new OfferError('Limit must be an integer between 1 and 50.', 400, 'invalid_limit')
          }
          parsedLimit = n
        } else {
          throw new OfferError('Limit must be an integer between 1 and 50.', 400, 'invalid_limit')
        }
      }

      const escaped = trimmedSearch.replace(/[\\%_]/g, '\\$&')
      const patients = await repository.searchActivePatients(normalizedDoctorId, {
        pattern: `%${escaped}%`,
        limit: parsedLimit,
      })

      if (patients === null) {
        throw new OfferError('Only active, approved doctors can search patients.', 403, 'doctor_ineligible')
      }
      return patients
    },
  })
}

export default createOfferService
