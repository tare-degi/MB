import test from 'node:test'
import assert from 'node:assert/strict'
import { createAdminAuthService } from '../src/auth/adminAuthService.js'
import { createSessionService } from '../src/auth/sessionService.js'

const verifiedAt = new Date(Date.now() - 1_000)
const sessionCreatedAt = new Date(verifiedAt.getTime() + 500)

function responseStub() {
  const cookies = []
  return {
    cookies,
    cookie(name, value, options) { cookies.push({ name, value, options }) },
    clearCookie() {},
  }
}

for (const role of ['admin', 'super_admin']) {
  test(`${role} creates a session when successful OTP time precedes session creation`, async () => {
    const calls = { inserts: [], audits: [] }
    const transactionClient = { query() {} }
    const repository = {
      async findUserByEmail() { return null },
      async findUserById() { return null },
      async insertSession(session, { queryable } = {}) {
        assert.equal(queryable, transactionClient)
        calls.inserts.push(session)
        return {
          id: '91',
          user_id: '7',
          created_at: sessionCreatedAt,
          ...session,
        }
      },
      async findSessionByTokenHash() { return null },
      async revokeSession() { return null },
    }
    const response = responseStub()
    const sessionService = createSessionService({
      repository,
      writeCookies: (res, tokens, options) => {
        res.cookie('carepoint_session', tokens.sessionToken, options)
      },
    })
    const user = {
      id: '7',
      email: 'admin@example.test',
      first_name: 'Ada',
      last_name: 'Admin',
      role,
      status: 'active',
      email_verified_at: null,
    }
    const adminAuthService = createAdminAuthService({
      repository,
      sessionService,
      auditService: {
        async record(event) { calls.audits.push(event) },
      },
      twoFactorService: {
        async issueChallenge() { throw new Error('not used') },
        async verifyChallenge({ onVerified }) {
          await onVerified(user, verifiedAt, { queryable: transactionClient })
          return { status: 'verified', twoFactorAt: verifiedAt, user }
        },
        async resendChallenge() { throw new Error('not used') },
      },
      passwordVerifier: async () => true,
      dummyPasswordHash: 'dummy-hash',
    })

    const result = await adminAuthService.verifyTwoFactor({
      challenge: 'verified-challenge',
      code: '123456',
      response,
    })

    assert.equal(result.status, 'verified')
    assert.equal(result.user.role, role === 'super_admin' ? 'SUPER_ADMIN' : 'ADMIN')
    assert.equal(calls.inserts.length, 1)
    assert.equal(calls.inserts[0].twoFactorAt, verifiedAt)
    assert.ok(verifiedAt.getTime() <= Date.now())
    assert.ok(calls.inserts[0].twoFactorAt < sessionCreatedAt)
    assert.equal(response.cookies.length, 1)
    assert.equal(calls.audits.at(-1).eventType, 'login_succeeded')
  })
}
