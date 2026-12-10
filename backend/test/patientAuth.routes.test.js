import test from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import createApp from '../src/app.js'
import { createAuthMiddleware } from '../src/auth/authMiddleware.js'
import { hashToken } from '../src/auth/secureTokens.js'
import { createSessionService } from '../src/auth/sessionService.js'
import { VerificationEmailDeliveryError } from '../src/auth/patientRegistrationService.js'
import { createPatientAuthRateLimiters } from '../src/middleware/requestRateLimiter.js'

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

function createAuthDependencies(overrides = {}) {
  const patientAuthService = {
    async login() { return { user: { id: '1', email: 'patient@example.test', name: 'Care Patient', role: 'PATIENT', emailVerifiedAt: new Date() } } },
    async getSessionUser() { return { id: '1', email: 'patient@example.test', name: 'Care Patient', role: 'PATIENT', emailVerifiedAt: new Date() } },
    async logout() {},
    ...overrides.patientAuthService,
  }
  const authMiddleware = {
    authenticate(_req, _res, next) { next() },
    requireRole() { return (_req, _res, next) => next() },
    ...overrides.authMiddleware,
  }
  return { patientAuthService, authMiddleware }
}

test('public registration route forwards only patient fields and returns a generic response', async () => {
  let forwarded
  const registrationService = {
    async registerPatient(input) {
      forwarded = input
      return { message: 'If this address can be registered, Carepoint will send verification instructions.' }
    },
    async verifyEmail() { return false },
    async resendVerification() { return { message: 'If this address can be registered, Carepoint will send verification instructions.' } },
  }
  const app = createApp({
    pool: { async query() { throw new Error('database should not be queried by this route test') } },
    patientRegistrationService: registrationService,
    ...createAuthDependencies(),
  })
  await withApp(app, async (baseUrl) => {
    const response = await fetch(`${baseUrl}/api/auth/register`, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ fullName: 'Ada Lovelace', email: 'ada@example.test', password: 'StrongPass9!', role: 'super_admin' }),
    })
    assert.equal(response.status, 202)
    assert.match((await response.json()).message, /If this address can be registered/)
  })
  assert.deepEqual(forwarded, {
    fullName: 'Ada Lovelace', email: 'ada@example.test', password: 'StrongPass9!',
    phone: undefined, dateOfBirth: undefined, gender: undefined, address: undefined,
  })
})

test('verification route distinguishes invalid details with a generic 400 response', async () => {
  let received
  const registrationService = {
    async registerPatient() {},
    async verifyEmail(input) { received = input; return false },
    async resendVerification() { return { message: 'If this address can be registered, Carepoint will send verification instructions.' } },
  }
  const app = createApp({
    pool: { async query() {} },
    patientRegistrationService: registrationService,
    ...createAuthDependencies(),
  })
  await withApp(app, async (baseUrl) => {
    const response = await fetch(`${baseUrl}/api/auth/verify-email`, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: 'unknown@example.test', code: '000000' }),
    })
    assert.equal(response.status, 400)
    assert.match((await response.json()).error, /invalid, expired, or no longer usable/)
  })
  assert.deepEqual(received, { email: 'unknown@example.test', code: '000000' })
})

test('registration email delivery failure does not reveal whether an account exists', async () => {
  const app = createApp({
    pool: { async query() {} },
    patientRegistrationService: {
      async registerPatient() { throw new VerificationEmailDeliveryError() },
      async verifyEmail() { return false },
      async resendVerification() { return { message: 'If this address can be registered, Carepoint will send verification instructions.' } },
    },
    ...createAuthDependencies(),
  })
  await withApp(app, async (baseUrl) => {
    const response = await fetch(`${baseUrl}/api/auth/register`, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ fullName: 'Ada Lovelace', email: 'ada@example.test', password: 'StrongPass9!' }),
    })
    assert.equal(response.status, 202)
    assert.deepEqual(await response.json(), {
      message: 'If this address can be registered, Carepoint will send verification instructions.',
    })
  })
})

