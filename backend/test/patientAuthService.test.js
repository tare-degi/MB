import test from 'node:test'
import assert from 'node:assert/strict'
import { createPatientAuthService, PatientLoginError } from '../src/auth/patientAuthService.js'

const patient = Object.freeze({
  id: '9223372036854775807',
  email: 'patient@example.test',
  password_hash: 'argon-hash',
  first_name: 'Care',
  last_name: 'Patient',
  role: 'patient',
  status: 'active',
  email_verified_at: new Date('2031-04-05T10:00:00.000Z'),
})

function createHarness({ user = patient, passwordMatches = true } = {}) {
  const calls = { sessions: [], audits: [], queries: [], revoked: [] }
  const repository = {
    async findUserByEmail(email) {
      calls.queries.push(email)
      return user
    },
    async findUserById(id) {
      calls.queries.push(id)
      return id === user?.id ? user : null
    },
  }
  const sessionService = {
    async createSession(input) { calls.sessions.push(input); return { id: 'session-1' } },
    async logout(token, options) { calls.revoked.push({ token, options }); return true },
  }
  const auditService = { async record(event) { calls.audits.push(event) } }
  const service = createPatientAuthService({
    repository,
    sessionService,
    auditService,
    passwordVerifier: async (password, hash) => {
      assert.equal(hash, user?.password_hash ?? 'dummy-hash')
      return passwordMatches && password === 'StrongPass9!'
    },
    dummyPasswordHash: 'dummy-hash',
  })
  return { service, calls }
}

test('verified active patient can sign in and receives a server session', async () => {
  const { service, calls } = createHarness()
  const response = { cookie: () => {} }
  const result = await service.login({ email: ' PATIENT@example.test ', password: 'StrongPass9!', rememberMe: true, response, ip: '127.0.0.1' })

  assert.deepEqual(calls.queries, ['patient@example.test'])
  assert.equal(calls.sessions.length, 1)
  assert.equal(calls.sessions[0].userId, patient.id)
  assert.equal(calls.sessions[0].role, 'patient')
  assert.equal(calls.sessions[0].rememberMe, true)
  assert.equal(result.user.role, 'PATIENT')
  assert.equal(result.user.emailVerifiedAt, patient.email_verified_at)
  assert.equal('password' in result.user, false)
  assert.deepEqual(calls.audits.map(event => event.eventType), ['login_succeeded'])
  assert.equal(JSON.stringify(calls.audits).includes('StrongPass9!'), false)
})

test('unknown email uses a dummy hash and returns the same generic login error', async () => {
  const { service, calls } = createHarness({ user: null })
  await assert.rejects(service.login({ email: 'missing@example.test', password: 'StrongPass9!' }), PatientLoginError)
  assert.equal(calls.sessions.length, 0)
  assert.deepEqual(calls.audits.map(event => event.metadata.reason), ['invalid_credentials'])
})

test('unverified patient is rejected without creating a session', async () => {
  const { service, calls } = createHarness({ user: { ...patient, email_verified_at: null } })
  await assert.rejects(service.login({ email: patient.email, password: 'StrongPass9!' }), error => {
    assert.ok(error instanceof PatientLoginError)
    assert.equal(error.status, 401)
    return true
  })
  assert.equal(calls.sessions.length, 0)
  assert.equal(calls.audits[0].metadata.reason, 'email_unverified')
})

test('incorrect password and non-active account are rejected without session creation', async () => {
  const incorrect = createHarness({ passwordMatches: false })
  await assert.rejects(incorrect.service.login({ email: patient.email, password: 'WrongPass9!' }), PatientLoginError)
  assert.equal(incorrect.calls.sessions.length, 0)

  const inactive = createHarness({ user: { ...patient, status: 'suspended' } })
  await assert.rejects(inactive.service.login({ email: patient.email, password: 'StrongPass9!' }), PatientLoginError)
  assert.equal(inactive.calls.sessions.length, 0)
  assert.equal(inactive.calls.audits[0].metadata.reason, 'account_suspended')
})

test('session identity requires an active verified patient and logout delegates revocation', async () => {
  const { service, calls } = createHarness()
  assert.equal((await service.getSessionUser(patient.id)).role, 'PATIENT')
  assert.equal(await service.getSessionUser('9007199254740993'), null)
  await service.logout('opaque-session-token', { response: 'fake-response' })
  assert.equal(calls.revoked[0].token, 'opaque-session-token')
  assert.equal(calls.revoked[0].options.response, 'fake-response')
})
