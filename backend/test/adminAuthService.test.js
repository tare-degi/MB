import test from 'node:test'
import assert from 'node:assert/strict'
import { createAdminAuthService, AdminLoginError } from '../src/auth/adminAuthService.js'

const baseTime = new Date('2032-01-01T10:00:00.000Z')

function adminUser(overrides = {}) {
  return {
    id: '9',
    email: 'admin@example.test',
    password_hash: 'stored-hash',
    first_name: 'Ada',
    last_name: 'Admin',
    role: 'admin',
    status: 'active',
    email_verified_at: null,
    ...overrides,
  }
}

function createHarness({ user = adminUser(), verifyResult = { status: 'invalid' }, repositoryOverrides = {} } = {}) {
  const calls = { sessions: [], audits: [], issued: [], verified: [], resent: [] }
  const transactionClient = { query() {} }
  const repository = {
    async findUserByEmail(email) { return user && user.email === email ? user : null },
    async findUserById(id) { return user && String(user.id) === String(id) ? user : null },
    ...repositoryOverrides,
  }
  const sessionService = {
    async createAdminSessionInTransaction(input) {
      calls.sessions.push(input)
      return async response => { calls.sessionResponses = { response } }
    },
  }
  const auditService = {
    async record(event) { calls.audits.push(event) },
  }
  const twoFactorService = {
    async issueChallenge(input) {
      calls.issued.push(input)
      return { challenge: 'challenge-token', expiresAt: baseTime, codeLength: 8 }
    },
    async verifyChallenge(input) {
      calls.verified.push(input)
      if (verifyResult.status === 'verified') {
        await input.onVerified(verifyResult.user, verifyResult.twoFactorAt, {
          queryable: transactionClient,
        })
      }
      return verifyResult
    },
    async resendChallenge(input) {
      calls.resent.push(input)
      return { status: 'sent', challenge: 'new-challenge', expiresAt: baseTime, codeLength: 8 }
    },
  }
  const service = createAdminAuthService({
    repository,
    sessionService,
    auditService,
    twoFactorService,
    passwordVerifier: async (password, hash) => hash === 'stored-hash' && password === 'correct',
    dummyPasswordHash: 'dummy-hash',
  })
  return { service, calls }
}

test('a correct administrator password issues only a 2FA challenge and never creates a session', async () => {
  const { service, calls } = createHarness()
  const result = await service.login({
    email: ' ADMIN@example.test ', password: 'correct', ip: '127.0.0.1',
  })
  assert.equal(result.challenge, 'challenge-token')
  assert.equal(result.codeLength, 8)
  assert.equal(result.email, 'admin@example.test')
  assert.equal(result.role, 'ADMIN')
  assert.equal('user' in result, false)
  assert.equal(calls.sessions.length, 0)
  assert.equal(calls.issued.length, 1)
  assert.equal(calls.audits.length, 0)
})

test('unknown, patient, wrong-password, and inactive accounts receive the same generic failure', async () => {
  const cases = [
    { user: null, email: 'missing@example.test', password: 'correct' },
    { user: adminUser({ role: 'patient' }), email: 'admin@example.test', password: 'correct' },
    { user: adminUser(), email: 'admin@example.test', password: 'wrong' },
    { user: adminUser({ status: 'inactive' }), email: 'admin@example.test', password: 'correct' },
  ]
  for (const entry of cases) {
    const { service, calls } = createHarness({ user: entry.user })
    await assert.rejects(
      service.login({ email: entry.email, password: entry.password, ip: '127.0.0.1' }),
      (error) => error instanceof AdminLoginError && error.message === 'Email or password is incorrect.',
    )
    assert.equal(calls.sessions.length, 0)
    assert.equal(calls.issued.length, 0)
    assert.equal(calls.audits.length, 1)
    assert.equal(calls.audits[0].eventType, 'login_failed')
    assert.equal(calls.audits[0].success, false)
  }
})

test('an inactive administrator is audited with the account-status reason', async () => {
  const { service, calls } = createHarness({ user: adminUser({ status: 'suspended' }) })
  await assert.rejects(service.login({ email: 'admin@example.test', password: 'correct' }))
  assert.equal(calls.audits[0].metadata.reason, 'account_suspended')
})

