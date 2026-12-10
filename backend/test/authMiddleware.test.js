import test from 'node:test'
import assert from 'node:assert/strict'
import { createAuthMiddleware } from '../src/auth/authMiddleware.js'

function responseStub() {
  return {
    statusCode: null,
    body: null,
    status(code) { this.statusCode = code; return this },
    json(body) { this.body = body; return this },
  }
}

function request({ token, csrfToken, method = 'GET' } = {}) {
  return {
    headers: {
      ...(token === undefined ? {} : { cookie: `carepoint_session=${token}` }),
      ...(csrfToken === undefined ? {} : { 'x-csrf-token': csrfToken }),
    },
    method,
  }
}

test('rejects missing session cookie with a generic response', async () => {
  const middleware = createAuthMiddleware({ sessionService: {
    async getSession() { throw new Error('must not be called') },
    async validateCsrfToken() { return true },
  } })
  const res = responseStub()
  let nextCalled = false
  await middleware.authenticate(request(), res, () => { nextCalled = true })
  assert.equal(res.statusCode, 401)
  assert.deepEqual(res.body, { error: 'Authentication required.' })
  assert.equal(nextCalled, false)
})

test('accepts trusted active account data and does not read client role or status', async () => {
  const middleware = createAuthMiddleware({ sessionService: {
    async getSession() {
      return { id: '2', userId: '88', role: 'patient', status: 'active', emailVerifiedAt: new Date(), twoFactorAt: null }
    },
    async validateCsrfToken() { return true },
  } })
  const req = request({ token: 'session-value' })
  req.body = { role: 'super_admin', status: 'active' }
  const res = responseStub()
  let nextCalled = false
  await middleware.authenticate(req, res, () => { nextCalled = true })
  assert.equal(nextCalled, true)
  assert.deepEqual(req.auth, { sessionId: '2', userId: '88', role: 'patient', status: 'active' })
})

test('rejects unverified patients and doctors plus inactive, suspended, pending, or deleted accounts', async (t) => {
  const scenarios = [
    { role: 'patient', status: 'active', emailVerifiedAt: null },
    { role: 'doctor', status: 'active', emailVerifiedAt: null },
    ...['inactive', 'suspended', 'pending', 'deleted'].map((status) => ({
      role: 'doctor', status, emailVerifiedAt: new Date(),
    })),
  ]
  for (const session of scenarios) {
    await t.test(`${session.role}/${session.status}`, async () => {
      const middleware = createAuthMiddleware({ sessionService: {
        async getSession() { return { id: '1', userId: '2', twoFactorAt: null, ...session } },
        async validateCsrfToken() { return true },
      } })
      const res = responseStub()
      await middleware.authenticate(request({ token: 'opaque' }), res, () => assert.fail('must reject'))
      assert.equal(res.statusCode, 401)
      assert.deepEqual(res.body, { error: 'Authentication required.' })
    })
  }
})

test('accepts a verified doctor account', async () => {
  const middleware = createAuthMiddleware({ sessionService: {
    async getSession() {
      return { id: '3', userId: '9', role: 'doctor', status: 'active', emailVerifiedAt: new Date() }
    },
    async validateCsrfToken() { return true },
  } })
  let nextCalled = false
  await middleware.authenticate(request({ token: 'opaque' }), responseStub(), () => { nextCalled = true })
  assert.equal(nextCalled, true)
})

test('requires database-backed 2FA state for Admin and Super Admin sessions', async (t) => {
  for (const role of ['admin', 'super_admin']) {
    await t.test(role, async () => {
      const middleware = createAuthMiddleware({ sessionService: {
        async getSession() { return { id: '1', userId: '2', role, status: 'active', twoFactorAt: null, emailVerifiedAt: new Date() } },
        async validateCsrfToken() { return true },
      } })
      const res = responseStub()
      await middleware.authenticate(request({ token: 'opaque' }), res, () => assert.fail('must reject'))
      assert.equal(res.statusCode, 401)
    })
  }
})

test('enforces exact role membership and keeps Admin distinct from Super Admin', async () => {
  const middleware = createAuthMiddleware({ sessionService: {
    async getSession() { return { id: '1', userId: '2', role: 'admin', status: 'active', twoFactorAt: new Date(), emailVerifiedAt: new Date() } },
    async validateCsrfToken() { return true },
  } })
  const req = { auth: { role: 'admin' } }
  const res = responseStub()
  let nextCalled = false
  middleware.requireRole('super_admin')(req, res, () => { nextCalled = true })
  assert.equal(res.statusCode, 403)
  assert.equal(nextCalled, false)
  middleware.requireRole('admin')(req, responseStub(), () => { nextCalled = true })
  assert.equal(nextCalled, true)
})

test('fails closed on repository lookup failure without exposing the error', async () => {
  const middleware = createAuthMiddleware({ sessionService: {
    async getSession() { throw new Error('database secret details') },
    async validateCsrfToken() { return true },
  } })
  const res = responseStub()
  await middleware.authenticate(request({ token: 'opaque' }), res, () => assert.fail('must reject'))
  assert.equal(res.statusCode, 401)
  assert.equal(JSON.stringify(res.body).includes('database secret details'), false)
})

test('enforces CSRF validation on state-changing methods', async () => {
  let receivedCsrf
  const middleware = createAuthMiddleware({ sessionService: {
    async getSession() { return { id: '1', userId: '2', role: 'doctor', status: 'active', emailVerifiedAt: new Date() } },
    async validateCsrfToken(_sessionToken, csrfToken) { receivedCsrf = csrfToken; return csrfToken === 'csrf-value' },
  } })
  const rejected = responseStub()
  await middleware.authenticate(request({ token: 'opaque', method: 'POST' }), rejected, () => assert.fail('missing CSRF must reject'))
  assert.equal(rejected.statusCode, 403)
  const accepted = responseStub()
  let nextCalled = false
  await middleware.authenticate(request({ token: 'opaque', csrfToken: 'csrf-value', method: 'POST' }), accepted, () => { nextCalled = true })
  assert.equal(receivedCsrf, 'csrf-value')
  assert.equal(nextCalled, true)
})

test('fails closed when CSRF validation or session lookup fails', async () => {
  const middleware = createAuthMiddleware({ sessionService: {
    async getSession() { return { id: '1', userId: '2', role: 'doctor', status: 'active', emailVerifiedAt: new Date() } },
    async validateCsrfToken() { throw new Error('lookup failed') },
  } })
  const res = responseStub()
  await middleware.authenticate(request({ token: 'opaque', csrfToken: 'csrf-value', method: 'PATCH' }), res, () => assert.fail('must reject'))
  assert.equal(res.statusCode, 401)
})
