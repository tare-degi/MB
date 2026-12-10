import test from 'node:test'
import assert from 'node:assert/strict'
import express from 'express'
import { createOfferBookingService, OfferBookingError } from '../src/auth/offerBookingService.js'
import { createPatientOfferBookingRouter } from '../src/routes/patientOfferBooking.routes.js'

function createFakeAuthMiddleware(user) {
  return {
    authenticate(req, _res, next) {
      req.auth = Object.freeze({ sessionId: 's1', ...user, status: 'active' })
      next()
    },
    requireRole(...roles) {
      const set = new Set(roles)
      return (req, res, next) => {
        if (!set.has(req.auth.role)) return res.status(403).json({ error: 'Access denied.' })
        return next()
      }
    },
  }
}

async function withServer(app, fn) {
  const server = app.listen(0)
  try {
    const { port } = server.address()
    return await fn(`http://127.0.0.1:${port}`)
  } finally {
    await new Promise(resolve => server.close(resolve))
  }
}

test('offerBookingService validates inputs and maps repository statuses cleanly', async () => {
  const auditEvents = []
  const notifications = []
  const txClient = { id: 'tx-1' }

  const makeService = statusOrAppointment => createOfferBookingService({
    repository: {
      async bookOfferSlot({ afterCreate }) {
        if (typeof statusOrAppointment === 'string') {
          return { status: statusOrAppointment }
        }
        if (afterCreate) {
          await afterCreate(
            statusOrAppointment,
            { id: '101', doctor_id: '10', patient_id: '20' },
            { id: '501' },
            txClient
          )
        }
        return { status: 'created', appointment: statusOrAppointment }
      },
    },
    patientNotificationService: {
      async createNotificationOnClient(client, payload) {
        notifications.push({ client, payload })
        return { notificationId: '1' }
      },
    },
    auditService: {
      async record(event, opts) {
        auditEvents.push({ event, opts })
        return { id: '1' }
      },
    },
  })

  const okService = makeService({ id: '9001', offerId: '101', offerSlotId: '501', status: 'pending' })
  const appt = await okService.bookOfferSlot({
    patientId: '20',
    offerId: '101',
    slotId: '501',
    visitType: 'follow_up',
    consultationMode: 'video',
  })
  assert.equal(appt.id, '9001')
  assert.equal(auditEvents[0].event.eventType, 'offer_booked')
  assert.equal(auditEvents[0].opts.queryable, txClient)
  assert.equal(notifications[0].client, txClient)
  assert.equal(notifications[0].payload.type, 'offer_booked')
  assert.equal(notifications[0].payload.idempotencyKey, 'offer_booked:101:501')

  await assert.rejects(
    okService.bookOfferSlot({ patientId: '20', offerId: '101', slotId: '501', visitType: 'bad' }),
    err => err instanceof OfferBookingError && err.status === 400 && err.code === 'invalid_visit_type'
  )

  await assert.rejects(
    makeService('slot_unavailable').bookOfferSlot({ patientId: '20', offerId: '101', slotId: '501' }),
    err => err instanceof OfferBookingError && err.status === 409 && err.code === 'slot_unavailable'
  )
  await assert.rejects(
    makeService('offer_not_found').bookOfferSlot({ patientId: '20', offerId: '101', slotId: '501' }),
    err => err instanceof OfferBookingError && err.status === 404 && err.code === 'offer_not_found'
  )
})

test('patientOfferBooking route enforces patient role and rejects client-supplied patientId', async () => {
  const service = createOfferBookingService({
    repository: {
      async bookOfferSlot({ patientId, offerId, slotId }) {
        return {
          status: 'created',
          appointment: { id: '9001', patientId, offerId, offerSlotId: slotId, status: 'pending' },
        }
      },
    },
    patientNotificationService: { async createNotificationOnClient() { return null } },
  })

  const patientApp = express()
  patientApp.use(express.json())
  patientApp.use('/api/patient', createPatientOfferBookingRouter({
    offerBookingService: service,
    authMiddleware: createFakeAuthMiddleware({ userId: '20', role: 'patient' }),
  }))

  await withServer(patientApp, async base => {
    const badRes = await fetch(`${base}/api/patient/offers/101/slots/501/book`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ patientId: '999' }),
    })
    assert.equal(badRes.status, 400)

    const okRes = await fetch(`${base}/api/patient/offers/101/slots/501/book`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ visitType: 'first_visit', consultationMode: 'in_person' }),
    })
    assert.equal(okRes.status, 201)
    const body = await okRes.json()
    assert.equal(body.appointment.patientId, '20')
  })

  const doctorApp = express()
  doctorApp.use(express.json())
  doctorApp.use('/api/patient', createPatientOfferBookingRouter({
    offerBookingService: service,
    authMiddleware: createFakeAuthMiddleware({ userId: '10', role: 'doctor' }),
  }))

  await withServer(doctorApp, async base => {
    const res = await fetch(`${base}/api/patient/offers/101/slots/501/book`, { method: 'POST' })
    assert.equal(res.status, 403)
  })
})
