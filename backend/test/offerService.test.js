import test from 'node:test'
import assert from 'node:assert/strict'
import express from 'express'
import { createOfferService, OfferError } from '../src/auth/offerService.js'
import { createDoctorOffersRouter } from '../src/routes/doctorOffers.routes.js'
import { createPatientOffersRouter } from '../src/routes/patientOffers.routes.js'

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

function createFakeDeps({ repoOverrides = {} } = {}) {
  const auditEvents = []
  const notifications = []
  const txClient = { id: 'tx-client' }

  const repository = {
    async createOffer({ doctorId, patientId, expiresAt, slots, afterCreate }) {
      const offer = {
        id: '101',
        doctorId,
        patientId,
        status: 'draft',
        expiresAt,
        slots: slots.map((s, i) => ({ id: String(i + 1), offerId: '101', ...s, durationMinutes: 30, status: 'available' })),
      }
      if (afterCreate) await afterCreate(offer, txClient)
      return { status: 'created', offer }
    },
    async addSlotsToDraftOffer({ doctorId, offerId, slots }) {
      return {
        status: 'updated',
        offer: { id: offerId, doctorId, patientId: '20', status: 'draft', slots: slots.map((s, i) => ({ id: String(i + 1), ...s, status: 'available' })) },
      }
    },
    async publishOffer({ doctorId, offerId, afterPublish }) {
      const offer = {
        id: offerId,
        doctorId,
        patientId: '20',
        status: 'published',
        slots: [{ id: '1', scheduledDate: '2026-12-10', scheduledTime: '10:00', status: 'available' }],
      }
      if (afterPublish) await afterPublish(offer, txClient)
      return { status: 'published', offer }
    },
    async withdrawOffer({ doctorId, offerId, afterWithdraw }) {
      const offer = {
        id: offerId,
        doctorId,
        patientId: '20',
        status: 'withdrawn',
        slots: [
          { id: '1', status: 'withdrawn' },
          { id: '2', status: 'booked' },
        ],
      }
      if (afterWithdraw) await afterWithdraw(offer, 'published', txClient)
      return { status: 'withdrawn', offer }
    },
    async listDoctorOffers() { return [] },
    async getDoctorOffer() { return null },
    async listPatientOffers() { return [] },
    async getPatientOffer() { return null },
    ...repoOverrides,
  }

  const auditService = {
    async record(event, opts) {
      auditEvents.push({ event, opts })
      return { id: String(auditEvents.length) }
    },
  }
  const patientNotificationService = {
    async createNotificationOnClient(client, payload) {
      notifications.push({ client, payload })
      return { notificationId: '1' }
    },
  }

  const service = createOfferService({
    repository,
    patientNotificationService,
    auditService,
    now: () => Date.parse('2026-12-01T00:00:00Z'),
  })

  return { service, auditEvents, notifications, txClient }
}

test('offerService validates participants, optional expiresAt, and slot payloads', async () => {
  const { service, auditEvents, txClient } = createFakeDeps()

  await assert.rejects(
    service.createOffer({ doctorId: '10', patientId: '10' }),
    err => err instanceof OfferError && err.status === 400 && err.code === 'same_participants'
  )
  await assert.rejects(
    service.createOffer({ doctorId: '10', patientId: '20', expiresAt: '2026-11-30T00:00:00Z' }),
    err => err instanceof OfferError && err.status === 400 && err.code === 'expires_at_in_past'
  )
  await assert.rejects(
    service.createOffer({
      doctorId: '10',
      patientId: '20',
      slots: [{ scheduledDate: '2026-02-30', scheduledTime: '10:00' }],
    }),
    err => err instanceof OfferError && err.status === 400 && err.code === 'invalid_slot_date'
  )
  await assert.rejects(
    service.createOffer({
      doctorId: '10',
      patientId: '20',
      slots: [
        { scheduledDate: '2026-12-10', scheduledTime: '10:00' },
        { scheduledDate: '2026-12-10', scheduledTime: '10:00' },
      ],
    }),
    err => err instanceof OfferError && err.status === 400 && err.code === 'duplicate_slot'
  )

  const created = await service.createOffer({
    doctorId: '10',
    patientId: '20',
    expiresAt: null,
    slots: [{ scheduledDate: '2026-12-10', scheduledTime: '10:00' }],
  })
  assert.equal(created.status, 'draft')
  assert.equal(created.expiresAt, null)
  assert.equal(auditEvents.length, 1)
  assert.equal(auditEvents[0].event.eventType, 'offer_created')
  assert.equal(auditEvents[0].opts.queryable, txClient)
})

