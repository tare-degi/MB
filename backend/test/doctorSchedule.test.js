import test from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import createApp from '../src/app.js'
import { createAuthMiddleware } from '../src/auth/authMiddleware.js'
import { createDoctorScheduleRepository } from '../src/auth/doctorScheduleRepository.js'
import { createDoctorScheduleService } from '../src/auth/doctorScheduleService.js'

async function withApp(app, callback) {
  const server = createServer(app)
  await new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', resolve)
  })
  try {
    await callback(`http://127.0.0.1:${server.address().port}`)
  } finally {
    await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()))
  }
}

function weeklySchedule() {
  return Array.from({ length: 7 }, (_, index) => ({
    dayOfWeek: index + 1,
    isAvailable: index < 5,
    startTime: index < 5 ? '09:00' : null,
    endTime: index < 5 ? '17:00' : null,
  }))
}

function databaseScheduleRows() {
  return Array.from({ length: 7 }, (_, index) => ({
    profile_id: '501',
    day_of_week: index + 1,
    is_available: index < 2,
    start_time: index < 2 ? '09:30:00' : null,
    end_time: index < 2 ? '17:00:00' : null,
  }))
}

function createRouteHarness({ role = 'doctor', status = 'active', emailVerified = true, service } = {}) {
  const authMiddleware = createAuthMiddleware({
    sessionService: {
      async getSession(token) {
        if (token !== 'valid-session') return null
        return {
          id: 'session-1',
          userId: '77',
          role,
          status,
          emailVerifiedAt: emailVerified && (role === 'patient' || role === 'doctor') ? new Date() : null,
          twoFactorAt: role === 'admin' || role === 'super_admin' ? new Date() : null,
        }
      },
      async validateCsrfToken(token, csrf) {
        return token === 'valid-session' && csrf === 'valid-csrf'
      },
    },
  })
  const app = createApp({
    pool: { async query() { throw new Error('unrelated route must not query the database') } },
    doctorScheduleService: service ?? {
      async getOwnSchedule() { return weeklySchedule() },
      async updateOwnSchedule(_userId, schedule) { return schedule },
    },
    authMiddleware,
  })
  return app
}

function requestHeaders({ authenticated = true, csrf = false } = {}) {
  if (!authenticated) return {}
  return {
    cookie: 'carepoint_session=valid-session',
    ...(csrf ? { 'x-csrf-token': 'valid-csrf' } : {}),
  }
}

test('schedule repository returns all seven ISO weekdays and defaults missing rows to unavailable', async () => {
  const calls = []
  const repository = createDoctorScheduleRepository({
    pool: {
      async query(sql, values) {
        calls.push({ sql, values })
        return { rows: databaseScheduleRows() }
      },
      async connect() { throw new Error('schedule read must not open a transaction') },
    },
  })

  const rows = await repository.getOwnSchedule('9007199254740993')

  assert.deepEqual(calls[0].values, ['9007199254740993'])
  assert.match(calls[0].sql, /generate_series\(1, 7\)/)
  assert.match(calls[0].sql, /LEFT JOIN doctor_schedules/)
  assert.match(calls[0].sql, /u\.id = \$1/)
  assert.match(calls[0].sql, /u\.role = 'doctor'/)
  assert.match(calls[0].sql, /u\.status = 'active'/)
  assert.match(calls[0].sql, /u\.email_verified_at IS NOT NULL/)
  assert.deepEqual(rows[0], {
    dayOfWeek: 1,
    isAvailable: true,
    startTime: '09:30',
    endTime: '17:00',
  })
  assert.deepEqual(rows[6], {
    dayOfWeek: 7,
    isAvailable: false,
    startTime: null,
    endTime: null,
  })
  await assert.rejects(repository.getOwnSchedule('9223372036854775808'), /PostgreSQL BIGINT/)
  assert.equal(calls.length, 1)
})

test('schedule repository returns null when no eligible Doctor profile exists', async () => {
  const repository = createDoctorScheduleRepository({
    pool: {
      async query() { return { rows: [] } },
      async connect() { throw new Error('missing profile must not start a transaction') },
    },
  })
  assert.equal(await repository.getOwnSchedule('77'), null)
})

