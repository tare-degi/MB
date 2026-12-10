import test from 'node:test'
import assert from 'node:assert/strict'
import express from 'express'
import { createDoctorDateAvailabilityRouter } from '../doctorDateAvailability.routes.js'
import { DoctorDateAvailabilityError } from '../../auth/doctorDateAvailabilityService.js'

function createAuthMiddleware({ userId = '55', role = 'doctor', authenticated = true } = {}) {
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

await test('GET/POST/PUT/DELETE /api/doctor/availability-dates enforce doctor role and map responses', async () => {
  const service = {
    async listOwnAvailabilities() {
      return { minDate: '2026-12-01', maxDate: '2027-01-30', availabilities: [{ id: '1', availableDate: '2026-12-11', startTime: '09:00', endTime: '12:00' }] }
    },
    async publishOwnAvailabilities(_userId, entries) {
      return entries.map((e, i) => ({ id: String(i + 1), availableDate: e.availableDate, ...e.windows[0] }))
    },
    async updateOwnAvailability(_userId, id, { startTime, endTime }) {
      if (id === '99') throw new DoctorDateAvailabilityError('Active appointments exist.', 409, 'has_active_appointments')
      return { id, availableDate: '2026-12-11', startTime, endTime }
    },
    async deleteOwnAvailability(_userId, id) {
      if (id === '99') throw new DoctorDateAvailabilityError('Active appointments exist.', 409, 'has_active_appointments')
      return { deleted: true, id }
    },
  }

  const app = express()
  app.use(express.json())
  app.use('/api/doctor', createDoctorDateAvailabilityRouter({
    doctorDateAvailabilityService: service,
    authMiddleware: createAuthMiddleware({ role: 'doctor' }),
  }))

  await withServer(app, async baseUrl => {
    const listRes = await fetch(`${baseUrl}/api/doctor/availability-dates`)
    assert.equal(listRes.status, 200)
    const listBody = await listRes.json()
    assert.equal(listBody.availabilities.length, 1)

    const pubRes = await fetch(`${baseUrl}/api/doctor/availability-dates`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ entries: [{ availableDate: '2026-12-11', windows: [{ startTime: '09:00', endTime: '12:00' }] }] }),
    })
    assert.equal(pubRes.status, 201)

    const conflictPut = await fetch(`${baseUrl}/api/doctor/availability-dates/99`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ startTime: '10:00', endTime: '11:00' }),
    })
    assert.equal(conflictPut.status, 409)

    const okDel = await fetch(`${baseUrl}/api/doctor/availability-dates/1`, { method: 'DELETE' })
    assert.equal(okDel.status, 200)
  })

  const patientApp = express()
  patientApp.use(express.json())
  patientApp.use('/api/doctor', createDoctorDateAvailabilityRouter({
    doctorDateAvailabilityService: service,
    authMiddleware: createAuthMiddleware({ role: 'patient' }),
  }))

  await withServer(patientApp, async baseUrl => {
    const res = await fetch(`${baseUrl}/api/doctor/availability-dates`)
    assert.equal(res.status, 403)
  })
})
