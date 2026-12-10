import test from 'node:test'
import assert from 'node:assert/strict'
import { createPatientDataRepository } from '../src/auth/patientDataRepository.js'
import { createPatientDataService } from '../src/auth/patientDataService.js'
import { createServer } from 'node:http'
import createApp from '../src/app.js'

test('patient data repository parameterizes session identity and keeps BIGINT IDs as strings', async () => {
  const calls = []
  const pool = { async query(sql, values) { calls.push({ sql, values }); return { rows: [] } } }
  const repository = createPatientDataRepository({ pool })
  const maxId = '9223372036854775807'

  await repository.findPatientProfile(maxId)
  await repository.listPatientAppointments(maxId)
  assert.deepEqual(calls.map(call => call.values), [[maxId], [maxId]])
  assert.match(calls[0].sql, /u\.id = \$1/)
  assert.match(calls[0].sql, /u\.role = 'patient'/)
  assert.match(calls[0].sql, /u\.email_verified_at IS NOT NULL/)
  assert.match(calls[1].sql, /a\.patient_id = \$1/)
  assert.doesNotMatch(calls[1].sql, /patient_id\s*=\s*\d/)
  await assert.rejects(repository.listPatientAppointments('9223372036854775808'), /PostgreSQL BIGINT/)
  assert.equal(calls.length, 2)
})

test('patient data service returns only profile and appointment fields selected for that patient', async () => {
  const requested = []
  const repository = {
    async findPatientProfile(id) {
      requested.push(['profile', id])
      return { id, email: 'ada@example.test', first_name: 'Ada', last_name: 'Lovelace', password_hash: 'must-not-return', status: 'active', email_verified_at: new Date(), phone: null, date_of_birth: null, gender: null, address: null }
    },
    async listPatientAppointments(id) {
      requested.push(['appointments', id])
      return [{ id: '4', scheduled_date: '2031-04-05', scheduled_time: '09:30:00', duration_minutes: 30, visit_type: 'first_visit', consultation_mode: 'in_person', reason: 'Consultation', status: 'pending', reference: 'CP-4', created_at: new Date(), doctor_id: '9', doctor_title: 'Dr.', doctor_first_name: 'Grace', doctor_last_name: 'Hopper', doctor_practice_location: null, specialty: 'General Medicine', reviewed: false }]
    },
  }
  const service = createPatientDataService({ repository })
  const profile = await service.getProfile('9007199254740993')
  const appointments = await service.listAppointments('9007199254740993')

  assert.deepEqual(requested, [['profile', '9007199254740993'], ['appointments', '9007199254740993']])
  assert.equal(profile.fullName, 'Ada Lovelace')
  assert.equal('password_hash' in profile, false)
  assert.equal(appointments[0].doctor.name, 'Dr. Grace Hopper')
  assert.equal(appointments[0].reference, 'CP-4')
})

test('patient data service maps reviewed flag for appointments with and without reviews', async () => {
  const repository = {
    async findPatientProfile() { return null },
    async listPatientAppointments(id) {
      return [
        { id: '1', scheduled_date: '2031-04-05', scheduled_time: '09:30:00', duration_minutes: 30, visit_type: 'first_visit', consultation_mode: 'in_person', reason: 'Consultation', status: 'completed', reference: 'CP-1', created_at: new Date(), doctor_id: '9', doctor_title: 'Dr.', doctor_first_name: 'Grace', doctor_last_name: 'Hopper', doctor_practice_location: null, specialty: 'Cardiology', reviewed: true },
        { id: '2', scheduled_date: '2031-04-06', scheduled_time: '10:00:00', duration_minutes: 30, visit_type: 'first_visit', consultation_mode: 'in_person', reason: 'Follow-up', status: 'completed', reference: 'CP-2', created_at: new Date(), doctor_id: '9', doctor_title: 'Dr.', doctor_first_name: 'Grace', doctor_last_name: 'Hopper', doctor_practice_location: null, specialty: 'Cardiology', reviewed: false },
      ]
    },
  }
  const service = createPatientDataService({ repository })
  const appointments = await service.listAppointments('9007199254740993')

  assert.equal(appointments[0].id, '1')
  assert.equal(appointments[0].reviewed, true)
  assert.equal(appointments[1].id, '2')
  assert.equal(appointments[1].reviewed, false)
})