test('successful 2FA creates a session with the verified timestamp and returns safe fields', async () => {
  const { service, calls } = createHarness({
    verifyResult: {
      status: 'verified',
      twoFactorAt: baseTime,
      user: adminUser(),
    },
  })
  const result = await service.verifyTwoFactor({
    challenge: 'challenge-token', code: '12345678', rememberMe: true, response: {}, ip: '127.0.0.1',
  })
  assert.deepEqual(result, {
    status: 'verified',
    user: {
      id: '9',
      email: 'admin@example.test',
      name: 'Ada Admin',
      role: 'ADMIN',
      emailVerifiedAt: null,
      twoFactorVerified: true,
    },
  })
  assert.equal(calls.sessions.length, 1)
  assert.equal(calls.sessions[0].userId, '9')
  assert.equal(calls.sessions[0].role, 'admin')
  assert.equal(calls.sessions[0].rememberMe, true)
  assert.equal(calls.sessions[0].twoFactorAt, baseTime)
  assert.equal(calls.audits.at(-1).eventType, 'login_succeeded')
  assert.deepEqual(calls.audits.at(-1).metadata, { role: 'admin', authMethod: 'email_otp' })
})

test('failed 2FA never creates a session or records a login success', async () => {
  for (const result of [{ status: 'invalid' }, { status: 'expired' }, { status: 'attempt_limit' }]) {
    const { service, calls } = createHarness({ verifyResult: result })
    const returned = await service.verifyTwoFactor({ challenge: 'challenge-token', code: '12345678', response: {} })
    assert.deepEqual(returned, result)
    assert.equal(calls.sessions.length, 0)
    assert.equal(calls.audits.length, 0)
  }
})

test('resend delegates to the protected 2FA service', async () => {
  const { service, calls } = createHarness()
  const result = await service.resendTwoFactor({ challenge: 'challenge-token', ip: '127.0.0.1' })
  assert.equal(result.status, 'sent')
  assert.equal(calls.resent.length, 1)
  assert.equal(calls.resent[0].challenge, 'challenge-token')
})

test('session identity is limited to active administrators and never exposes secrets', async () => {
  const { service } = createHarness()
  assert.deepEqual(await service.getSessionUser('9', { twoFactorVerified: true }), {
    id: '9',
    email: 'admin@example.test',
    name: 'Ada Admin',
    role: 'ADMIN',
    emailVerifiedAt: null,
    twoFactorVerified: true,
  })

  const patient = createHarness({ user: adminUser({ role: 'patient' }) }).service
  assert.equal(await patient.getSessionUser('9', { twoFactorVerified: true }), null)

  const superAdmin = createHarness({ user: adminUser({ role: 'super_admin' }) }).service
  assert.equal((await superAdmin.getSessionUser('9', { twoFactorVerified: true })).role, 'SUPER_ADMIN')

  const inactive = createHarness({ user: adminUser({ status: 'inactive' }) }).service
  assert.equal(await inactive.getSessionUser('9', { twoFactorVerified: true }), null)

  const missing = createHarness({ user: null }).service
  assert.equal(await missing.getSessionUser('9', { twoFactorVerified: true }), null)
})

test('Super Admin first-login OTP verification transactionally persists email_verified_at when null', async () => {
  let verifiedUserId = null
  let verifiedTimestamp = null
  const unverifiedUser = adminUser({ role: 'super_admin', email_verified_at: null })
  const { service } = createHarness({
    user: unverifiedUser,
    verifyResult: {
      status: 'verified',
      user: unverifiedUser,
      twoFactorAt: baseTime,
    },
    repositoryOverrides: {
      async setEmailVerifiedAt(userId, verifiedAt) {
        verifiedUserId = userId
        verifiedTimestamp = verifiedAt
        unverifiedUser.email_verified_at = verifiedAt
        return unverifiedUser
      },
    },
  })
  const response = {}
  const result = await service.verifyTwoFactor({ challenge: 'challenge-token', code: '12345678', response })
  assert.equal(result.status, 'verified')
  assert.equal(result.user.role, 'SUPER_ADMIN')
  assert.equal(result.user.emailVerifiedAt, baseTime)
  assert.equal(verifiedUserId, '9')
  assert.equal(verifiedTimestamp, baseTime)
})
