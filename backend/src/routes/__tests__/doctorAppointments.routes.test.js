import test from 'node:test'
import assert from 'node:assert/strict'
import express from 'express'
import { createDoctorAppointmentsRouter } from '../doctorAppointments.routes.js'

function createAuthMiddleware({ userId = '7', role = 'doctor', authenticated = true } = {}) {
  return {
    authenticate(req, res, next) {
      if (!authenticated) return res.status(401).json({ error: 'Authentication required.' })
      req.auth = { userId, role, status: 'active' }
      return next()
    },
    requireRole(...roles) {
      const allowed = new Set(roles)
      return (req, res, next) => {
        if (!allowed.has(req.auth?.role)) return res.status(403).json({ error: 'Access denied.' })
        return next()
      }
    },
  }
}

async function withServer(app, fn) {
  const server = app.listen(0)
  await new Promise(resolve => server.once('listening', resolve))
  const { port } = server.address()
  try {
    return await fn(`http://127.0.0.1:${port}`)
  } finally {
    await new Promise(resolve => server.close(resolve))
  }
}

async function request(baseUrl, method, path, body) {
  const init = { method, headers: { 'Content-Type': 'application/json' } }
  if (body !== undefined) init.body = JSON.stringify(body)
  const res = await fetch(`${baseUrl}${path}`, init)
  return { status: res.status, json: await res.json().catch(() => null) }
}

await test('PATCH /api/doctor/appointments/:id/status accepts { status } only', async () => {
  let receivedStatus = null
  let receivedReason = null
  const service = {
    async listOwnAppointments() { return [] },
    async getOwnAppointment() { return null },
    async updateOwnAppointmentStatus(doctorId, appointmentId, status, opts) {
      receivedStatus = status
      receivedReason = opts?.reason ?? null
      return { id: appointmentId, status, doctorId }
    },
  }

  const app = express()
  app.use(express.json())
  app.use('/api/doctor', createDoctorAppointmentsRouter({
    doctorAppointmentService: service,
    authMiddleware: createAuthMiddleware(),
  }))

  await withServer(app, async baseUrl => {
    const res = await request(baseUrl, 'PATCH', '/api/doctor/appointments/101/status', { status: 'confirmed' })
    assert.equal(res.status, 200)
    assert.equal(res.json.status, 'confirmed')
    assert.equal(receivedStatus, 'confirmed')
    assert.equal(receivedReason, null)
  })
})

await test('PATCH /api/doctor/appointments/:id/status accepts { status, reason: "" }', async () => {
  let receivedStatus = null
  let receivedReason = null
  const service = {
    async listOwnAppointments() { return [] },
    async getOwnAppointment() { return null },
    async updateOwnAppointmentStatus(doctorId, appointmentId, status, opts) {
      receivedStatus = status
      receivedReason = opts?.reason ?? null
      return { id: appointmentId, status, doctorId }
    },
  }

  const app = express()
  app.use(express.json())
  app.use('/api/doctor', createDoctorAppointmentsRouter({
    doctorAppointmentService: service,
    authMiddleware: createAuthMiddleware(),
  }))

  await withServer(app, async baseUrl => {
    const res = await request(baseUrl, 'PATCH', '/api/doctor/appointments/101/status', { status: 'confirmed', reason: '' })
    assert.equal(res.status, 200)
    assert.equal(res.json.status, 'confirmed')
    assert.equal(receivedStatus, 'confirmed')
    assert.equal(receivedReason, '')
  })
})

await test('PATCH /api/doctor/appointments/:id/status accepts { status, reason }', async () => {
  let receivedStatus = null
  let receivedReason = null
  const service = {
    async listOwnAppointments() { return [] },
    async getOwnAppointment() { return null },
    async updateOwnAppointmentStatus(doctorId, appointmentId, status, opts) {
      receivedStatus = status
      receivedReason = opts?.reason ?? null
      return { id: appointmentId, status, doctorId }
    },
  }

  const app = express()
  app.use(express.json())
  app.use('/api/doctor', createDoctorAppointmentsRouter({
    doctorAppointmentService: service,
    authMiddleware: createAuthMiddleware(),
  }))

  await withServer(app, async baseUrl => {
    const res = await request(baseUrl, 'PATCH', '/api/doctor/appointments/101/status', { status: 'cancelled', reason: 'Patient requested' })
    assert.equal(res.status, 200)
    assert.equal(res.json.status, 'cancelled')
    assert.equal(receivedStatus, 'cancelled')
    assert.equal(receivedReason, 'Patient requested')
  })
})

await test('PATCH /api/doctor/appointments/:id/status rejects missing status field', async () => {
  const service = {
    async listOwnAppointments() { return [] },
    async getOwnAppointment() { return null },
    async updateOwnAppointmentStatus() { throw new Error('Should not be called') },
  }

  const app = express()
  app.use(express.json())
  app.use('/api/doctor', createDoctorAppointmentsRouter({
    doctorAppointmentService: service,
    authMiddleware: createAuthMiddleware(),
  }))

  await withServer(app, async baseUrl => {
    const res = await request(baseUrl, 'PATCH', '/api/doctor/appointments/101/status', { reason: 'Patient requested' })
    assert.equal(res.status, 400)
    assert.equal(res.json.error, 'Provide a status field.')
  })
})

await test('PATCH /api/doctor/appointments/:id/status rejects unexpected fields', async () => {
  const service = {
    async listOwnAppointments() { return [] },
    async getOwnAppointment() { return null },
    async updateOwnAppointmentStatus() { throw new Error('Should not be called') },
  }

  const app = express()
  app.use(express.json())
  app.use('/api/doctor', createDoctorAppointmentsRouter({
    doctorAppointmentService: service,
    authMiddleware: createAuthMiddleware(),
  }))

  await withServer(app, async baseUrl => {
    const res = await request(baseUrl, 'PATCH', '/api/doctor/appointments/101/status', { status: 'confirmed', foo: 'bar' })
    assert.equal(res.status, 400)
    assert.equal(res.json.error, 'Provide a status field.')
  })
})

await test('PATCH /api/doctor/appointments/:id/status rejects non-object body', async () => {
  const service = {
    async listOwnAppointments() { return [] },
    async getOwnAppointment() { return null },
    async updateOwnAppointmentStatus() { throw new Error('Should not be called') },
  }

  const app = express()
  app.use(express.json())
  app.use('/api/doctor', createDoctorAppointmentsRouter({
    doctorAppointmentService: service,
    authMiddleware: createAuthMiddleware(),
  }))

  await withServer(app, async baseUrl => {
    const res = await fetch(`${baseUrl}/api/doctor/appointments/101/status`, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(null),
    })
    assert.equal(res.status, 400)
  })
})

await test('PATCH /api/doctor/appointments/:id/status rejects array body', async () => {
  const service = {
    async listOwnAppointments() { return [] },
    async getOwnAppointment() { return null },
    async updateOwnAppointmentStatus() { throw new Error('Should not be called') },
  }

  const app = express()
  app.use(express.json())
  app.use('/api/doctor', createDoctorAppointmentsRouter({
    doctorAppointmentService: service,
    authMiddleware: createAuthMiddleware(),
  }))

  await withServer(app, async baseUrl => {
    const res = await request(baseUrl, 'PATCH', '/api/doctor/appointments/101/status', ['status'])
    assert.equal(res.status, 400)
    assert.equal(res.json.error, 'Provide a status field.')
  })
})
