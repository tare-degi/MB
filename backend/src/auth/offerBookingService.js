const ALLOWED_VISIT_TYPES = new Set(['first_visit', 'follow_up', 'ongoing_care'])
const ALLOWED_CONSULTATION_MODES = new Set(['in_person', 'video'])
const MAX_REASON_LENGTH = 1000
const DEFAULT_OFFER_REASON = 'Appointment booked from doctor offer'

export class OfferBookingError extends Error {
  constructor(message, status, code = 'offer_booking_error') {
    super(message)
    this.name = 'OfferBookingError'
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
  throw new OfferBookingError(`${label} is invalid.`, 400, 'invalid_id')
}

/** Stage 3 Patient Offer Booking service. */
export function createOfferBookingService({
  repository,
  patientClinicRegistrationService = null,
  patientNotificationService,
  doctorNotificationService = null,
  auditService = null,
} = {}) {
  if (!repository || typeof repository.bookOfferSlot !== 'function') {
    throw new TypeError('An offer booking repository is required.')
  }
  if (patientClinicRegistrationService !== null
    && typeof patientClinicRegistrationService.checkApproval !== 'function') {
    throw new TypeError('patientClinicRegistrationService must have checkApproval().')
  }
  if (!patientNotificationService
    || typeof patientNotificationService.createNotificationOnClient !== 'function') {
    throw new TypeError('A patient notification service with createNotificationOnClient() is required.')
  }
  if (doctorNotificationService !== null
    && typeof doctorNotificationService.createNotificationOnClient !== 'function') {
    throw new TypeError('A doctor notification service with createNotificationOnClient() is required.')
  }
  if (auditService !== null && typeof auditService.record !== 'function') {
    throw new TypeError('An audit service with record() is required.')
  }

  return Object.freeze({
    async bookOfferSlot({
      patientId,
      offerId,
      slotId,
      specialtyId = null,
      visitType = 'first_visit',
      consultationMode = 'in_person',
      reason = DEFAULT_OFFER_REASON,
      ip = null,
    } = {}) {
      const normalizedPatientId = normalizePositiveId(patientId, 'Patient ID')
      const normalizedOfferId = normalizePositiveId(offerId, 'Offer ID')
      const normalizedSlotId = normalizePositiveId(slotId, 'Slot ID')
      const normalizedSpecialtyId = specialtyId == null || specialtyId === ''
        ? null
        : normalizePositiveId(specialtyId, 'Specialty ID')

      const normalizedVisitType = typeof visitType === 'string' ? visitType.trim() : ''
      if (!ALLOWED_VISIT_TYPES.has(normalizedVisitType)) {
        throw new OfferBookingError('Select a valid visit type.', 400, 'invalid_visit_type')
      }

      const normalizedMode = typeof consultationMode === 'string' ? consultationMode.trim() : ''
      if (!ALLOWED_CONSULTATION_MODES.has(normalizedMode)) {
        throw new OfferBookingError('Select a valid consultation mode.', 400, 'invalid_consultation_mode')
      }

      const normalizedReason = typeof reason === 'string' && reason.trim()
        ? reason.trim()
        : DEFAULT_OFFER_REASON
      if (normalizedReason.length > MAX_REASON_LENGTH) {
        throw new OfferBookingError(
          `Reason must not exceed ${MAX_REASON_LENGTH} characters.`,
          400,
          'reason_too_long'
        )
      }

      // PCRI enforcement: offer bookings require clinic registration approval.
      if (patientClinicRegistrationService) {
        const approved = await patientClinicRegistrationService.checkApproval(normalizedPatientId)
        if (!approved) {
          throw new OfferBookingError(
            'Clinic registration approval is required before booking appointments.',
            403,
            'pcr_approval_required'
          )
        }
      }

      const outcome = await repository.bookOfferSlot({
        patientId: normalizedPatientId,
        offerId: normalizedOfferId,
        slotId: normalizedSlotId,
        specialtyId: normalizedSpecialtyId,
        visitType: normalizedVisitType,
        consultationMode: normalizedMode,
        reason: normalizedReason,
        afterCreate: async (appointment, offer, slot, client) => {
          if (auditService) {
            await auditService.record({
              eventType: 'offer_booked',
              userId: normalizedPatientId,
              success: true,
              ip,
              metadata: {
                offerId: offer.id,
                slotId: slot.id,
                appointmentId: appointment.id,
                doctorId: offer.doctor_id,
                patientId: normalizedPatientId,
              },
            }, { queryable: client })
          }

          await patientNotificationService.createNotificationOnClient(client, {
            patientId: normalizedPatientId,
            type: 'offer_booked',
            title: 'Appointment booked',
            message: 'Your appointment from the doctor\'s offer has been booked.',
            appointmentId: appointment.id,
            idempotencyKey: `offer_booked:${offer.id}:${slot.id}`,
          })

          if (doctorNotificationService) {
            await doctorNotificationService.createNotificationOnClient({
              client,
              doctorId: offer.doctor_id,
              type: 'offer_booked',
              title: 'New appointment booked',
              message: 'A patient has booked an appointment from your offer.',
              appointmentId: appointment.id,
            })
          }
        },
      })

      switch (outcome.status) {
        case 'created':
          return outcome.appointment
        case 'offer_not_found':
          throw new OfferBookingError('Offer not found.', 404, 'offer_not_found')
        case 'slot_not_found':
          throw new OfferBookingError('Offer slot not found.', 404, 'slot_not_found')
        case 'offer_unavailable':
          throw new OfferBookingError('This appointment offer is no longer available.', 409, 'offer_unavailable')
        case 'slot_unavailable':
        case 'slot_already_booked':
        case 'offer_slot_unavailable':
          throw new OfferBookingError('This offered slot is no longer available.', 409, 'slot_unavailable')
        case 'slot_conflict':
          throw new OfferBookingError('This time slot conflicts with an existing appointment.', 409, 'slot_conflict')
        case 'duplicate_booking':
          throw new OfferBookingError('You already have an active appointment for this time.', 409, 'duplicate_booking')
        case 'doctor_unavailable':
          throw new OfferBookingError('Doctor is not currently available for booking.', 422, 'doctor_unavailable')
        case 'patient_ineligible':
          throw new OfferBookingError('Patient account is not eligible to book.', 403, 'patient_ineligible')
        case 'invalid_specialty':
          throw new OfferBookingError('Selected specialty is not associated with this doctor.', 400, 'invalid_specialty')
        default:
          throw new OfferBookingError('Could not complete offer booking.', 409, outcome.status || 'offer_booking_error')
      }
    },
  })
}

export default createOfferBookingService