test('schedule service validates all seven unique weekdays and strict same-day times', async () => {
  const calls = []
  const service = createDoctorScheduleService({
    repository: {
      async getOwnSchedule() { return weeklySchedule() },
      async replaceOwnSchedule(userId, schedule) {
        calls.push({ userId, schedule })
        return schedule
      },
    },
  })
  const updated = await service.updateOwnSchedule('77', [...weeklySchedule()].reverse())
  assert.deepEqual(updated, weeklySchedule())
  assert.equal(calls[0].userId, '77')
  assert.deepEqual(calls[0].schedule, weeklySchedule())

  const invalidSchedules = [
    weeklySchedule().slice(1),
    [{ ...weeklySchedule()[0], dayOfWeek: 8 }, ...weeklySchedule().slice(1)],
    [weeklySchedule()[0], { ...weeklySchedule()[1], dayOfWeek: 1 }, ...weeklySchedule().slice(2)],
    [weeklySchedule()[0], { ...weeklySchedule()[1], unexpected: true }, ...weeklySchedule().slice(2)],
    [weeklySchedule()[0], { ...weeklySchedule()[1], startTime: '9:00' }, ...weeklySchedule().slice(2)],
    [weeklySchedule()[0], { ...weeklySchedule()[1], startTime: '24:00' }, ...weeklySchedule().slice(2)],
    [weeklySchedule()[0], { ...weeklySchedule()[1], endTime: '08:59' }, ...weeklySchedule().slice(2)],
    [weeklySchedule()[0], { ...weeklySchedule()[1], isAvailable: false }, ...weeklySchedule().slice(2)],
    [weeklySchedule()[0], { ...weeklySchedule()[1], isAvailable: false, startTime: null, endTime: null }, ...weeklySchedule().slice(2, 6)],
  ]
  for (const schedule of invalidSchedules) {
    await assert.rejects(service.updateOwnSchedule('77', schedule), { status: 400 })
  }
  assert.equal(calls.length, 1)
})

test('GET schedule requires Doctor session and derives ownership from the session', async () => {
  const requested = []
  const service = {
    async getOwnSchedule(userId) { requested.push(['get', userId]); return weeklySchedule() },
    async updateOwnSchedule(userId, schedule) { requested.push(['put', userId]); return schedule },
  }
  const app = createRouteHarness({ service })
  await withApp(app, async baseUrl => {
    const response = await fetch(`${baseUrl}/api/doctor/schedule?doctorId=88&userId=99`, {
      headers: requestHeaders(),
    })
    assert.equal(response.status, 200)
    const body = await response.json()
    assert.equal(body.schedule.length, 7)
    assert.deepEqual(body.schedule.map(day => day.dayOfWeek), [1, 2, 3, 4, 5, 6, 7])
  })
  assert.deepEqual(requested, [['get', '77']])
})

test('PUT schedule accepts a complete weekly schedule and ignores client-supplied ownership IDs', async () => {
  const requested = []
  const service = {
    async getOwnSchedule() { return weeklySchedule() },
    async updateOwnSchedule(userId, schedule) {
      requested.push({ userId, schedule })
      return schedule
    },
  }
  const app = createRouteHarness({ service })
  await withApp(app, async baseUrl => {
    const response = await fetch(`${baseUrl}/api/doctor/schedule`, {
      method: 'PUT',
      headers: { ...requestHeaders({ csrf: true }), 'content-type': 'application/json' },
      body: JSON.stringify({ schedule: weeklySchedule(), doctorId: '88' }),
    })
    assert.equal(response.status, 400)
    const success = await fetch(`${baseUrl}/api/doctor/schedule?doctorId=88`, {
      method: 'PUT',
      headers: { ...requestHeaders({ csrf: true }), 'content-type': 'application/json' },
      body: JSON.stringify({ schedule: weeklySchedule() }),
    })
    assert.equal(success.status, 200)
    assert.deepEqual((await success.json()).schedule, weeklySchedule())
  })
  assert.equal(requested.length, 1)
  assert.equal(requested[0].userId, '77')
})

test('PUT schedule rejects malformed envelopes and invalid weekday/time fields', async () => {
  let calls = 0
  const app = createRouteHarness({
    service: createDoctorScheduleService({
      repository: {
        async getOwnSchedule() { return weeklySchedule() },
        async replaceOwnSchedule(_userId, schedule) { calls += 1; return schedule },
      },
    }),
  })
  const invalidBodies = [
    [],
    {},
    { schedule: weeklySchedule(), extra: true },
    { schedule: [{ ...weeklySchedule()[0], dayOfWeek: 0 }, ...weeklySchedule().slice(1)] },
    { schedule: [{ ...weeklySchedule()[0], endTime: '08:00' }, ...weeklySchedule().slice(1)] },
    { schedule: [{ ...weeklySchedule()[0], startTime: '9:00' }, ...weeklySchedule().slice(1)] },
    { schedule: [weeklySchedule()[0], { ...weeklySchedule()[1], dayOfWeek: 1 }, ...weeklySchedule().slice(2)] },
  ]
  await withApp(app, async baseUrl => {
    for (const [index, body] of invalidBodies.entries()) {
      const response = await fetch(`${baseUrl}/api/doctor/schedule`, {
        method: 'PUT',
        headers: { ...requestHeaders({ csrf: true }), 'content-type': 'application/json' },
        body: JSON.stringify(body),
      })
      assert.equal(response.status, 400, `invalid body ${index}: ${JSON.stringify(body)}`)
    }
    const noCsrf = await fetch(`${baseUrl}/api/doctor/schedule`, {
      method: 'PUT',
      headers: { ...requestHeaders(), 'content-type': 'application/json' },
      body: JSON.stringify({ schedule: weeklySchedule() }),
    })
    assert.equal(noCsrf.status, 403)
  })
  assert.equal(calls, 0)
})

