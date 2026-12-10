import test from 'node:test'
import assert from 'node:assert/strict'
import { createDoctorAuthService, DoctorLoginError } from '../src/auth/doctorAuthService.js'

const doctor = Object.freeze({
  id: '42',
  email: 'doctor@example.test',
  password_hash: 'doctor-hash',
  first_name: 'Ada',
  last_name: 'Lovelace',
  role: 'doctor',
  status: 'active',
  email_verified_at: new Date('2032-01-02T03:04:05.000Z'),
  profile_approval_status: 'pending',
})

function createHarness({ user = doctor, passwordMatches = true } = {}) {
  const calls = { lookups: [], sessions: [], audits: [] }
  const repository = {
    async findUserByEmail(email) {
      calls.lookups.push(email)
      return user
    },
    async findUserById(id) {
      calls.userLookups = [...(calls.userLookups ?? []), id]
      return id === user?.id ? user : null
    },
  }
  const sessionService = {
    async createSession(input) { calls.sessions.push(input) },
  }
  const auditService = { async record(event) { calls.audits.push(event) } }
  const service = createDoctorAuthService({
    repository,
    sessionService,
    auditService,
    passwordVerifier: async (password, hash) => {
      calls.passwordChecks = [...(calls.passwordChecks ?? []), { password, hash }]
      return passwordMatches && password === 'StrongPass9!'
    },
    dummyPasswordHash: 'dummy-hash',
  })
  return { service, calls }
}

test('active verified Doctor can sign in while profile approval is pending', async () => {
  const { service, calls } = createHarness()
  const response = { cookie: () => {} }
  const result = await service.login({
    email: ' DOCTOR@example.test ',
    password: 'StrongPass9!',
    rememberMe: true,
    response,
    ip: '127.0.0.1',
  })

  assert.deepEqual(calls.lookups, ['doctor@example.test'])
  assert.equal(calls.sessions.length, 1)
  assert.equal(calls.sessions[0].userId, doctor.id)
  assert.equal(calls.sessions[0].role, 'doctor')
  assert.equal(calls.sessions[0].rememberMe, true)
  assert.equal(calls.sessions[0].response, response)
  assert.equal(result.user.role, 'DOCTOR')
  assert.equal(result.user.emailVerifiedAt, doctor.email_verified_at)
  assert.equal(JSON.stringify(result).includes('doctor-hash'), false)
  assert.equal(JSON.stringify(result).includes('StrongPass9!'), false)
  assert.deepEqual(calls.audits.map(event => event.eventType), ['login_succeeded'])
  assert.equal(JSON.stringify(calls.audits).includes('StrongPass9!'), false)
})

test('unknown email uses a dummy hash and returns the generic login error', async () => {
  const { service, calls } = createHarness({ user: null })
  await assert.rejects(service.login({ email: 'missing@example.test', password: 'StrongPass9!' }), error => {
    assert.ok(error instanceof DoctorLoginError)
    assert.equal(error.message, 'Email or password is incorrect.')
    return true
  })
  assert.equal(calls.passwordChecks[0].hash, 'dummy-hash')
  assert.equal(calls.sessions.length, 0)
  assert.equal(calls.audits[0].metadata.reason, 'invalid_credentials')
})

test('invalid password, non-Doctor roles, inactive account, and unverified email are rejected', async () => {
  const invalidPassword = createHarness({ passwordMatches: false })
  await assert.rejects(invalidPassword.service.login({ email: doctor.email, password: 'WrongPass9!' }), DoctorLoginError)

  for (const role of ['patient', 'admin', 'super_admin']) {
    const wrongRole = createHarness({ user: { ...doctor, role } })
    await assert.rejects(wrongRole.service.login({ email: doctor.email, password: 'StrongPass9!' }), DoctorLoginError)
    assert.equal(wrongRole.calls.sessions.length, 0)
    assert.equal(wrongRole.calls.audits[0].metadata.reason, 'invalid_credentials')
  }

  const inactive = createHarness({ user: { ...doctor, status: 'inactive' } })
  await assert.rejects(inactive.service.login({ email: doctor.email, password: 'StrongPass9!' }), DoctorLoginError)
  assert.equal(inactive.calls.sessions.length, 0)
  assert.equal(inactive.calls.audits[0].metadata.reason, 'account_inactive')

  const unverified = createHarness({ user: { ...doctor, email_verified_at: null } })
  await assert.rejects(unverified.service.login({ email: doctor.email, password: 'StrongPass9!' }), DoctorLoginError)
  assert.equal(unverified.calls.sessions.length, 0)
  assert.equal(unverified.calls.audits[0].metadata.reason, 'email_unverified')
})

test('invalid email is not looked up and does not create a session', async () => {
  const { service, calls } = createHarness()
  await assert.rejects(service.login({ email: 'not-an-email', password: 'StrongPass9!' }), DoctorLoginError)
  assert.deepEqual(calls.lookups, [])
  assert.equal(calls.passwordChecks[0].hash, 'dummy-hash')
  assert.equal(calls.sessions.length, 0)
})

test('active verified Doctor session identity includes only safe fields and permits pending profile approval', async () => {
  const { service, calls } = createHarness({
    user: {
      ...doctor,
      invitation_token: 'private-invitation-token',
      password_hash: 'private-password-hash',
      session_token: 'private-session-token',
    },
  })

  const user = await service.getSessionUser(doctor.id)

  assert.deepEqual(calls.userLookups, [doctor.id])
  assert.deepEqual(user, {
    id: '42',
    email: 'doctor@example.test',
    name: 'Ada Lovelace',
    role: 'DOCTOR',
    emailVerifiedAt: doctor.email_verified_at,
  })
  assert.equal(JSON.stringify(user).includes('private-invitation-token'), false)
  assert.equal(JSON.stringify(user).includes('private-password-hash'), false)
  assert.equal(JSON.stringify(user).includes('private-session-token'), false)
})

test('Doctor session identity rejects non-Doctor roles, inactive accounts, and unverified email', async () => {
  for (const role of ['patient', 'admin', 'super_admin']) {
    const { service } = createHarness({ user: { ...doctor, role } })
    assert.equal(await service.getSessionUser(doctor.id), null)
  }

  const inactive = createHarness({ user: { ...doctor, status: 'inactive' } })
  assert.equal(await inactive.service.getSessionUser(doctor.id), null)

  const unverified = createHarness({ user: { ...doctor, email_verified_at: null } })
  assert.equal(await unverified.service.getSessionUser(doctor.id), null)
})