test('patient data repository SQL includes EXISTS subquery for doctor_reviews and does not duplicate rows', async () => {
  const calls = []
  const pool = { async query(sql, values) { calls.push({ sql, values }); return { rows: [] } } }
  const repository = createPatientDataRepository({ pool })

  await repository.listPatientAppointments('9007199254740993')
  assert.equal(calls.length, 1)
  assert.match(calls[0].sql, /doctor_reviews/)
  assert.match(calls[0].sql, /EXISTS/)
  assert.match(calls[0].sql, /AS reviewed/)
  assert.doesNotMatch(calls[0].sql, /doctor_reviews.*GROUP BY/)
})

test('patient data routes return reviewed flag for each appointment', async () => {
  const requested = []
  const middleware = {
    authenticate(req, _res, next) { req.auth = { userId: '77', role: 'patient' }; next() },
    requireRole(role) { return (req, _res, next) => role === req.auth.role ? next() : next(new Error('unexpected role')) },
  }
  const service = {
    async getProfile(id) { requested.push(['profile', id]); return { id, fullName: 'Ada Lovelace' } },
    async listAppointments(id) {
      requested.push(['appointments', id])
      return [{ id: '4', scheduled_date: '2031-04-05', scheduled_time: '09:30:00', duration_minutes: 30, visit_type: 'first_visit', consultation_mode: 'in_person', reason: 'Consultation', status: 'completed', reference: 'CP-4', created_at: new Date(), reviewed: true, doctor_id: '9', doctor_title: 'Dr.', doctor_first_name: 'Grace', doctor_last_name: 'Hopper', doctor_practice_location: null, specialty: 'General Medicine' }]
    },
  }
  const app = createApp({
    pool: { async query() {} },
    patientDataService: service,
    authMiddleware: middleware,
  })
  const server = createServer(app)
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  try {
    const baseUrl = `http://127.0.0.1:${server.address().port}`
    const appointments = await fetch(`${baseUrl}/api/patient/appointments?patientId=88`)
    assert.equal(appointments.status, 200)
    const body = await appointments.json()
    assert.equal(body.appointments[0].id, '4')
    assert.equal(body.appointments[0].reviewed, true)
  } finally {
    await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()))
  }
  assert.deepEqual(requested, [['appointments', '77']])
})

test('patient data routes require authenticated patient middleware and derive ownership from the session', async () => {
  const requested = []
  const middleware = {
    authenticate(req, _res, next) { req.auth = { userId: '77', role: 'patient' }; next() },
    requireRole(role) { return (req, _res, next) => role === req.auth.role ? next() : next(new Error('unexpected role')) },
  }
  const service = {
    async getProfile(id) { requested.push(['profile', id]); return { id, fullName: 'Ada Lovelace' } },
    async listAppointments(id) { requested.push(['appointments', id]); return [] },
  }
  const app = createApp({
    pool: { async query() {} },
    patientDataService: service,
    authMiddleware: middleware,
  })
  const server = createServer(app)
  await new Promise(resolve => server.listen(0, '127.0.0.1', resolve))
  try {
    const baseUrl = `http://127.0.0.1:${server.address().port}`
    const profile = await fetch(`${baseUrl}/api/patient/profile?userId=88`)
    assert.equal(profile.status, 200)
    assert.deepEqual((await profile.json()).profile, { id: '77', fullName: 'Ada Lovelace' })
    const appointments = await fetch(`${baseUrl}/api/patient/appointments?patientId=88`)
    assert.equal(appointments.status, 200)
    assert.deepEqual((await appointments.json()).appointments, [])
  } finally {
    await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()))
  }
  assert.deepEqual(requested, [['profile', '77'], ['appointments', '77']])
})
