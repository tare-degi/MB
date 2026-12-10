import test from 'node:test'
import assert from 'node:assert/strict'
import {
  createPatientAppointmentService,
  PatientAppointmentError,
} from '../patientAppointmentService.js'
import { clinicDateTimeToUtcMs } from '../appointmentTime.js'

function createFakeAudit() {
  const events = []
  return {
    events,
    async record(event, options) {
      events.push({ event, options })
      return { id: String(events.length) }
    },
  }
}

function createFakeRepository({
  availabilityData = null,
  createOutcome = null,
} = {}) {
  const calls = []
  return {
    calls,
    async getDoctorAvailabilityData(doctorId, range) {
      calls.push({ method: 'getDoctorAvailabilityData', doctorId, range })
      return typeof availabilityData === 'function'
        ? availabilityData(doctorId, range)
        : availabilityData
    },
    async createAppointment(args) {
      calls.push({ method: 'createAppointment', args })
      if (typeof createOutcome === 'function') {
        return createOutcome(args)
      }
      if (createOutcome) {
        if (createOutcome.status === 'created' && typeof args.afterCreate === 'function') {
          await args.afterCreate(createOutcome.appointment, { fakeClient: true })
        }
        return createOutcome
      }
      const appointment = {
        id: '101',
        patientId: args.patientId,
        doctorId: args.doctorId,
        specialtyId: args.specialtyId ?? '5',
        scheduledDate: args.scheduledDate,
        scheduledTime: args.scheduledTime,
        durationMinutes: 30,
        visitType: args.visitType,
        consultationMode: args.consultationMode,
        reason: args.reason,
        status: 'pending',
        reference: 'CP-TEST-101',
        createdAt: new Date().toISOString(),
      }
      if (typeof args.afterCreate === 'function') {
        await args.afterCreate(appointment, { fakeClient: true })
      }
      return { status: 'created', appointment }
    },
  }
}

// Fixed clinic time: 2026-12-01 08:30:00 in Africa/Addis_Ababa (UTC+03:00)
const FIXED_NOW_MS = clinicDateTimeToUtcMs('2026-12-01', '08:30')

await test('getDoctorAvailability generates 30-min slots ONLY for explicitly published dates, enforces 1-hour notice, and excludes occupied slots without PII', async () => {
  const repo = createFakeRepository({
    availabilityData: {
      doctorId: '42',
      dateAvailabilities: [
        { availableDate: '2026-12-01', startTime: '08:00', endTime: '11:00' }, // Tuesday 2026-12-01
        { availableDate: '2026-12-11', startTime: '09:00', endTime: '10:30' }, // Friday 2026-12-11
        { availableDate: '2026-12-11', startTime: '14:00', endTime: '15:00' }, // Second window on 2026-12-11
      ],
      occupiedSlots: [
        { scheduledDate: '2026-12-01', scheduledTime: '10:00', durationMinutes: 30 },
      ],
    },
  })
  const service = createPatientAppointmentService({
    repository: repo,
    now: () => FIXED_NOW_MS,
  })

  const result = await service.getDoctorAvailability('42', { from: '2026-12-01', days: 18 })
  assert.equal(result.timezone, 'Africa/Addis_Ababa')
  assert.equal(result.slotDurationMinutes, 30)
  assert.equal(result.advanceBookingDays, 60)
  assert.equal(result.minimumNoticeMinutes, 60)
  assert.equal(result.days.length, 18)

  const tuesday = result.days[0]
  assert.equal(tuesday.date, '2026-12-01')
  assert.equal(tuesday.isAvailable, true)
  // At 08:30, 1-hour notice requires >= 09:30. 10:00 is occupied.
  assert.deepEqual(tuesday.slots, [
    { time: '08:00', available: false },
    { time: '08:30', available: false },
    { time: '09:00', available: false },
    { time: '09:30', available: true },
    { time: '10:00', available: false },
    { time: '10:30', available: true },
  ])
  // Ensure no patient PII keys exist anywhere in response
  assert.equal(JSON.stringify(result).includes('patient'), false)

  const wednesday = result.days[1]
  assert.equal(wednesday.isAvailable, false)
  assert.deepEqual(wednesday.slots, [])

  // Friday Dec 11 has two windows; Friday Dec 18 (same weekday) MUST NOT repeat
  const dec11 = result.days.find(d => d.date === '2026-12-11')
  assert.equal(dec11.isAvailable, true)
  assert.deepEqual(dec11.slots.map(s => s.time), ['09:00', '09:30', '10:00', '14:00', '14:30'])

  const dec18 = result.days.find(d => d.date === '2026-12-18')
  assert.equal(dec18.isAvailable, false)
  assert.deepEqual(dec18.slots, [])
})