test('offerService maps repository outcomes (409 duplicate, 404 inactive patient, 422 empty publish, atomic publish & withdraw)', async () => {
  const dup = createFakeDeps({ repoOverrides: { async createOffer() { return { status: 'active_offer_exists' } } } })
  await assert.rejects(
    dup.service.createOffer({ doctorId: '10', patientId: '20' }),
    err => err instanceof OfferError && err.status === 409 && err.code === 'active_offer_exists'
  )

  const inactive = createFakeDeps({ repoOverrides: { async createOffer() { return { status: 'patient_ineligible' } } } })
  await assert.rejects(
    inactive.service.createOffer({ doctorId: '10', patientId: '20' }),
    err => err instanceof OfferError && err.status === 404 && err.code === 'patient_not_found'
  )

  const noSlots = createFakeDeps({ repoOverrides: { async publishOffer() { return { status: 'no_available_slots' } } } })
  await assert.rejects(
    noSlots.service.publishOffer({ doctorId: '10', offerId: '101' }),
    err => err instanceof OfferError && err.status === 422 && err.code === 'no_available_slots'
  )

  const pub = createFakeDeps()
  const published = await pub.service.publishOffer({ doctorId: '10', offerId: '101' })
  assert.equal(published.status, 'published')
  assert.equal(pub.auditEvents[0].event.eventType, 'offer_published')
  assert.equal(pub.auditEvents[0].opts.queryable, pub.txClient)
  assert.equal(pub.notifications.length, 1)
  assert.equal(pub.notifications[0].client, pub.txClient)
  assert.equal(pub.notifications[0].payload.type, 'offer_published')
  assert.equal(pub.notifications[0].payload.idempotencyKey, 'offer_published:101')

  const wd = createFakeDeps()
  const withdrawn = await wd.service.withdrawOffer({ doctorId: '10', offerId: '101' })
  assert.equal(withdrawn.status, 'withdrawn')
  assert.equal(withdrawn.slots[1].status, 'booked')
  assert.equal(wd.auditEvents[0].event.eventType, 'offer_withdrawn')
  assert.equal(wd.auditEvents[0].opts.queryable, wd.txClient)
})

test('doctorOffers and patientOffers routes enforce role isolation and derive identity from req.auth.userId', async () => {
  const { service } = createFakeDeps({
    repoOverrides: {
      async getPatientOffer(patientId, offerId) {
        if (patientId === '20' && offerId === '101') {
          return { id: '101', doctorId: '10', patientId: '20', status: 'published', slots: [] }
        }
        return null
      },
    },
  })

  const doctorApp = express()
  doctorApp.use(express.json())
  doctorApp.use('/api/doctor', createDoctorOffersRouter({
    offerService: service,
    authMiddleware: createFakeAuthMiddleware({ userId: '10', role: 'doctor' }),
  }))

  await withServer(doctorApp, async base => {
    const badField = await fetch(`${base}/api/doctor/offers`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ doctorId: '999', patientId: '20' }),
    })
    assert.equal(badField.status, 400)

    const ok = await fetch(`${base}/api/doctor/offers`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ patientId: '20', slots: [{ scheduledDate: '2026-12-10', scheduledTime: '10:00' }] }),
    })
    assert.equal(ok.status, 201)
  })

  const wrongRoleApp = express()
  wrongRoleApp.use(express.json())
  wrongRoleApp.use('/api/doctor', createDoctorOffersRouter({
    offerService: service,
    authMiddleware: createFakeAuthMiddleware({ userId: '20', role: 'patient' }),
  }))
  wrongRoleApp.use('/api/patient', createPatientOffersRouter({
    offerService: service,
    authMiddleware: createFakeAuthMiddleware({ userId: '99', role: 'patient' }),
  }))

  await withServer(wrongRoleApp, async base => {
    const docRes = await fetch(`${base}/api/doctor/offers`)
    assert.equal(docRes.status, 403)

    const patRes = await fetch(`${base}/api/patient/offers/101`)
    assert.equal(patRes.status, 404)
  })
})

