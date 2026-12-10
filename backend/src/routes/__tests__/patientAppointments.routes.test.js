import test from 'node:test'
import assert from 'node:assert/strict'
import express from 'express'
import { createPatientAppointmentsRouter } from '../patientAppointments.routes.js'
import { createDoctorsRouter } from '../doctors.routes.js'
import { PatientAppointmentError } from '../../auth/patientAppointmentService.js'

function createAuthMiddleware({ userId = '7', role = 'patient', authenticated = true } = {}) {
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

await test('POST /api/patient/appointments rejects unauthenticated and non-patient requests', async () => {
  const service = { async createAppointment() { throw new Error('Should not be called') } }

  const unauthApp = express()
  unauthApp.use(express.json())
  unauthApp.use('/api/patient', createPatientAppointmentsRouter({
    patientAppointmentService: service,
    authMiddleware: createAuthMiddleware({ authenticated: false }),
  }))

  await withServer(unauthApp, async baseUrl => {
    const res = await fetch(`${baseUrl}/api/patient/appointments`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ doctorId: '42', scheduledDate: '2026-12-01', scheduledTime: '10:00', reason: 'Test' }),
    })
    assert.equal(res.status, 401)
  })

  const doctorApp = express()
  doctorApp.use(express.json())
  doctorApp.use('/api/patient', createPatientAppointmentsRouter({
    patientAppointmentService: service,
    authMiddleware: createAuthMiddleware({ role: 'doctor' }),
  }))

  await withServer(doctorApp, async baseUrl => {
    const res = await fetch(`${baseUrl}/api/patient/appointments`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ doctorId: '42', scheduledDate: '2026-12-01', scheduledTime: '10:00', reason: 'Test' }),
    })
    assert.equal(res.status, 403)
  })
})

await test('POST /api/patient/appointments rejects client-supplied privileged fields and derives patientId from session', async () => {
  let receivedArgs = null
  const service = {
    async createAppointment(args) {
      receivedArgs = args
      return {
        id: '101',
        patientId: args.patientId,
        doctorId: args.doctorId,
        status: 'pending',
        reference: 'CP-101',
      }
    },
  }
  const app = express()
  app.use(express.json())
  app.use('/api/patient', createPatientAppointmentsRouter({
    patientAppointmentService: service,
    authMiddleware: createAuthMiddleware({ userId: '99', role: 'patient' }),
  }))

  await withServer(app, async baseUrl => {
    const rejected = await fetch(`${baseUrl}/api/patient/appointments`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        patientId: '1',
        status: 'confirmed',
        doctorId: '42',
        scheduledDate: '2026-12-01',
        scheduledTime: '10:00',
        reason: 'Test',
      }),
    })
    assert.equal(rejected.status, 400)
    assert.equal(receivedArgs, null)

    const created = await fetch(`${baseUrl}/api/patient/appointments`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        doctorId: '42',
        scheduledDate: '2026-12-01',
        scheduledTime: '10:00',
        reason: 'Chest checkup',
      }),
    })
    assert.equal(created.status, 201)
    const body = await created.json()
    assert.equal(body.appointment.status, 'pending')
    assert.equal(receivedArgs.patientId, '99')
  })
})

await test('GET /api/doctors/:id/availability returns slots and maps 404/400 errors', async () => {
  const service = {
    async getDoctorAvailability(id, { from, days }) {
      if (id === '999') return null
      if (from === 'bad') throw new PatientAppointmentError('Invalid date.', 400, 'invalid_date')
      return { doctorId: id, timezone: 'Africa/Addis_Ababa', slotDurationMinutes: 30, days: [], requestedDays: Number(days) }
    },
  }
  const app = express()
  app.use('/api/doctors', createDoctorsRouter({
    pool: { query: async () => ({ rows: [] }) },
    patientAppointmentService: service,
  }))

  await withServer(app, async baseUrl => {
    const ok = await fetch(`${baseUrl}/api/doctors/42/availability?from=2026-12-01&days=7`)
    assert.equal(ok.status, 200)
    const data = await ok.json()
    assert.equal(data.doctorId, '42')
    assert.equal(data.timezone, 'Africa/Addis_Ababa')

    const missing = await fetch(`${baseUrl}/api/doctors/999/availability`)
    assert.equal(missing.status, 404)

    const bad = await fetch(`${baseUrl}/api/doctors/42/availability?from=bad`)
    assert.equal(bad.status, 400)
  })
})