await test('getDoctorAvailability rejects past dates, dates beyond 60 days, and invalid days count', async () => {
  const service = createPatientAppointmentService({
    repository: createFakeRepository(),
    now: () => FIXED_NOW_MS,
  })

  await assert.rejects(
    () => service.getDoctorAvailability('42', { from: '2026-11-30', days: 7 }),
    err => err instanceof PatientAppointmentError && err.status === 400 && err.code === 'date_out_of_horizon'
  )

  await assert.rejects(
    () => service.getDoctorAvailability('42', { from: '2027-02-01', days: 7 }),
    err => err instanceof PatientAppointmentError && err.status === 400 && err.code === 'date_out_of_horizon'
  )

  await assert.rejects(
    () => service.getDoctorAvailability('42', { from: '2026-12-01', days: 62 }),
    err => err instanceof PatientAppointmentError && err.status === 400 && err.code === 'invalid_days'
  )
})

await test('createAppointment rejects past times, < 1 hour notice, and > 60 days horizon in Africa/Addis_Ababa', async () => {
  const service = createPatientAppointmentService({
    repository: createFakeRepository(),
    now: () => FIXED_NOW_MS, // 2026-12-01 08:30
  })

  await assert.rejects(
    () => service.createAppointment({
      patientId: '7',
      doctorId: '42',
      scheduledDate: '2026-11-30',
      scheduledTime: '10:00',
      reason: 'Checkup',
    }),
    err => err instanceof PatientAppointmentError && err.status === 400 && err.code === 'past_date'
  )

  await assert.rejects(
    () => service.createAppointment({
      patientId: '7',
      doctorId: '42',
      scheduledDate: '2026-12-01',
      scheduledTime: '08:00',
      reason: 'Checkup',
    }),
    err => err instanceof PatientAppointmentError && err.status === 400 && err.code === 'past_time'
  )

  await assert.rejects(
    () => service.createAppointment({
      patientId: '7',
      doctorId: '42',
      scheduledDate: '2026-12-01',
      scheduledTime: '09:00', // only 30 mins notice from 08:30
      reason: 'Checkup',
    }),
    err => err instanceof PatientAppointmentError && err.status === 400 && err.code === 'insufficient_notice'
  )

  await assert.rejects(
    () => service.createAppointment({
      patientId: '7',
      doctorId: '42',
      scheduledDate: '2027-01-31', // > 60 days from 2026-12-01
      scheduledTime: '10:00',
      reason: 'Checkup',
    }),
    err => err instanceof PatientAppointmentError && err.status === 400 && err.code === 'outside_horizon'
  )
})

await test('createAppointment creates pending appointment and records audit event', async () => {
  const audit = createFakeAudit()
  const repo = createFakeRepository()
  const service = createPatientAppointmentService({
    repository: repo,
    auditService: audit,
    now: () => FIXED_NOW_MS,
  })

  const appointment = await service.createAppointment({
    patientId: '7',
    doctorId: '42',
    scheduledDate: '2026-12-01',
    scheduledTime: '09:30', // exactly 1 hour notice from 08:30
    visitType: 'first_visit',
    consultationMode: 'in_person',
    reason: 'Annual checkup',
    ip: '127.0.0.1',
  })

  assert.equal(appointment.status, 'pending')
  assert.equal(appointment.patientId, '7')
  assert.equal(appointment.doctorId, '42')
  assert.equal(appointment.durationMinutes, 30)
  assert.equal(audit.events.length, 1)
  assert.equal(audit.events[0].event.eventType, 'appointment_requested')
  assert.equal(audit.events[0].event.userId, '7')
  assert.deepEqual(audit.events[0].options, { queryable: { fakeClient: true } })
})

await test('createAppointment maps repository conflict, duplicate, unavailable doctor, and invalid schedule errors cleanly', async () => {
  for (const [status, expectedHttp] of [
    ['doctor_unavailable', 404],
    ['invalid_specialty', 400],
    ['slot_outside_schedule', 400],
    ['duplicate_booking', 409],
    ['slot_conflict', 409],
  ]) {
    const service = createPatientAppointmentService({
      repository: createFakeRepository({ createOutcome: { status } }),
      now: () => FIXED_NOW_MS,
    })

    await assert.rejects(
      () => service.createAppointment({
        patientId: '7',
        doctorId: '42',
        scheduledDate: '2026-12-01',
        scheduledTime: '10:00',
        reason: 'Follow-up',
      }),
      err => err instanceof PatientAppointmentError && err.status === expectedHttp
    )
  }
})
