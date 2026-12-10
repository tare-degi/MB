import test from 'node:test'
import assert from 'node:assert/strict'
import { createSessionService } from '../src/auth/sessionService.js'

const fixedNow = new Date('2030-01-01T12:00:00.000Z')

function fakeRepository(recordOverrides = {}) {
  const calls = { inserts: [], insertOptions: [], lookups: [], revocations: [] }
  const repository = {
    async insertSession(session, options) {
      calls.inserts.push(session)
      calls.insertOptions.push(options)
      return { id: '91', user_id: String(session.userId), created_at: fixedNow, ...session }
    },
    async findSessionByTokenHash(tokenHash) {
      calls.lookups.push(tokenHash)
      if (recordOverrides.error) throw recordOverrides.error
      if (recordOverrides.record === null) return null
      return {
        id: '91', user_id: '12', role: 'patient', status: 'active',
        email_verified_at: fixedNow, two_factor_at: null,
        expires_at: new Date(fixedNow.getTime() + 60_000), revoked_at: null,
        csrf_token_hash: recordOverrides.csrfTokenHash ?? 'a'.repeat(64),
        created_at: fixedNow,
        ...recordOverrides.record,
      }
    },
    async revokeSession(id) {
      calls.revocations.push(id)
      return recordOverrides.revokeResult === null ? null : { id: String(id) }
    },
  }
  return { calls, repository }
}

function responseStub() {
  const cookies = []
  const cleared = []
  return {
    cookies,
    cleared,
    cookie(name, value, options) { cookies.push({ name, value, options }) },
    clearCookie(name, options) { cleared.push({ name, options }) },
  }
}

test('remember-me patient session expires at exactly 30 days and persists only token digests', async () => {
  const fake = fakeRepository()
  const response = responseStub()
  let writtenCookies
  const service = createSessionService({
    repository: fake.repository,
    writeCookies: (_response, tokens, options) => { writtenCookies = { tokens, options } },
  })
  const session = await service.createSession({
    userId: '12', role: 'patient', rememberMe: true, response, now: fixedNow,
  })
  assert.equal(session.expiresAt.getTime(), fixedNow.getTime() + 30 * 24 * 60 * 60 * 1000)
  assert.equal(fake.calls.inserts[0].tokenHash.length, 64)
  assert.equal(fake.calls.inserts[0].csrfTokenHash.length, 64)
  assert.equal(fake.calls.inserts[0].tokenHash, (await import('../src/auth/secureTokens.js')).hashToken(writtenCookies.tokens.sessionToken))
  assert.notEqual(fake.calls.inserts[0].tokenHash, writtenCookies.tokens.sessionToken)
  assert.equal(JSON.stringify(session).includes(writtenCookies.tokens.sessionToken), false)
  assert.equal(JSON.stringify(session).includes(fake.calls.inserts[0].tokenHash), false)
  assert.equal(JSON.stringify(session).includes(writtenCookies.tokens.csrfToken), false)
  assert.equal(fake.calls.inserts[0].expiresAt.getTime(), session.expiresAt.getTime())
  assert.equal(writtenCookies.options.rememberMe, true)
})

test('non-remembered doctor session has a 24-hour server expiry and browser-session cookie', async () => {
  const fake = fakeRepository()
  const response = responseStub()
  let cookieOptions
  const service = createSessionService({
    repository: fake.repository,
    writeCookies: (_response, _tokens, options) => { cookieOptions = options },
  })
  const session = await service.createSession({
    userId: 13n, role: 'doctor', response, now: fixedNow,
  })
  assert.equal(session.expiresAt.getTime(), fixedNow.getTime() + 24 * 60 * 60 * 1000)
  assert.equal(fake.calls.inserts[0].userId, 13n)
  assert.equal(cookieOptions.rememberMe, false)
  assert.equal(cookieOptions.expiresAt, undefined)
})

test('generic session creation rejects Admin and Super Admin even when a 2FA time is supplied', async () => {
  const fake = fakeRepository()
  const service = createSessionService({ repository: fake.repository })
  const response = responseStub()
  for (const role of ['admin', 'super_admin']) {
    await assert.rejects(service.createSession({
      userId: '1', role, twoFactorAt: fixedNow, response, now: fixedNow,
    }), /protected email 2FA workflow/)
  }
  assert.equal(fake.calls.inserts.length, 0)
})

test('protected Admin session creation records the completed 2FA time and uses the standard lifetime', async () => {
  const fake = fakeRepository()
  const response = responseStub()
  let cookieOptions
  const service = createSessionService({
    repository: fake.repository,
    writeCookies: (_response, _tokens, options) => { cookieOptions = options },
  })
  const session = await service.createAdminSession({
    userId: '7', role: 'admin', twoFactorAt: fixedNow, response, now: fixedNow,
  })
  assert.equal(session.role, 'admin')
  assert.equal(session.twoFactorAt, fixedNow)
  assert.equal(session.expiresAt.getTime(), fixedNow.getTime() + 24 * 60 * 60 * 1000)
  assert.equal(fake.calls.inserts[0].twoFactorAt, fixedNow)
  assert.equal(cookieOptions.rememberMe, false)
})