test('resend email delivery failure returns the same generic response', async () => {
  const app = createApp({
    pool: { async query() {} },
    patientRegistrationService: {
      async registerPatient() {},
      async verifyEmail() { return false },
      async resendVerification() { throw new VerificationEmailDeliveryError() },
    },
    ...createAuthDependencies(),
  })
  await withApp(app, async (baseUrl) => {
    const response = await fetch(`${baseUrl}/api/auth/resend-verification`, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: 'patient@example.test' }),
    })
    assert.equal(response.status, 202)
    assert.deepEqual(await response.json(), {
      message: 'If this address can be registered, Carepoint will send verification instructions.',
    })
  })
})

test('registration, verification, and resend routes return 429 when their IP limits are exceeded', async () => {
  const calls = { register: 0, verify: 0, resend: 0 }
  const registrationService = {
    async registerPatient() { calls.register += 1; return { message: 'generic' } },
    async verifyEmail() { calls.verify += 1; return false },
    async resendVerification() { calls.resend += 1; return { message: 'generic' } },
  }
  const rateLimiters = createPatientAuthRateLimiters({
    policies: {
      registration: { windowMs: 60_000, ipLimit: 1, emailLimit: null },
      login: { windowMs: 60_000, ipLimit: 1, emailLimit: null },
      verification: { windowMs: 60_000, ipLimit: 1, emailLimit: null },
      resend: { windowMs: 60_000, ipLimit: 1, emailLimit: null },
    },
  })
  const app = createApp({
    pool: { async query() {} },
    patientRegistrationService: registrationService,
    ...createAuthDependencies(),
    patientAuthRateLimiters: rateLimiters,
  })
  await withApp(app, async (baseUrl) => {
    const requests = [
      ['/api/auth/register', { email: 'patient@example.test' }],
      ['/api/auth/verify-email', { email: 'patient@example.test', code: '123456' }],
      ['/api/auth/resend-verification', { email: 'patient@example.test' }],
    ]
    for (const [path, body] of requests) {
      const send = () => fetch(`${baseUrl}${path}`, {
        method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body),
      })
      assert.notEqual((await send()).status, 429)
      const blocked = await send()
      assert.equal(blocked.status, 429)
      assert.match(blocked.headers.get('retry-after'), /^\d+$/)
      assert.deepEqual(await blocked.json(), { error: 'Too many requests. Please try again later.' })
    }
  })
  assert.deepEqual(calls, { register: 1, verify: 1, resend: 1 })
})

test('patient login is rate limited before the authentication service runs', async () => {
  let loginCalls = 0
  const rateLimiters = createPatientAuthRateLimiters({
    policies: { login: { windowMs: 60_000, ipLimit: 1, emailLimit: null } },
  })
  const app = createApp({
    pool: { async query() {} },
    patientRegistrationService: {
      async registerPatient() {}, async verifyEmail() { return false }, async resendVerification() {},
    },
    ...createAuthDependencies({ patientAuthService: {
      async login() { loginCalls += 1; return { user: { role: 'PATIENT' } } },
    } }),
    patientAuthRateLimiters: rateLimiters,
  })
  await withApp(app, async (baseUrl) => {
    const send = () => fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: 'patient@example.test', password: 'secret' }),
    })
    assert.equal((await send()).status, 200)
    const blocked = await send()
    assert.equal(blocked.status, 429)
    assert.match(blocked.headers.get('retry-after'), /^\d+$/)
  })
  assert.equal(loginCalls, 1)
})

