// Unit tests for backend/src/auth/offerBookingService.js
// Tests cover doctor notification creation on offer booking and rollback behavior.
// Runs under Node.js built-in test runner (node --test).

import { describe, it } from 'node:test'
import assert from 'node:assert/strict'
import { createOfferBookingService } from '../offerBookingService.js'

function makeOfferBookingServiceOverrides() {
  const doctorNotificationCalls = []
  const doctorNotificationService = {
    createNotificationOnClient: async ({ client, doctorId, type, title, message, appointmentId }) => {
      doctorNotificationCalls.push({ client, doctorId, type, title, message, appointmentId })
      return { notificationId: 'n1', createdAt: '2027-01-01T00:00:00Z' }
    },
  }

  const patientNotificationCalls = []
  const patientNotificationService = {
    createNotificationOnClient: async (client, { patientId, type, title, message, appointmentId, idempotencyKey }) => {
      patientNotificationCalls.push({ client, patientId, type, title, message, appointmentId, idempotencyKey })
    },
  }

  const auditCalls = []
  const auditService = {
    record: async ({ eventType, userId, success, ip, metadata }, { queryable } = {}) => {
      auditCalls.push({ eventType, userId, success, ip, metadata, queryable })
    },
  }

  const mockClient = { query: async () => ({ rowCount: 1 }) }

  function makeRepository({ status = 'created', appointment = { id: '101' } } = {}) {
    return {
      bookOfferSlot: async ({ afterCreate }) => {
        const appointment = { id: '101', patientId: '22' }
        const offer = { id: '50', doctor_id: '7', patient_id: '22' }
        const slot = { id: '9', scheduled_date: '2027-05-10', scheduled_time: '09:00' }
        if (afterCreate) {
          await afterCreate(appointment, offer, slot, mockClient)
        }
        return { status, appointment }
      },
    }
  }

  return { doctorNotificationService, patientNotificationService, auditService, doctorNotificationCalls, patientNotificationCalls, auditCalls, mockClient, makeRepository }
}

describe('createOfferBookingService', () => {
  describe('doctor notification on offer booking', () => {
    it('creates a doctor notification when a patient books an offer', async () => {
      const { doctorNotificationService, patientNotificationService, auditService, doctorNotificationCalls, patientNotificationCalls, mockClient, makeRepository } = makeOfferBookingServiceOverrides()

      const service = createOfferBookingService({
        repository: makeRepository(),
        patientNotificationService,
        doctorNotificationService,
        auditService,
      })

      const result = await service.bookOfferSlot({
        patientId: '22',
        offerId: '50',
        slotId: '9',
      })

      assert.equal(result.id, '101')

      // Doctor notification was created
      assert.equal(doctorNotificationCalls.length, 1)
      const call = doctorNotificationCalls[0]
      assert.equal(call.doctorId, '7')
      assert.equal(call.type, 'offer_booked')
      assert.equal(call.title, 'New appointment booked')
      assert.equal(call.message, 'A patient has booked an appointment from your offer.')
      assert.equal(call.appointmentId, '101')
      assert.equal(call.client, mockClient)

      // Patient notification also created
      assert.equal(patientNotificationCalls.length, 1)
      assert.equal(patientNotificationCalls[0].patientId, '22')
      assert.equal(patientNotificationCalls[0].type, 'offer_booked')
    })

    it('does not create doctor notification when doctorNotificationService is not provided', async () => {
      const { patientNotificationService, auditService, doctorNotificationCalls, makeRepository } = makeOfferBookingServiceOverrides()

      const service = createOfferBookingService({
        repository: makeRepository(),
        patientNotificationService,
        auditService,
      })

      const result = await service.bookOfferSlot({
        patientId: '22',
        offerId: '50',
        slotId: '9',
      })

      assert.equal(result.id, '101')
      assert.equal(doctorNotificationCalls.length, 0)
    })

    it('throws OfferBookingError when booking fails and no doctor notification remains', async () => {
      const { doctorNotificationService, patientNotificationService, auditService, doctorNotificationCalls } = makeOfferBookingServiceOverrides()

      const failingRepository = {
        bookOfferSlot: async () => ({ status: 'slot_unavailable' }),
      }

      const service = createOfferBookingService({
        repository: failingRepository,
        patientNotificationService,
        doctorNotificationService,
        auditService,
      })

      await assert.rejects(
        () => service.bookOfferSlot({ patientId: '22', offerId: '50', slotId: '9' }),
        /This offered slot is no longer available/,
      )

      // No doctor notification created because booking failed
      assert.equal(doctorNotificationCalls.length, 0)
    })

    it('creates doctor notification with correct parameters in afterCreate', async () => {
      const { doctorNotificationService, patientNotificationService, auditService, doctorNotificationCalls, makeRepository } = makeOfferBookingServiceOverrides()

      const service = createOfferBookingService({
        repository: makeRepository(),
        patientNotificationService,
        doctorNotificationService,
        auditService,
      })

      await service.bookOfferSlot({
        patientId: '22',
        offerId: '50',
        slotId: '9',
        specialtyId: '3',
        visitType: 'follow_up',
        consultationMode: 'video',
        reason: 'Test booking',
      })

      const call = doctorNotificationCalls[0]
      assert.equal(call.doctorId, '7')
      assert.equal(call.type, 'offer_booked')
      assert.equal(call.title, 'New appointment booked')
      assert.equal(call.message, 'A patient has booked an appointment from your offer.')
      assert.equal(call.appointmentId, '101')
    })

    it('validates doctorNotificationService interface when provided', () => {
      const badService = { someOtherMethod: () => {} }
      assert.throws(
        () => createOfferBookingService({
          repository: { bookOfferSlot: async () => ({}) },
          patientNotificationService: { createNotificationOnClient: async () => {} },
          doctorNotificationService: badService,
        }),
        /createNotificationOnClient/,
      )
    })
  })
})
