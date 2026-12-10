import test from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import createApp from '../src/app.js'
import { AdminLoginError } from '../src/auth/adminAuthService.js'
import { AdminTwoFactorDeliveryError } from '../src/auth/adminTwoFactorService.js'
import { createAdminAuthRateLimiters } from '../src/middleware/requestRateLimiter.js'

async function withApp(app, callback) {
  const server = createServer(app)
  await new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', resolve)
  })
  try {
    await callback(`http://127.0.0.1:${server.address().port}`)
  } finally {
    await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()))
  }
}

function adminUser() {
  return {
    id: '9',
    email: 'admin@example.test',
    name: 'Ada Admin',
    role: 'ADMIN',
    emailVerifiedAt: null,
    twoFactorVerified: true,
  }
}

function createAdminDependencies(overrides = {}) {
  const calls = []
  const adminAuthService = {
    async login(input) {
      calls.push(['login', input])
      if (overrides.login) return overrides.login(input)
      return {
        challenge: 'challenge-token',
        expiresAt: new Date('2032-01-01T10:10:00.000Z'),
        email: 'admin@example.test',
        role: 'ADMIN',
        codeLength: 6,
        message: 'Enter the verification code sent to your email.',
      }
    },
    async verifyTwoFactor(input) {
      calls.push(['verifyTwoFactor', input])
      if (overrides.verifyTwoFactor) return overrides.verifyTwoFactor(input)
      input.response.setHeader('Set-Cookie', 'carepoint_session=session; Path=/; HttpOnly')
      return { status: 'verified', user: adminUser() }
    },
    async resendTwoFactor(input) {
      calls.push(['resendTwoFactor', input])
      if (overrides.resendTwoFactor) return overrides.resendTwoFactor(input)
      return {
        status: 'sent',
        challenge: 'new-challenge-token',
        expiresAt: new Date('2032-01-01T10:20:00.000Z'),
        codeLength: 6,
      }
    },
    async getSessionUser() { return adminUser() },
  }
  return { adminAuthService, calls }
}

function createRateLimiters(policies = {}) {
  return createAdminAuthRateLimiters({
    policies: {
      login: { windowMs: 60_000, ipLimit: 100, emailLimit: 100 },
      twoFactor: { windowMs: 60_000, ipLimit: 100, emailLimit: null },
      resend: { windowMs: 60_000, ipLimit: 100, emailLimit: null },
      resendCooldown: { windowMs: 60_000, ipLimit: 100, emailLimit: null },
      ...policies,
    },
  })
}

function appWith(adminAuthService, rateLimiters = createRateLimiters()) {
  return createApp({
    pool: { async query() { throw new Error('database should not be queried by this route test') } },
    adminAuthService,
    adminAuthRateLimiters: rateLimiters,
  })
}