test('transactional Admin session creation defers cookies until commit and inserts through the transaction client', async () => {
  const fake = fakeRepository()
  const response = responseStub()
  const transactionClient = { query() {} }
  const service = createSessionService({
    repository: fake.repository,
    writeCookies: (res, tokens, options) => res.cookie('carepoint_session', tokens.sessionToken, options),
  })

  const commitCookies = await service.createAdminSessionInTransaction({
    userId: '7',
    role: 'admin',
    twoFactorAt: fixedNow,
    queryable: transactionClient,
    now: fixedNow,
  })

  assert.equal(fake.calls.inserts.length, 1)
  assert.equal(fake.calls.insertOptions[0].queryable, transactionClient)
  assert.equal(fake.calls.inserts[0].twoFactorAt, fixedNow)
  assert.equal(response.cookies.length, 0)
  assert.equal(typeof commitCookies, 'function')
  await commitCookies(response)
  assert.equal(response.cookies.length, 1)
})

test('protected Admin session creation fails closed without valid, non-future 2FA evidence', async () => {
  const fake = fakeRepository()
  const service = createSessionService({ repository: fake.repository })
  const response = responseStub()
  for (const input of [
    { userId: '7', role: 'admin', twoFactorAt: undefined },
    { userId: '7', role: 'admin', twoFactorAt: new Date('invalid') },
    { userId: '7', role: 'super_admin', twoFactorAt: new Date(fixedNow.getTime() + 1) },
    { userId: '7', role: 'patient', twoFactorAt: fixedNow },
  ]) {
    await assert.rejects(service.createAdminSession({ ...input, response, now: fixedNow }))
  }
  assert.equal(fake.calls.inserts.length, 0)
})

test('Admin session lookup requires valid 2FA evidence that is not in the future', async () => {
  const { generateSecureToken } = await import('../src/auth/secureTokens.js')
  const token = generateSecureToken()
  const valid = fakeRepository({ record: { role: 'admin', two_factor_at: fixedNow } })
  assert.equal(
    (await createSessionService({ repository: valid.repository }).getSession(token, { now: fixedNow }))?.role,
    'admin',
  )
  const future = fakeRepository({ record: { role: 'super_admin', two_factor_at: new Date(fixedNow.getTime() + 1) } })
  assert.equal(
    await createSessionService({ repository: future.repository }).getSession(token, { now: fixedNow }),
    null,
  )
})

test('lookup rejects malformed, missing, expired, revoked, and incomplete Admin sessions', async () => {
  const fake = fakeRepository()
  const service = createSessionService({ repository: fake.repository })
  assert.equal(await service.getSession('malformed token', { now: fixedNow }), null)
  assert.equal(fake.calls.lookups.length, 0)
  assert.equal(await service.getSession('not_a_valid_token!', { now: fixedNow }), null)

  const validToken = (await import('../src/auth/secureTokens.js')).generateSecureToken()
  const expired = fakeRepository({ record: { expires_at: fixedNow } })
  assert.equal(await createSessionService({ repository: expired.repository }).getSession(validToken, { now: fixedNow }), null)
  const revoked = fakeRepository({ record: { revoked_at: fixedNow } })
  assert.equal(await createSessionService({ repository: revoked.repository }).getSession(validToken, { now: fixedNow }), null)
  const adminNo2fa = fakeRepository({ record: { role: 'admin', two_factor_at: null } })
  assert.equal(await createSessionService({ repository: adminNo2fa.repository }).getSession(validToken, { now: fixedNow }), null)
})

test('returns a safe session object and revokes the matching server-side session on logout', async () => {
  const fake = fakeRepository()
  const service = createSessionService({ repository: fake.repository })
  const token = (await import('../src/auth/secureTokens.js')).generateSecureToken()
  const session = await service.getSession(token, { now: fixedNow })
  assert.equal(session.userId, '12')
  assert.equal('tokenHash' in session, false)
  assert.equal('csrfTokenHash' in session, false)
  assert.equal('csrf_token_hash' in session, false)
  assert.equal(await service.revokeSession(token), true)
  assert.deepEqual(fake.calls.revocations, ['91'])
})

test('logout revokes server state and clears both cookies, including when revocation fails', async () => {
  const fake = fakeRepository()
  const service = createSessionService({ repository: fake.repository })
  const response = responseStub()
  const token = (await import('../src/auth/secureTokens.js')).generateSecureToken()
  assert.equal(await service.logout(token, { response }), true)
  assert.deepEqual(fake.calls.revocations, ['91'])
  assert.deepEqual(response.cleared.map(({ name }) => name), ['carepoint_session', 'carepoint_session_csrf'])

  const failure = new Error('revoke failed')
  const broken = fakeRepository({ error: failure })
  const failingService = createSessionService({ repository: broken.repository })
  const clearedAfterFailure = responseStub()
  await assert.rejects(failingService.logout(token, {
    response: clearedAfterFailure,
  }), failure)
  assert.equal(clearedAfterFailure.cleared.length, 2)
})

test('session lookup and revocation repository errors propagate for middleware to fail closed', async () => {
  const error = new Error('database unavailable')
  const fake = fakeRepository({ error })
  const service = createSessionService({ repository: fake.repository })
  const token = (await import('../src/auth/secureTokens.js')).generateSecureToken()
  await assert.rejects(service.getSession(token), error)
  await assert.rejects(service.revokeSession(token), error)
})

test('validates CSRF token against the database-backed digest and active session', async () => {
  const { hashToken, generateSecureToken } = await import('../src/auth/secureTokens.js')
  const csrfToken = generateSecureToken()
  const fake = fakeRepository({ csrfTokenHash: hashToken(csrfToken) })
  const service = createSessionService({ repository: fake.repository })
  const token = generateSecureToken()
  assert.equal(await service.validateCsrfToken(token, csrfToken, { now: fixedNow }), true)
  assert.equal(await service.validateCsrfToken(token, generateSecureToken(), { now: fixedNow }), false)
})
