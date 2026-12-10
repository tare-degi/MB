import test from 'node:test'
import assert from 'node:assert/strict'
import { insertPendingAppointmentOnClient } from '../sharedAppointmentWriter.js'
import { createPatientAppointmentRepository } from '../patientAppointmentRepository.js'

function createMockClient({
  users = [
    { id: '7', role: 'patient', status: 'active' },
    { id: '42', role: 'doctor', status: 'active' },
  ],
  doctorProfiles = [{ doctor_profile_id: '100' }],
  specialties = [{ specialty_id: '5' }],
  dateWindows = [{ start_time: '09:00:00', end_time: '12:00:00' }],
  duplicates = [],
  offers = [],
  offerSlots = [],
  insertError = null,
} = {}) {
  const queries = []
  return {
    queries,
    async query(sql, params = []) {
      queries.push({ sql, params })
      if (sql.includes('FROM users')) {
        return { rows: users }
      }
      if (sql.includes('FROM doctor_profiles')) {
        return { rows: doctorProfiles }
      }
      if (sql.includes('FROM doctor_specialties')) {
        return { rows: specialties }
      }
      if (sql.includes('FROM doctor_date_availabilities')) {
        return { rows: dateWindows }
      }
      if (sql.includes('FROM appointment_offers')) {
        return { rows: offers }
      }
      if (sql.includes('FROM appointment_offer_slots')) {
        return { rows: offerSlots }
      }
      if (sql.includes('FROM appointments') && sql.includes("status IN ('pending', 'confirmed')")) {
        return { rows: duplicates }
      }
      if (sql.includes('INSERT INTO appointments')) {
        if (insertError) throw insertError
        return {
          rows: [{
            id: '501',
            patient_id: params[0],
            doctor_id: params[1],
            specialty_id: params[2],
            scheduled_date: params[3],
            scheduled_time: params[4],
            duration_minutes: params[5],
            visit_type: params[6],
            consultation_mode: params[7],
            reason: params[8],
            status: 'pending',
            reference: params[9],
            offer_id: params[10] ?? null,
            offer_slot_id: params[11] ?? null,
            rescheduled_from_appointment_id: params[12] ?? null,
            created_at: new Date('2026-12-01T07:00:00.000Z'),
          }],
        }
      }
      return { rows: [] }
    },
  }
}

function createMockPool(client) {
  const txEvents = []
  return {
    txEvents,
    async query() {
      throw new Error('Unexpected pool.query() outside transaction')
    },
    async connect() {
      txEvents.push('connect')
      return {
        async query(sql, params) {
          if (sql === 'BEGIN' || sql === 'COMMIT' || sql === 'ROLLBACK') {
            txEvents.push(sql)
            return { rows: [] }
          }
          return client.query(sql, params)
        },
        release() {
          txEvents.push('release')
        },
      }
    },
  }
}

const BASE_ARGS = {
  patientId: '7',
  doctorId: '42',
  specialtyId: '5',
  scheduledDate: '2026-12-01',
  scheduledTime: '10:00',
  visitType: 'first_visit',
  consultationMode: 'in_person',
  reason: 'Checkup',
}

await test('insertPendingAppointmentOnClient uses supplied client, locks users before dp, and executes afterCreate on same client', async () => {
  const client = createMockClient()
  let afterCreateClient = null
  let afterCreateAppt = null

  const outcome = await insertPendingAppointmentOnClient(client, {
    ...BASE_ARGS,
    requireDateAvailability: true,
    afterCreate: async (appt, txClient) => {
      afterCreateAppt = appt
      afterCreateClient = txClient
    },
  })

  assert.equal(outcome.status, 'created')
  assert.equal(outcome.appointment.id, '501')
  assert.equal(outcome.appointment.status, 'pending')
  assert.equal(afterCreateClient, client)
  assert.equal(afterCreateAppt.id, '501')

  const userLockIdx = client.queries.findIndex(q => q.sql.includes('FROM users') && q.sql.includes('FOR SHARE'))
  const dpLockIdx = client.queries.findIndex(q => q.sql.includes('FROM doctor_profiles') && q.sql.includes('FOR SHARE'))
  assert.ok(userLockIdx >= 0 && dpLockIdx > userLockIdx)
})

