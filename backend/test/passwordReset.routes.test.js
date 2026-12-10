import test from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import createApp from '../src/app.js'
import { createPatientAuthRateLimiters } from '../src/middleware/requestRateLimiter.js'

async function withApp(app, callback) {
  const server = createServer(app)
  await new Promise((resolve, reject) => { server.once('error', reject); server.listen(0, '127.0.0.1', resolve) })
  try { await callback(`http://127.0.0.1:${server.address().port}`) }
  finally { await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve())) }
}

function dependencies({ policies = {}, reset = {} } = {}) {
  const registrationService = {
    async registerPatient() {}, async verifyEmail() { return false }, async resendVerification() { return { message: 'generic' } },
  }
  const patientAuthService = { async login() {}, async getSessionUser() {}, async logout() {} }
  const authMiddleware = { authenticate(_req, _res, next) { next() }, requireRole() { return (_req, _res, next) => next() } }
  const passwordResetService = {
    async requestReset() { return { message: 'If an eligible Carepoint account exists, password-reset instructions will be sent.' } },
    async resetPassword() { return { status: 'invalid' } },
    ...reset,
  }
  const limiters = createPatientAuthRateLimiters({ policies: {
    passwordResetRequest: { windowMs: 60_000, ipLimit: 1, emailLimit: null },
    passwordResetCompletion: { windowMs: 60_000, ipLimit: 1, emailLimit: null },
    ...policies,
  } })
  return createApp({
    pool: { async query() {} }, patientRegistrationService: registrationService,
    patientAuthService, passwordResetService, authMiddleware, patientAuthRateLimiters: limiters,
  })
}

test('forgot-password returns generic 202 and reset-password maps invalid, expired, and successful results', async () => {
  const received = []
  const app = dependencies({ policies: { passwordResetCompletion: { windowMs: 60_000, ipLimit: 10, emailLimit: null } }, reset: {
    async requestReset(input) { received.push(input); return { message: 'generic response' } },
    async resetPassword(input) { received.push(input); return { status: input.token === 'expired' ? 'expired' : input.token === 'valid' ? 'reset' : 'invalid' } },
  } })
  await withApp(app, async baseUrl => {
    const forgot = await fetch(`${baseUrl}/api/auth/forgot-password`, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: 'person@example.test' }),
    })
    assert.equal(forgot.status, 202)
    assert.deepEqual(await forgot.json(), { message: 'generic response' })

    const invalid = await fetch(`${baseUrl}/api/auth/reset-password`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ token: 'used', password: 'StrongPass9!' }) })
    assert.equal(invalid.status, 400)
    assert.equal((await invalid.json()).code, 'password_reset_invalid')

    const expired = await fetch(`${baseUrl}/api/auth/reset-password`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ token: 'expired', password: 'StrongPass9!' }) })
    assert.equal(expired.status, 410)
    assert.equal((await expired.json()).code, 'password_reset_expired')

    const reset = await fetch(`${baseUrl}/api/auth/reset-password`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ token: 'valid', password: 'StrongPass9!' }) })
    assert.equal(reset.status, 200)
    assert.match((await reset.json()).message, /password has been reset/)
  })
  assert.deepEqual(received[0], { email: 'person@example.test', ip: '127.0.0.1' })
  assert.deepEqual(received[1], { token: 'used', password: 'StrongPass9!', ip: '127.0.0.1' })
})

test('forgot-password and reset-password routes enforce request rate limits', async () => {
  let requests = 0
  let resets = 0
  const app = dependencies({ reset: {
    async requestReset() { requests += 1; return { message: 'generic' } },
    async resetPassword() { resets += 1; return { status: 'invalid' } },
  } })
  await withApp(app, async baseUrl => {
    const send = () => fetch(`${baseUrl}/api/auth/forgot-password`, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ email: 'person@example.test' }),
    })
    assert.equal((await send()).status, 202)
    const blocked = await send()
    assert.equal(blocked.status, 429)
    assert.match(blocked.headers.get('retry-after'), /^\d+$/)

    const reset = () => fetch(`${baseUrl}/api/auth/reset-password`, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ token: 'not-real', password: 'StrongPass9!' }),
    })
    assert.equal((await reset()).status, 400)
    const resetBlocked = await reset()
    assert.equal(resetBlocked.status, 429)
  })
  assert.equal(requests, 1)
  assert.equal(resets, 1)
})
