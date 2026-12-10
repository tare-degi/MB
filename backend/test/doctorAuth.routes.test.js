import test from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import createApp from '../src/app.js'
import { createDoctorAuthService, DoctorLoginError } from '../src/auth/doctorAuthService.js'
import { createSessionService } from '../src/auth/sessionService.js'
import { createDoctorAuthRateLimiters } from '../src/middleware/requestRateLimiter.js'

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

function post(baseUrl, body) {
  return fetch(`${baseUrl}/api/doctor/auth/login`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  })
}

function appWith(doctorAuthService, rateLimiters = createDoctorAuthRateLimiters()) {
  return createApp({
    pool: { async query() { throw new Error('database should not be queried by this route test') } },
    doctorAuthService,
    doctorAuthRateLimiters: rateLimiters,
  })
}

test('Doctor login forwards only allowed fields and returns safe user data with shared cookies', async () => {
  const sessionRows = []
  const repository = {
    async findUserByEmail(email) {
      assert.equal(email, 'doctor@example.test')
      return {
        id: '42',
        email,
        password_hash: 'test-hash',
        first_name: 'Ada',
        last_name: 'Lovelace',
        role: 'doctor',
        status: 'active',
        email_verified_at: new Date('2032-01-02T03:04:05.000Z'),
      }
    },
    async findUserById() { return null },
    async insertSession(record) {
      sessionRows.push(record)
      return { id: String(sessionRows.length), user_id: record.userId }
    },
    async findSessionByTokenHash() { return null },
    async revokeSession() { return true },
  }
  const doctorAuthService = createDoctorAuthService({
    repository,
    sessionService: createSessionService({
      repository,
      config: { production: true },
    }),
    auditService: { async record() {} },
    passwordVerifier: async (_password, hash) => hash === 'test-hash',
    dummyPasswordHash: 'dummy-hash',
  })

  await withApp(appWith(doctorAuthService), async baseUrl => {
    const response = await post(baseUrl, {
      email: 'doctor@example.test',
      password: 'StrongPass9!',
      rememberMe: true,
    })
    assert.equal(response.status, 200)
    const cookies = response.headers.getSetCookie().join('; ')
    assert.match(cookies, /carepoint_session=/)
    assert.match(cookies, /carepoint_session_csrf=/)
    assert.match(cookies, /HttpOnly/)
    assert.match(cookies, /Secure/)
    const body = await response.text()
    assert.match(body, /"role":"DOCTOR"/)
    assert.equal(body.includes('StrongPass9!'), false)
    assert.equal(sessionRows.length, 1)
    assert.equal(sessionRows[0].userId, '42')
    assert.notEqual(sessionRows[0].tokenHash, response.headers.getSetCookie()[0].split('=')[1].split(';')[0])
  })
})

test('missing, malformed, empty, and unexpected login fields are rejected before service invocation', async () => {
  let calls = 0
  const app = appWith({ async login() { calls += 1; return { user: { role: 'DOCTOR' } } } })
  await withApp(app, async baseUrl => {
    for (const body of [
      {},
      { email: '', password: 'StrongPass9!' },
      { email: 'not-an-email', password: 'StrongPass9!' },
      { email: 'doctor@example.test', password: '' },
      { email: 'doctor@example.test', password: 'StrongPass9!', role: 'doctor' },
      { email: 'doctor@example.test', password: 'StrongPass9!', rememberMe: 'true' },
    ]) {
      const response = await post(baseUrl, body)
      assert.equal(response.status, 400)
      assert.deepEqual(await response.json(), { error: 'Provide a valid email address and password.' })
    }
  })
  assert.equal(calls, 0)
})

test('credential failures return the same generic response', async () => {
  const app = appWith({ async login() { throw new DoctorLoginError() } })
  await withApp(app, async baseUrl => {
    const response = await post(baseUrl, { email: 'doctor@example.test', password: 'wrong' })
    assert.equal(response.status, 401)
    assert.deepEqual(await response.json(), { error: 'Email or password is incorrect.' })
  })
})

test('Doctor login is rate limited before the authentication service runs', async () => {
  let calls = 0
  const rateLimiters = createDoctorAuthRateLimiters({
    policies: { login: { windowMs: 60_000, ipLimit: 1, emailLimit: null } },
  })
  const app = appWith({ async login() { calls += 1; return { user: { role: 'DOCTOR' } } } }, rateLimiters)
  await withApp(app, async baseUrl => {
    const send = () => post(baseUrl, { email: 'doctor@example.test', password: 'StrongPass9!' })
    assert.equal((await send()).status, 200)
    const blocked = await send()
    assert.equal(blocked.status, 429)
    assert.match(blocked.headers.get('retry-after'), /^\d+$/)
  })
  assert.equal(calls, 1)
})