test('successful verification returns a verified result and login/session/logout use injected auth services', async () => {
  const calls = []
  const registrationService = {
    async registerPatient() {},
    async verifyEmail(input) { calls.push(['verify', input]); return true },
    async resendVerification() {},
  }
  const dependencies = createAuthDependencies({
    patientAuthService: {
      async login(input) { calls.push(['login', input]); return { user: { role: 'PATIENT', emailVerifiedAt: new Date() } } },
      async getSessionUser(id) { calls.push(['session', id]); return { role: 'PATIENT', emailVerifiedAt: new Date() } },
      async logout(token) { calls.push(['logout', token]) },
    },
    authMiddleware: {
      authenticate(req, _res, next) { req.auth = { userId: '22' }; next() },
    },
  })
  const app = createApp({
    pool: { async query() {} }, patientRegistrationService: registrationService, ...dependencies,
  })

  await withApp(app, async (baseUrl) => {
    const verified = await fetch(`${baseUrl}/api/auth/verify-email`, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: 'patient@example.test', code: '123456' }),
    })
    assert.equal(verified.status, 200)
    assert.deepEqual(await verified.json(), { verified: true, message: 'Your email is verified. Sign in to access your Carepoint account.' })

    const login = await fetch(`${baseUrl}/api/auth/login`, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: 'patient@example.test', password: 'secret', rememberMe: true }),
    })
    assert.equal(login.status, 200)
    assert.equal(calls.find(call => call[0] === 'login')[1].rememberMe, true)

    const session = await fetch(`${baseUrl}/api/auth/session`)
    assert.equal(session.status, 200)
    assert.equal(calls.find(call => call[0] === 'session')[1], '22')

    const logout = await fetch(`${baseUrl}/api/auth/logout`, {
      method: 'POST', headers: { cookie: 'carepoint_session=session-secret; carepoint_session_csrf=csrf-secret', 'x-csrf-token': 'csrf-secret' },
    })
    assert.equal(logout.status, 204)
    assert.equal(calls.find(call => call[0] === 'logout')[1], 'session-secret')
  })
})

test('session hydration returns a safe Admin identity only through the protected admin branch', async () => {
  const calls = []
  const adminAuthService = {
    async login() {},
    async verifyTwoFactor() {},
    async resendTwoFactor() {},
    async getSessionUser(id, options) {
      calls.push([id, options])
      return {
        id: '9',
        email: 'admin@example.test',
        name: 'Ada Admin',
        role: 'ADMIN',
        emailVerifiedAt: null,
        twoFactorVerified: true,
      }
    },
  }
  const app = createApp({
    pool: { async query() { throw new Error('database should not be queried by this route test') } },
    patientRegistrationService: {
      async registerPatient() {}, async verifyEmail() { return false }, async resendVerification() {},
    },
    patientAuthService: {
      async login() {},
      async getSessionUser() { throw new Error('patient session branch must not run for an admin') },
      async logout() {},
    },
    adminAuthService,
    authMiddleware: {
      authenticate(req, _res, next) { req.auth = { userId: '9', role: 'admin' }; next() },
      requireRole() { return (_req, _res, next) => next() },
    },
  })
  await withApp(app, async (baseUrl) => {
    const response = await fetch(`${baseUrl}/api/auth/session`)
    assert.equal(response.status, 200)
    assert.deepEqual(await response.json(), {
      user: {
        id: '9',
        email: 'admin@example.test',
        name: 'Ada Admin',
        role: 'ADMIN',
        emailVerifiedAt: null,
        twoFactorVerified: true,
      },
    })
  })
  assert.deepEqual(calls, [['9', { twoFactorVerified: true }]])
})

test('session hydration returns the safe Doctor identity through its dedicated branch', async () => {
  const calls = []
  const doctorAuthService = {
    async login() {},
    async getSessionUser(id) {
      calls.push(id)
      return {
        id: '42',
        email: 'doctor@example.test',
        name: 'Ada Lovelace',
        role: 'DOCTOR',
        emailVerifiedAt: new Date('2032-01-02T03:04:05.000Z'),
      }
    },
  }
  const app = createApp({
    pool: { async query() { throw new Error('database should not be queried by this route test') } },
    patientRegistrationService: {
      async registerPatient() {}, async verifyEmail() { return false }, async resendVerification() {},
    },
    ...createAuthDependencies({
      patientAuthService: {
        async getSessionUser() { throw new Error('patient identity branch must not run for a Doctor') },
      },
      authMiddleware: {
        authenticate(req, _res, next) { req.auth = { userId: '42', role: 'doctor' }; next() },
        requireRole(...roles) {
          assert.deepEqual(roles, ['patient', 'doctor', 'admin', 'super_admin'])
          return (_req, _res, next) => next()
        },
      },
    }),
    doctorAuthService,
  })

  await withApp(app, async baseUrl => {
    const response = await fetch(`${baseUrl}/api/auth/session`)
    assert.equal(response.status, 200)
    assert.deepEqual(await response.json(), {
      user: {
        id: '42',
        email: 'doctor@example.test',
        name: 'Ada Lovelace',
        role: 'DOCTOR',
        emailVerifiedAt: '2032-01-02T03:04:05.000Z',
      },
    })
  })
  assert.deepEqual(calls, ['42'])
})