function post(baseUrl, path, body) {
  return fetch(`${baseUrl}${path}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(body),
  })
}

test('administrator password login returns only a 2FA challenge and never sets a session cookie', async () => {
  const { adminAuthService, calls } = createAdminDependencies()
  await withApp(appWith(adminAuthService), async (baseUrl) => {
    const response = await post(baseUrl, '/api/admin/auth/login', {
      email: ' ADMIN@example.test ',
      password: 'StrongPass9!',
      rememberMe: true,
    })
    assert.equal(response.status, 200)
    assert.equal(response.headers.get('set-cookie'), null)
    const body = await response.json()
    assert.equal(body.challenge, 'challenge-token')
    assert.equal(body.codeLength, 6)
    assert.equal('user' in body, false)
    assert.equal('code' in body, false)
    assert.equal(calls[0][0], 'login')
    assert.equal(calls[0][1].email, ' ADMIN@example.test ')
    assert.equal(calls[0][1].password, 'StrongPass9!')
    assert.equal(calls[0][1].rememberMe, undefined)
  })
})

test('invalid administrator credentials and delivery failures use generic responses', async () => {
  const invalid = createAdminDependencies({
    login() { throw new AdminLoginError() },
  })
  const delivery = createAdminDependencies({
    login() { throw new AdminTwoFactorDeliveryError() },
  })
  await withApp(appWith(invalid.adminAuthService), async (baseUrl) => {
    const response = await post(baseUrl, '/api/admin/auth/login', {
      email: 'admin@example.test', password: 'wrong',
    })
    assert.equal(response.status, 401)
    assert.deepEqual(await response.json(), { error: 'Email or password is incorrect.' })
    assert.equal(response.headers.get('set-cookie'), null)
  })
  await withApp(appWith(delivery.adminAuthService), async (baseUrl) => {
    const response = await post(baseUrl, '/api/admin/auth/login', {
      email: 'admin@example.test', password: 'StrongPass9!',
    })
    assert.equal(response.status, 503)
    assert.match((await response.json()).error, /could not send the verification code/)
  })
})

test('successful 2FA verification creates the session and returns only safe public user fields', async () => {
  const { adminAuthService, calls } = createAdminDependencies()
  await withApp(appWith(adminAuthService), async (baseUrl) => {
    const response = await post(baseUrl, '/api/admin/auth/verify-2fa', {
      challenge: 'challenge-token', code: '123456', rememberMe: true,
    })
    assert.equal(response.status, 200)
    assert.match(response.headers.get('set-cookie'), /carepoint_session=session/)
    assert.deepEqual(await response.json(), { user: adminUser() })
    assert.equal(calls[0][0], 'verifyTwoFactor')
    assert.equal(calls[0][1].challenge, 'challenge-token')
    assert.equal(calls[0][1].code, '123456')
    assert.equal(calls[0][1].rememberMe, true)
    assert.equal(typeof calls[0][1].response.setHeader, 'function')
  })
})

test('2FA verification failures map expired, attempt-limit, and invalid results to actionable responses', async () => {
  const results = [
    [{ status: 'expired' }, 400, 'admin_2fa_expired'],
    [{ status: 'attempt_limit' }, 400, 'admin_2fa_attempt_limit'],
    [{ status: 'invalid' }, 400, 'admin_2fa_invalid'],
  ]
  for (const [result, status, code] of results) {
    const { adminAuthService } = createAdminDependencies({ verifyTwoFactor() { return result } })
    await withApp(appWith(adminAuthService), async (baseUrl) => {
      const response = await post(baseUrl, '/api/admin/auth/verify-2fa', {
        challenge: 'challenge-token', code: '123456',
      })
      assert.equal(response.status, status)
      assert.equal(response.headers.get('set-cookie'), null)
      const body = await response.json()
      assert.equal(body.code, code)
      assert.equal(typeof body.error, 'string')
    })
  }
})

test('resend returns a new challenge, enforces cooldown, and reports delivery failure', async () => {
  const sent = createAdminDependencies()
  await withApp(appWith(sent.adminAuthService), async (baseUrl) => {
    const response = await post(baseUrl, '/api/admin/auth/resend-2fa', { challenge: 'challenge-token' })
    assert.equal(response.status, 202)
    const body = await response.json()
    assert.equal(body.challenge, 'new-challenge-token')
    assert.equal(body.codeLength, 6)
    assert.equal('code' in body, false)
  })

  const cooldown = createAdminDependencies({
    resendTwoFactor() { return { status: 'cooldown', retryAfterSeconds: 42 } },
  })
  await withApp(appWith(cooldown.adminAuthService), async (baseUrl) => {
    const response = await post(baseUrl, '/api/admin/auth/resend-2fa', { challenge: 'challenge-token' })
    assert.equal(response.status, 429)
    assert.equal(response.headers.get('retry-after'), '42')
    assert.equal((await response.json()).code, 'admin_2fa_resend_cooldown')
  })

  const delivery = createAdminDependencies({
    resendTwoFactor() { throw new AdminTwoFactorDeliveryError() },
  })
  await withApp(appWith(delivery.adminAuthService), async (baseUrl) => {
    const response = await post(baseUrl, '/api/admin/auth/resend-2fa', { challenge: 'challenge-token' })
    assert.equal(response.status, 503)
    assert.match((await response.json()).error, /could not send the verification code/)
  })
})

test('administrator login is rate limited before the authentication service runs', async () => {
  let loginCalls = 0
  const { adminAuthService } = createAdminDependencies({
    login() {
      loginCalls += 1
      return {
        challenge: 'challenge-token',
        expiresAt: new Date('2032-01-01T10:10:00.000Z'),
        email: 'admin@example.test',
        role: 'ADMIN',
        codeLength: 6,
        message: 'Enter the verification code sent to your email.',
      }
    },
  })
  const rateLimiters = createRateLimiters({
    login: { windowMs: 60_000, ipLimit: 1, emailLimit: null },
  })
  await withApp(appWith(adminAuthService, rateLimiters), async (baseUrl) => {
    const body = { email: 'admin@example.test', password: 'StrongPass9!' }
    assert.equal((await post(baseUrl, '/api/admin/auth/login', body)).status, 200)
    const blocked = await post(baseUrl, '/api/admin/auth/login', body)
    assert.equal(blocked.status, 429)
    assert.match(blocked.headers.get('retry-after'), /^\d+$/)
    assert.deepEqual(await blocked.json(), { error: 'Too many requests. Please try again later.' })
  })
  assert.equal(loginCalls, 1)
})

test('administrator auth routes reject malformed service results without leaking internals', async () => {
  const { adminAuthService } = createAdminDependencies({
    verifyTwoFactor() { return { status: 'unknown' } },
    resendTwoFactor() { return { status: 'unknown' } },
  })
  await withApp(appWith(adminAuthService), async (baseUrl) => {
    const verify = await post(baseUrl, '/api/admin/auth/verify-2fa', {
      challenge: 'challenge-token', code: '123456',
    })
    assert.equal(verify.status, 400)
    assert.equal((await verify.json()).code, 'admin_2fa_invalid')

    const resend = await post(baseUrl, '/api/admin/auth/resend-2fa', { challenge: 'challenge-token' })
    assert.equal(resend.status, 400)
    assert.equal((await resend.json()).code, 'admin_2fa_invalid')
  })
})
