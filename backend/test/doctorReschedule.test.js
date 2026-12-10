import test from 'node:test'
import assert from 'node:assert/strict'
import express from 'express'
import {
  createDoctorAppointmentService,
  DoctorAppointmentError,
} from '../src/auth/doctorAppointmentService.js'
import { createDoctorAppointmentsRouter } from '../src/routes/doctorAppointments.routes.js'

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

function makeBaseRepo(overrideFn) {
  return {
    async listOwnAppointments() { return [] },
    async getOwnAppointment() { return null },
    async updateOwnAppointmentStatus() { return null },
    rescheduleAppointment: overrideFn,
  }
}

test('doctorAppointmentService.rescheduleAppointment enforces Addis Ababa 1h notice, 60d horizon, and maps errors', async () => {
  const notifications = []
  const txClient = { id: 'tx-1' }
  // 2026-12-01 10:00:00 UTC === 13:00:00 Africa/Addis_Ababa (UTC+03:00)
  const fixedNow = () => Date.parse('2026-12-01T10:00:00Z')

  const service = createDoctorAppointmentService({
    now: fixedNow,
    patientNotificationService: {
      async createNotificationOnClient(client, payload) {
        notifications.push({ client, payload })
        return { notificationId: '1' }
      },
    },
    repository: makeBaseRepo(async ({ doctorId, appointmentId, scheduledDate, scheduledTime, afterCreate }) => {
      if (appointmentId === '999') return { status: 'not_found' }
      if (appointmentId === '888') return { status: 'invalid_status', currentStatus: 'cancelled' }
      if (appointmentId === '777') return { status: 'already_rescheduled' }
      if (appointmentId === '666') return { status: 'slot_outside_schedule' }
      if (appointmentId === '555') return { status: 'slot_conflict' }

      const replacement = {
        id: '202',
        doctorId,
        patientId: '20',
        scheduledDate,
        scheduledTime,
        rescheduledFromAppointmentId: appointmentId,
        offerId: null,
        offerSlotId: null,
        status: 'pending',
      }
      if (afterCreate) {
        await afterCreate(replacement, { id: appointmentId, patient_id: '20' }, txClient)
      }
      return { status: 'created', originalAppointmentId: appointmentId, appointment: replacement }
    }),
  })

  // < 1 hour notice in Africa/Addis_Ababa (13:30 < 14:00)
  await assert.rejects(
    service.rescheduleAppointment({
      doctorId: '10',
      appointmentId: '101',
      scheduledDate: '2026-12-01',
      scheduledTime: '13:30',
    }),
    err => err instanceof DoctorAppointmentError && err.status === 400 && err.code === 'insufficient_notice'
  )

  // > 60 days horizon (2027-01-31 is 61 days after 2026-12-01)
  await assert.rejects(
    service.rescheduleAppointment({
      doctorId: '10',
      appointmentId: '101',
      scheduledDate: '2027-01-31',
      scheduledTime: '10:00',
    }),
    err => err instanceof DoctorAppointmentError && err.status === 400 && err.code === 'date_out_of_horizon'
  )

  await assert.rejects(
    service.rescheduleAppointment({ doctorId: '10', appointmentId: '999', scheduledDate: '2026-12-05', scheduledTime: '10:00' }),
    err => err instanceof DoctorAppointmentError && err.status === 404
  )
  await assert.rejects(
    service.rescheduleAppointment({ doctorId: '10', appointmentId: '888', scheduledDate: '2026-12-05', scheduledTime: '10:00' }),
    err => err instanceof DoctorAppointmentError && err.status === 409 && err.code === 'invalid_status'
  )
  await assert.rejects(
    service.rescheduleAppointment({ doctorId: '10', appointmentId: '777', scheduledDate: '2026-12-05', scheduledTime: '10:00' }),
    err => err instanceof DoctorAppointmentError && err.status === 409 && err.code === 'already_rescheduled'
  )
  await assert.rejects(
    service.rescheduleAppointment({ doctorId: '10', appointmentId: '666', scheduledDate: '2026-12-05', scheduledTime: '10:00' }),
    err => err instanceof DoctorAppointmentError && err.status === 409 && err.code === 'slot_outside_schedule'
  )
  await assert.rejects(
    service.rescheduleAppointment({ doctorId: '10', appointmentId: '555', scheduledDate: '2026-12-05', scheduledTime: '10:00' }),
    err => err instanceof DoctorAppointmentError && err.status === 409 && err.code === 'slot_conflict'
  )

  // Exact 1-hour boundary in Africa/Addis_Ababa (14:00) succeeds
  const res = await service.rescheduleAppointment({
    doctorId: '10',
    appointmentId: '101',
    scheduledDate: '2026-12-01',
    scheduledTime: '14:00',
    reason: 'Doctor schedule adjustment',
  })
  assert.equal(res.originalAppointmentId, '101')
  assert.equal(res.appointment.id, '202')
  assert.equal(notifications.length, 1)
  assert.equal(notifications[0].client, txClient)
  assert.deepEqual(notifications[0].payload, {
    patientId: '20',
    type: 'appointment_rescheduled',
    title: 'Appointment rescheduled',
    message: 'Your appointment was rescheduled to 2026-12-01 at 14:00.',
    appointmentId: '202',
    idempotencyKey: 'appointment_rescheduled:101',
  })
})

test('POST /api/doctor/appointments/:id/reschedule enforces doctor role and rejects unknown body fields', async () => {
  const service = createDoctorAppointmentService({
    now: () => Date.parse('2026-12-01T00:00:00Z'),
    patientNotificationService: { async createNotificationOnClient() { return null } },
    repository: makeBaseRepo(async ({ doctorId, appointmentId, scheduledDate, scheduledTime }) => ({
      status: 'created',
      originalAppointmentId: appointmentId,
      appointment: { id: '202', doctorId, patientId: '20', scheduledDate, scheduledTime, status: 'pending' },
    })),
  })

  const docApp = express()
  docApp.use(express.json())
  docApp.use('/api/doctor', createDoctorAppointmentsRouter({
    doctorAppointmentService: service,
    authMiddleware: createFakeAuthMiddleware({ userId: '10', role: 'doctor' }),
  }))

  await withServer(docApp, async base => {
    const badField = await fetch(`${base}/api/doctor/appointments/101/reschedule`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ scheduledDate: '2026-12-05', scheduledTime: '10:00', doctorId: '999' }),
    })
    assert.equal(badField.status, 400)

    const ok = await fetch(`${base}/api/doctor/appointments/101/reschedule`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ scheduledDate: '2026-12-05', scheduledTime: '10:00' }),
    })
    assert.equal(ok.status, 201)
    const body = await ok.json()
    assert.equal(body.originalAppointmentId, '101')
    assert.equal(body.appointment.doctorId, '10')
  })

  const patApp = express()
  patApp.use(express.json())
  patApp.use('/api/doctor', createDoctorAppointmentsRouter({
    doctorAppointmentService: service,
    authMiddleware: createFakeAuthMiddleware({ userId: '20', role: 'patient' }),
  }))

  await withServer(patApp, async base => {
    const res = await fetch(`${base}/api/doctor/appointments/101/reschedule`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ scheduledDate: '2026-12-05', scheduledTime: '10:00' }),
    })
    assert.equal(res.status, 403)
  })
})
