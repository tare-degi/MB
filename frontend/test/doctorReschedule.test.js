import test from 'node:test'
import assert from 'node:assert/strict'
import { ApiRequestError } from '../src/api/client.js'
import { rescheduleDoctorAppointment } from '../src/api/doctorAppointments.js'

test('rescheduleDoctorAppointment sends POST with CSRF token, optional reason, and validates 201 payload', async t => {
  const originalDocument = globalThis.document
  globalThis.document = { cookie: 'carepoint_session_csrf=csrf-doc-1' }
  t.after(() => {
    if (originalDocument === undefined) delete globalThis.document
    else globalThis.document = originalDocument
  })

  const calls = []
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    calls.push({ url, options })
    return new Response(JSON.stringify({
      originalAppointmentId: '101',
      appointment: {
        id: '202',
        scheduledDate: '2026-12-10',
        scheduledTime: '10:30',
        status: 'pending',
        reference: 'CP-NEW-202',
        rescheduledFromAppointmentId: '101',
      },
    }), { status: 201 })
  })

  const withReason = await rescheduleDoctorAppointment('101', {
    scheduledDate: '2026-12-10',
    scheduledTime: '10:30',
    reason: '  Clinic timing update  ',
  })
  assert.equal(calls[0].url, '/api/doctor/appointments/101/reschedule')
  assert.equal(calls[0].options.method, 'POST')
  assert.equal(calls[0].options.headers['X-CSRF-Token'], 'csrf-doc-1')
  assert.deepEqual(JSON.parse(calls[0].options.body), {
    scheduledDate: '2026-12-10',
    scheduledTime: '10:30',
    reason: 'Clinic timing update',
  })
  assert.equal(withReason.originalAppointmentId, '101')
  assert.equal(withReason.appointment.id, '202')

  await rescheduleDoctorAppointment('101', {
    scheduledDate: '2026-12-11',
    scheduledTime: '11:00',
    reason: '   ',
  })
  assert.deepEqual(JSON.parse(calls[1].options.body), {
    scheduledDate: '2026-12-11',
    scheduledTime: '11:00',
  })
})

test('rescheduleDoctorAppointment rejects missing fields, malformed responses, and propagates ApiRequestError', async t => {
  await assert.rejects(rescheduleDoctorAppointment('', { scheduledDate: '2026-12-10', scheduledTime: '10:00' }), /appointment ID/i)
  await assert.rejects(rescheduleDoctorAppointment('101', { scheduledDate: '', scheduledTime: '10:00' }), /date and time/i)

  t.mock.method(globalThis, 'fetch', async () => new Response(JSON.stringify({ ok: true }), { status: 201 }))
  await assert.rejects(
    rescheduleDoctorAppointment('101', { scheduledDate: '2026-12-10', scheduledTime: '10:00' }),
    /did not return a valid appointment/
  )

  for (const status of [400, 401, 403, 404, 409]) {
    t.mock.method(globalThis, 'fetch', async () => new Response(JSON.stringify({ error: `Err ${status}` }), { status }))
    await assert.rejects(
      rescheduleDoctorAppointment('101', { scheduledDate: '2026-12-10', scheduledTime: '10:00' }),
      err => err instanceof ApiRequestError && err.status === status && err.message === `Err ${status}`
    )
  }

  t.mock.method(globalThis, 'fetch', async () => { throw new TypeError('Failed to fetch') })
  await assert.rejects(
    rescheduleDoctorAppointment('101', { scheduledDate: '2026-12-10', scheduledTime: '10:00' }),
    TypeError
  )
})
