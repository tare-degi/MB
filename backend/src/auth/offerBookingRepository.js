import { withTransaction } from '../db/transaction.js'
import {
  formatDateValue,
  formatTimeValue,
  insertPendingAppointmentOnClient,
  normalizeBigIntId,
} from './sharedAppointmentWriter.js'

/**
 * Transaction-safe repository for Stage 3 offer slot booking.
 * Uses PostgreSQL row locks (`FOR UPDATE`) on the offer and slot rows
 * before delegating appointment creation to `insertPendingAppointmentOnClient`.
 */
export function createOfferBookingRepository({ pool } = {}) {
  if (!pool || typeof pool.query !== 'function' || typeof pool.connect !== 'function') {
    throw new TypeError('A PostgreSQL pool with query() and connect() is required.')
  }

  return Object.freeze({
    async bookOfferSlot({
      patientId,
      offerId,
      slotId,
      specialtyId = null,
      visitType,
      consultationMode,
      reason,
      afterCreate = null,
    }) {
      const normalizedPatientId = normalizeBigIntId(patientId, 'Patient ID')
      const normalizedOfferId = normalizeBigIntId(offerId, 'Offer ID')
      const normalizedSlotId = normalizeBigIntId(slotId, 'Slot ID')
      const normalizedSpecialtyId = specialtyId == null
        ? null
        : normalizeBigIntId(specialtyId, 'Specialty ID')

      try {
        return await withTransaction(pool, async client => {
          // 1. Lock the offer row and verify patient ownership without leaking private offers.
          const { rows: offerRows } = await client.query(`
            SELECT id::text AS id,
                   doctor_id::text AS doctor_id,
                   patient_id::text AS patient_id,
                   status,
                   expires_at
              FROM appointment_offers
             WHERE id = $1
               AND patient_id = $2
               FOR UPDATE
          `, [normalizedOfferId, normalizedPatientId])

          if (offerRows.length === 0) {
            return { status: 'offer_not_found' }
          }
          const offer = offerRows[0]
          if (
            offer.status !== 'published'
            || (offer.expires_at !== null && new Date(offer.expires_at).getTime() <= Date.now())
          ) {
            return { status: 'offer_unavailable' }
          }

          // 2. Lock the selected slot row and recheck availability after acquiring the lock.
          const { rows: slotRows } = await client.query(`
            SELECT id::text AS id,
                   offer_id::text AS offer_id,
                   scheduled_date,
                   scheduled_time,
                   duration_minutes,
                   status
              FROM appointment_offer_slots
             WHERE id = $1
               AND offer_id = $2
               FOR UPDATE
          `, [normalizedSlotId, normalizedOfferId])

          if (slotRows.length === 0) {
            return { status: 'slot_not_found' }
          }
          const slot = slotRows[0]
          if (slot.status !== 'available') {
            return { status: 'slot_unavailable' }
          }

          // 3. Create the appointment using the shared writer, then mark the slot booked
          //    and run audit/notification callbacks on the exact same transaction client.
          const writeOutcome = await insertPendingAppointmentOnClient(client, {
            patientId: normalizedPatientId,
            doctorId: offer.doctor_id,
            specialtyId: normalizedSpecialtyId,
            scheduledDate: formatDateValue(slot.scheduled_date),
            scheduledTime: formatTimeValue(slot.scheduled_time),
            visitType,
            consultationMode,
            reason,
            offerId: normalizedOfferId,
            offerSlotId: normalizedSlotId,
            requireDateAvailability: false,
            afterCreate: async (appointment, txClient) => {
              const { rowCount } = await txClient.query(`
                UPDATE appointment_offer_slots
                   SET status = 'booked',
                       updated_at = now()
                 WHERE id = $1
                   AND offer_id = $2
                   AND status = 'available'
              `, [normalizedSlotId, normalizedOfferId])

              if (rowCount !== 1) {
                throw new Error('Failed to mark offer slot as booked.')
              }

              if (typeof afterCreate === 'function') {
                await afterCreate(appointment, offer, slot, txClient)
              }
            },
          })

          if (writeOutcome.status !== 'created') {
            return writeOutcome
          }

          return {
            status: 'created',
            appointment: writeOutcome.appointment,
          }
        })
      } catch (error) {
        if (error?.code === '23505'
          && error?.constraint === 'appointments_one_original_per_offer_slot_idx') {
          return { status: 'slot_unavailable' }
        }
        if (error?.code === '23P01'
          && error?.constraint === 'appointments_no_overlap') {
          return { status: 'slot_conflict' }
        }
        throw error
      }
    },
  })
}

export default createOfferBookingRepository