test('session endpoint rejects missing, expired, and revoked Doctor sessions', async () => {
  const now = new Date()
  const sessionRecords = new Map([
    ['expired-token', {
      id: 's-expired', user_id: '42', role: 'doctor', status: 'active',
      email_verified_at: now, expires_at: new Date(now.getTime() - 1), revoked_at: null,
    }],
    ['revoked-token', {
      id: 's-revoked', user_id: '42', role: 'doctor', status: 'active',
      email_verified_at: now, expires_at: new Date(now.getTime() + 60_000), revoked_at: now,
    }],
  ])
  const repository = {
    async findSessionByTokenHash(tokenHash) {
      for (const [token, record] of sessionRecords) {
        if (hashToken(token) === tokenHash) return record
      }
      return null
    },
    async insertSession() { throw new Error('session insertion is not expected') },
    async revokeSession() { throw new Error('session revocation is not expected') },
  }
  const sessionService = createSessionService({ repository })
  const doctorAuthService = {
    async login() {},
    async getSessionUser() {
      return {
        id: '42', email: 'doctor@example.test', name: 'Ada Lovelace',
        role: 'DOCTOR', emailVerifiedAt: now,
      }
    },
  }
  const app = createApp({
    pool: { async query() {} },
    patientRegistrationService: {
      async registerPatient() {}, async verifyEmail() { return false }, async resendVerification() {},
    },
    ...createAuthDependencies({
      authMiddleware: createAuthMiddleware({ sessionService }),
    }),
    doctorAuthService,
  })

  await withApp(app, async baseUrl => {
    for (const cookie of [null, 'carepoint_session=expired-token', 'carepoint_session=revoked-token']) {
      const response = await fetch(`${baseUrl}/api/auth/session`, {
        headers: cookie ? { cookie } : {},
      })
      assert.equal(response.status, 401)
      assert.deepEqual(await response.json(), { error: 'Authentication required.' })
    }
  })
})

test('Super Admin session hydration still requires and reports 2FA evidence', async () => {
  const calls = []
  const adminAuthService = {
    async login() {},
    async verifyTwoFactor() {},
    async resendTwoFactor() {},
    async getSessionUser(id, options) {
      calls.push([id, options])
      return {
        id: '10',
        email: 'root@example.test',
        name: 'Carepoint Super Admin',
        role: 'SUPER_ADMIN',
        emailVerifiedAt: null,
        twoFactorVerified: true,
      }
    },
  }
  const app = createApp({
    pool: { async query() {} },
    patientRegistrationService: {
      async registerPatient() {}, async verifyEmail() { return false }, async resendVerification() {},
    },
    ...createAuthDependencies({
      authMiddleware: {
        authenticate(req, _res, next) {
          req.auth = { userId: '10', role: 'super_admin', twoFactorAt: new Date() }
          next()
        },
        requireRole() { return (_req, _res, next) => next() },
      },
    }),
    adminAuthService,
  })

  await withApp(app, async baseUrl => {
    const response = await fetch(`${baseUrl}/api/auth/session`)
    assert.equal(response.status, 200)
    assert.equal((await response.json()).user.role, 'SUPER_ADMIN')
  })
  assert.deepEqual(calls, [['10', { twoFactorVerified: true }]])
})