test('Doctor schedule routes reject missing, unverified, inactive, Patient, Admin, and Super Admin sessions', async () => {
  const cases = [
    { role: 'doctor', status: 'active', emailVerified: true, authenticated: false, expected: 401 },
    { role: 'doctor', status: 'active', emailVerified: false, expected: 401 },
    { role: 'doctor', status: 'inactive', emailVerified: true, expected: 401 },
    { role: 'patient', expected: 403 },
    { role: 'admin', expected: 403 },
    { role: 'super_admin', expected: 403 },
  ]
  for (const options of cases) {
    let calls = 0
    const app = createRouteHarness({
      ...options,
      service: {
        async getOwnSchedule() { calls += 1; return weeklySchedule() },
        async updateOwnSchedule() { calls += 1; return weeklySchedule() },
      },
    })
    await withApp(app, async baseUrl => {
      const response = await fetch(`${baseUrl}/api/doctor/schedule`, {
        headers: requestHeaders(options),
      })
      assert.equal(response.status, options.expected)
    })
    assert.equal(calls, 0)
  }
})

test('schedule transaction rolls back every earlier weekday update if a later update fails', async () => {
  const calls = []
  const state = []
  const client = {
    async query(sql, values = []) {
      const command = sql.trim().split(/\s+/)[0].toUpperCase()
      calls.push({ command, sql, values })
      if (command === 'BEGIN') {
        client.snapshot = [...state]
        return { rows: [] }
      }
      if (command === 'SELECT') return { rows: [{ profile_id: '501' }] }
      if (command === 'INSERT') {
        if (state.length === 2) throw new Error('simulated database failure')
        state.push(values)
        return { rows: [] }
      }
      if (command === 'ROLLBACK') {
        state.splice(0, state.length, ...client.snapshot)
        return { rows: [] }
      }
      return { rows: [] }
    },
    release() { calls.push({ command: 'RELEASE' }) },
  }
  const repository = createDoctorScheduleRepository({
    pool: {
      async query() { return { rows: [] } },
      async connect() { return client },
    },
  })

  await assert.rejects(repository.replaceOwnSchedule('77', weeklySchedule()), /simulated database failure/)
  assert.deepEqual(state, [])
  assert.deepEqual(calls.map(call => call.command), [
    'BEGIN', 'SELECT', 'INSERT', 'INSERT', 'INSERT', 'ROLLBACK', 'RELEASE',
  ])
  assert.deepEqual(calls[1].values, ['77'])
  assert.match(calls[1].sql, /u\.role = 'doctor'/)
  assert.match(calls[1].sql, /u\.email_verified_at IS NOT NULL/)
  assert.ok(calls.slice(2, 5).every(call => call.sql.includes('ON CONFLICT (doctor_id, day_of_week)')))
  assert.ok(calls.slice(2, 5).every(call => !/approval_status|directory_status/i.test(call.sql)))
})

test('pending Doctors may manage schedules without changing approval or directory state', async () => {
  const calls = []
  const client = {
    async query(sql, values = []) {
      calls.push({ sql, values })
      if (sql.trim() === 'BEGIN') return { rows: [] }
      if (/SELECT dp\.id/.test(sql)) return { rows: [{ profile_id: '501' }] }
      if (/INSERT INTO doctor_schedules/.test(sql)) return { rows: [] }
      return { rows: [] }
    },
    release() {},
  }
  const repository = createDoctorScheduleRepository({
    pool: {
      async query(sql, values) {
        calls.push({ sql, values })
        return { rows: databaseScheduleRows() }
      },
      async connect() { return client },
    },
  })
  const service = createDoctorScheduleService({ repository })
  const result = await service.updateOwnSchedule('77', weeklySchedule())

  assert.deepEqual(result, weeklySchedule())
  assert.ok(calls.every(call => !/UPDATE\s+doctor_profiles|approval_status|directory_status/i.test(call.sql)))
})