test('offerService.searchActivePatients validates search, limit, escaping, and doctor eligibility', async () => {
  let capturedArgs = null
  const { service } = createFakeDeps({
    repoOverrides: {
      async searchActivePatients(doctorId, opts) {
        capturedArgs = { doctorId, ...opts }
        if (doctorId === '999') return null
        return [{ id: '20', firstName: 'Ada', lastName: 'Lovelace' }]
      },
    },
  })

  for (const short of [undefined, null, '', ' ', 'a', ' a ']) {
    await assert.rejects(
      service.searchActivePatients('10', { search: short }),
      err => err instanceof OfferError && err.status === 400 && err.code === 'search_too_short'
    )
  }
  await assert.rejects(
    service.searchActivePatients('10', { search: 'x'.repeat(101) }),
    err => err instanceof OfferError && err.status === 400 && err.code === 'invalid_search'
  )
  for (const badLimit of ['0', '51', '10abc', '-5', 0, 51, 1.5]) {
    await assert.rejects(
      service.searchActivePatients('10', { search: 'Ad', limit: badLimit }),
      err => err instanceof OfferError && err.status === 400 && err.code === 'invalid_limit'
    )
  }
  await assert.rejects(
    service.searchActivePatients('999', { search: 'Ada' }),
    err => err instanceof OfferError && err.status === 403 && err.code === 'doctor_ineligible'
  )

  const patients = await service.searchActivePatients('10', { search: '  A%_\\b  ', limit: '15' })
  assert.deepEqual(patients, [{ id: '20', firstName: 'Ada', lastName: 'Lovelace' }])
  assert.deepEqual(capturedArgs, { doctorId: '10', pattern: '%A\\%\\_\\\\b%', limit: 15 })
})

test('GET /api/doctor/patients enforces auth, doctor role, ignores query doctorId, and returns safe fields', async () => {
  let seenDoctorId = null
  const { service } = createFakeDeps({
    repoOverrides: {
      async searchActivePatients(doctorId) {
        seenDoctorId = doctorId
        return [{ id: '20', firstName: 'Ada', lastName: 'Lovelace' }]
      },
    },
  })

  // Unauthenticated -> 401
  const unauthApp = express()
  unauthApp.use('/api/doctor', createDoctorOffersRouter({
    offerService: service,
    authMiddleware: {
      authenticate(_req, res) { return res.status(401).json({ error: 'Authentication required.' }) },
      requireRole() { return (_req, _res, next) => next() },
    },
  }))
  await withServer(unauthApp, async base => {
    const res = await fetch(`${base}/api/doctor/patients?search=Ada`)
    assert.equal(res.status, 401)
  })

  // Patient and Admin -> 403
  for (const role of ['patient', 'admin']) {
    const app = express()
    app.use('/api/doctor', createDoctorOffersRouter({
      offerService: service,
      authMiddleware: createFakeAuthMiddleware({ userId: '20', role }),
    }))
    await withServer(app, async base => {
      const res = await fetch(`${base}/api/doctor/patients?search=Ada`)
      assert.equal(res.status, 403)
    })
  }

  // Doctor -> 200, ignores query doctorId, returns only { id, firstName, lastName }
  const docApp = express()
  docApp.use('/api/doctor', createDoctorOffersRouter({
    offerService: service,
    authMiddleware: createFakeAuthMiddleware({ userId: '10', role: 'doctor' }),
  }))
  await withServer(docApp, async base => {
    const res = await fetch(`${base}/api/doctor/patients?search=Ada&doctorId=999`)
    assert.equal(res.status, 200)
    assert.equal(seenDoctorId, '10')
    const json = await res.json()
    assert.deepEqual(json, { patients: [{ id: '20', firstName: 'Ada', lastName: 'Lovelace' }] })
  })
})