test('an admin session is rejected when the admin identity service is unavailable', async () => {
  const app = createApp({
    pool: { async query() { throw new Error('database should not be queried by this route test') } },
    patientRegistrationService: {
      async registerPatient() {}, async verifyEmail() { return false }, async resendVerification() {},
    },
    patientAuthService: {
      async login() {},
      async getSessionUser() { throw new Error('patient session branch must not run for an admin') },
      async logout() {},
    },
    authMiddleware: {
      authenticate(req, _res, next) { req.auth = { userId: '9', role: 'admin' }; next() },
      requireRole() { return (_req, _res, next) => next() },
    },
  })
  await withApp(app, async (baseUrl) => {
    const response = await fetch(`${baseUrl}/api/auth/session`)
    assert.equal(response.status, 401)
    assert.deepEqual(await response.json(), { error: 'Authentication required.' })
  })
})

test('verification route maps expired and attempt-limit service results to actionable generic responses', async () => {
  let result = { status: 'expired' }
  const app = createApp({
    pool: { async query() {} },
    patientRegistrationService: {
      async registerPatient() {},
      async verifyEmail() { return false },
      async verifyEmailResult() { return result },
      async resendVerification() {},
    },
    ...createAuthDependencies(),
  })
  await withApp(app, async (baseUrl) => {
    const send = () => fetch(`${baseUrl}/api/auth/verify-email`, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ email: 'patient@example.test', code: '123456' }),
    })
    const expired = await send()
    assert.equal(expired.status, 400)
    assert.equal((await expired.json()).code, 'verification_expired')

    result = { status: 'attempt_limit' }
    const limited = await send()
    assert.equal(limited.status, 400)
    assert.equal((await limited.json()).code, 'verification_attempt_limit')
  })
})

test('logout accepts every signed-in role through the real middleware and service contract', async () => {
  // Real middleware: CSRF validation and the role gate must pass for a doctor
  // and an admin session exactly as they do for patients.
  const logoutCalls = []
  const futureExpiry = new Date(Date.now() + 60 * 60 * 1000)
  const sessions = {
    'doctor-token': { id: 's-doctor', userId: 'u-doctor', role: 'doctor', status: 'active', emailVerifiedAt: new Date(), twoFactorAt: null, expiresAt: futureExpiry },
    'admin-token': { id: 's-admin', userId: 'u-admin', role: 'admin', status: 'active', emailVerifiedAt: null, twoFactorAt: new Date(), expiresAt: futureExpiry },
  }
  const app = createApp({
    pool: { async query() { throw new Error('database should not be queried by this route test') } },
    patientRegistrationService: {
      async registerPatient() {}, async verifyEmail() { return false }, async resendVerification() {},
    },
    ...createAuthDependencies({
      patientAuthService: {
        async logout(sessionToken) { logoutCalls.push(sessionToken) },
      },
      authMiddleware: createAuthMiddleware({
        sessionService: {
          async getSession(token) { return sessions[token] ?? null },
          async validateCsrfToken(token, csrfToken) {
            return sessions[token] !== undefined && csrfToken === 'csrf-' + token.split('-')[0]
          },
        },
        cookieName: 'carepoint_session',
      }),
    }),
  })
  await withApp(app, async (baseUrl) => {
    const logout = token => fetch(`${baseUrl}/api/auth/logout`, {
      method: 'POST',
      headers: { cookie: `carepoint_session=${token}`, 'x-csrf-token': `csrf-${token.split('-')[0]}` },
    })
    const doctor = await logout('doctor-token')
    assert.equal(doctor.status, 204)
    const admin = await logout('admin-token')
    assert.equal(admin.status, 204)

    // A missing or wrong CSRF token still fails closed for any role.
    const rejected = await fetch(`${baseUrl}/api/auth/logout`, {
      method: 'POST', headers: { cookie: 'carepoint_session=doctor-token', 'x-csrf-token': 'not-valid' },
    })
    assert.equal(rejected.status, 403)
  })
  assert.deepEqual(logoutCalls, ['doctor-token', 'admin-token'])
})