await test('insertPendingAppointmentOnClient rejects ineligible patient, unavailable doctor, invalid specialty, and duplicate booking', async () => {
  const badPatient = await insertPendingAppointmentOnClient(
    createMockClient({ users: [{ id: '7', role: 'patient', status: 'inactive' }, { id: '42', role: 'doctor', status: 'active' }] }),
    BASE_ARGS
  )
  assert.equal(badPatient.status, 'patient_ineligible')

  const badDoctor = await insertPendingAppointmentOnClient(
    createMockClient({ doctorProfiles: [] }),
    BASE_ARGS
  )
  assert.equal(badDoctor.status, 'doctor_unavailable')

  const badSpec = await insertPendingAppointmentOnClient(
    createMockClient({ specialties: [] }),
    BASE_ARGS
  )
  assert.equal(badSpec.status, 'invalid_specialty')

  const dup = await insertPendingAppointmentOnClient(
    createMockClient({ duplicates: [{ id: '99' }] }),
    BASE_ARGS
  )
  assert.equal(dup.status, 'duplicate_booking')
})

await test('insertPendingAppointmentOnClient maps 23P01 to slot_conflict and 23505 offer-slot index to slot_already_booked without calling afterCreate', async () => {
  let called = false
  const overlapErr = Object.assign(new Error('overlap'), { code: '23P01', constraint: 'appointments_no_overlap' })
  const overlapOutcome = await insertPendingAppointmentOnClient(
    createMockClient({ insertError: overlapErr }),
    { ...BASE_ARGS, afterCreate: async () => { called = true } }
  )
  assert.equal(overlapOutcome.status, 'slot_conflict')
  assert.equal(called, false)

  const slotDupErr = Object.assign(new Error('dup slot'), {
    code: '23505',
    constraint: 'appointments_one_original_per_offer_slot_idx',
  })
  const slotDupOutcome = await insertPendingAppointmentOnClient(
    createMockClient({ insertError: slotDupErr }),
    { ...BASE_ARGS, afterCreate: async () => { called = true } }
  )
  assert.equal(slotDupOutcome.status, 'slot_already_booked')
  assert.equal(called, false)
})

await test('insertPendingAppointmentOnClient validates offer pairing and skips doctor_date_availabilities for offer bookings', async () => {
  await assert.rejects(
    () => insertPendingAppointmentOnClient(createMockClient(), { ...BASE_ARGS, offerId: '10' }),
    TypeError
  )
  await assert.rejects(
    () => insertPendingAppointmentOnClient(createMockClient(), {
      ...BASE_ARGS,
      offerId: '10',
      offerSlotId: '20',
      requireDateAvailability: true,
    }),
    TypeError
  )

  const client = createMockClient({
    dateWindows: [],
    offers: [{ id: '10', doctor_id: '42', patient_id: '7', status: 'published', expires_at: null }],
    offerSlots: [{ id: '20', status: 'available', scheduled_date: '2026-12-01', scheduled_time: '10:00:00', duration_minutes: 30 }],
  })
  const outcome = await insertPendingAppointmentOnClient(client, {
    ...BASE_ARGS,
    offerId: '10',
    offerSlotId: '20',
    requireDateAvailability: false,
  })
  assert.equal(outcome.status, 'created')
  assert.equal(outcome.appointment.offerId, '10')
  assert.equal(outcome.appointment.offerSlotId, '20')
  assert.equal(client.queries.some(q => q.sql.includes('doctor_date_availabilities')), false)
})

await test('patientAppointmentRepository.createAppointment delegates to shared writer and rolls back when afterCreate fails', async () => {
  const client = createMockClient()
  const pool = createMockPool(client)
  const repo = createPatientAppointmentRepository({ pool })

  const created = await repo.createAppointment({
    ...BASE_ARGS,
    afterCreate: async (appt, txClient) => {
      assert.equal(appt.id, '501')
      assert.equal(typeof txClient.query, 'function')
    },
  })
  assert.equal(created.status, 'created')
  assert.deepEqual(pool.txEvents, ['connect', 'BEGIN', 'COMMIT', 'release'])

  const clientFail = createMockClient()
  const poolFail = createMockPool(clientFail)
  const repoFail = createPatientAppointmentRepository({ pool: poolFail })

  await assert.rejects(
    () => repoFail.createAppointment({
      ...BASE_ARGS,
      afterCreate: async () => {
        throw new Error('audit insert failed')
      },
    }),
    /audit insert failed/
  )
  assert.deepEqual(poolFail.txEvents, ['connect', 'BEGIN', 'ROLLBACK', 'release'])
})
