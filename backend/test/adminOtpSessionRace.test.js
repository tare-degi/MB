import test from 'node:test'
import assert from 'node:assert/strict'
import { createAdminAuthService } from '../src/auth/adminAuthService.js'
import { createAdminTwoFactorService } from '../src/auth/adminTwoFactorService.js'
import { createOtpKeyring } from '../src/auth/otp.js'
import { createSessionService } from '../src/auth/sessionService.js'

const now = new Date()
const user = {
  id: '7',
  email: 'admin@example.test',
  first_name: 'Ada',
  last_name: 'Admin',
  role: 'admin',
  status: 'active',
  email_verified_at: now,
}
const otpKeyring = createOtpKeyring({
  currentVersion: 1,
  currentSecret: Buffer.alloc(32, 11),
})

function createMutex() {
  let locked = false
  const waiters = []
  return {
    async acquire() {
      if (locked) await new Promise(resolve => waiters.push(resolve))
      else locked = true
      let released = false
      return () => {
        if (released) return
        released = true
        const next = waiters.shift()
        if (next) next()
        else locked = false
      }
    },
  }
}

function deferred() {
  let resolve
  const promise = new Promise(done => { resolve = done })
  return { promise, resolve }
}

function responseStub() {
  const cookies = []
  return {
    cookies,
    cookie(name, value, options) { cookies.push({ name, value, options }) },
    clearCookie() {},
  }
}

function createHarness({ beforeSessionInsert } = {}) {
  const state = {
    status: 'active',
    codes: new Map(),
    sessions: [],
    audits: [],
    nextCodeId: 1,
    nextSessionId: 1,
    insertFailure: null,
  }
  const accountLock = createMutex()
  const messages = []
  const pool = {
    async connect() {
      const client = {
        tx: null,
        async query(statement) {
          if (statement === 'BEGIN') {
            this.tx = { pendingSessions: [], pendingAudits: [], snapshots: new Map(), releaseLock: null }
          } else if (statement === 'COMMIT') {
            state.sessions.push(...this.tx.pendingSessions)
            state.audits.push(...this.tx.pendingAudits)
            this.tx.releaseLock?.()
            this.tx = null
          } else if (statement === 'ROLLBACK') {
            for (const [id, snapshot] of this.tx?.snapshots ?? []) {
              const row = state.codes.get(id)
              if (row) Object.assign(row, snapshot)
            }
            this.tx?.releaseLock?.()
            this.tx = null
          }
          return { rows: [] }
        },
        release() {},
      }
      return client
    },
  }

  function snapshotCode(client, row) {
    if (!client.tx.snapshots.has(row.id)) {
      client.tx.snapshots.set(row.id, {
        attempts: row.attempts,
        consumed_at: row.consumed_at,
      })
    }
  }

  const repository = {
    async findUserByEmail() { return { ...user, status: state.status } },
    async findUserById() { return { ...user, status: state.status } },
    async consumeAdminTwoFactorChallenges(userId, consumedAt, { queryable } = {}) {
      for (const row of state.codes.values()) {
        if (row.user_id === String(userId) && row.consumed_at === null) {
          snapshotCode(queryable, row)
          row.consumed_at = consumedAt
        }
      }
      return []
    },
    async insertVerificationCode(input) {
      const row = {
        id: String(state.nextCodeId++),
        user_id: String(input.userId),
        purpose: input.purpose,
        channel: input.channel,
        destination: input.destination,
        code_hmac: input.codeHmac,
        hmac_key_version: input.hmacKeyVersion,
        challenge_hash: input.challengeHash,
        attempts: 0,
        expires_at: input.expiresAt,
        consumed_at: null,
        created_at: now,
        email: user.email,
        first_name: user.first_name,
        last_name: user.last_name,
        role: user.role,
        status: state.status,
        email_verified_at: user.email_verified_at,
      }
      state.codes.set(row.id, row)
      return row
    },
    async findAdminTwoFactorChallenge(challengeHash, { queryable, forUpdate = false } = {}) {
      if (forUpdate) queryable.tx.releaseLock = await accountLock.acquire()
      const row = [...state.codes.values()].find(item => item.challenge_hash === challengeHash)
      if (!row) return null
      snapshotCode(queryable, row)
      return { ...row, status: state.status }
    },
    async incrementVerificationCodeAttempts(id, { queryable } = {}) {
      const row = state.codes.get(String(id))
      if (!row || row.consumed_at !== null) return null
      snapshotCode(queryable, row)
      row.attempts += 1
      return { id: row.id, attempts: row.attempts }
    },
    async consumeVerificationCode(id, consumedAt, { queryable } = {}) {
      const row = state.codes.get(String(id))
      if (!row || row.consumed_at !== null) return null
      snapshotCode(queryable, row)
      row.consumed_at = consumedAt
      return { id: row.id, consumed_at: consumedAt }
    },
    async insertSession(input, { queryable } = {}) {
      if (beforeSessionInsert) await beforeSessionInsert()
      if (state.insertFailure) throw state.insertFailure
      const record = {
        id: String(state.nextSessionId++),
        user_id: String(input.userId),
        token_hash: input.tokenHash,
        csrf_token_hash: input.csrfTokenHash,
        two_factor_at: input.twoFactorAt,
        expires_at: input.expiresAt,
        revoked_at: null,
        created_at: now,
        role: user.role,
        status: state.status,
      }
      queryable.tx.pendingSessions.push(record)
      return record
    },
    async findSessionByTokenHash(tokenHash) {
      const row = state.sessions.find(item => item.token_hash === tokenHash)
      return row ? { ...row, status: state.status } : null
    },
    async revokeSession(id, revokedAt = now) {
      const row = state.sessions.find(item => item.id === String(id))
      if (!row || row.revoked_at !== null) return null
      row.revoked_at = revokedAt
      return { id: row.id }
    },
    async revokeUserSessions(userId, revokedAt = now) {
      const revoked = []
      for (const row of state.sessions) {
        if (row.user_id === String(userId) && row.revoked_at === null) {
          row.revoked_at = revokedAt
          revoked.push(row.id)
        }
      }
      return revoked
    },
  }
  const auditService = {
    async record(event, { queryable } = {}) {
      if (queryable?.tx) queryable.tx.pendingAudits.push(event)
      else state.audits.push(event)
    },
  }
  const twoFactorService = createAdminTwoFactorService({
    pool,
    repository,
    emailSender: { async sendEmail(message) { messages.push(message) } },
    auditService,
    otpKeyring,
    otpLength: 6,
    now: () => now,
  })
  const sessionService = createSessionService({ repository })
  const adminAuthService = createAdminAuthService({
    repository,
    sessionService,
    auditService,
    twoFactorService,
    passwordVerifier: async () => true,
    dummyPasswordHash: 'test-hash',
  })

  return {
    state,
    repository,
    twoFactorService,
    adminAuthService,
    messages,
    async issueChallenge() {
      const result = await twoFactorService.issueChallenge({ user })
      const code = messages.at(-1).text.match(/^\d{6}$/m)?.[0]
      assert.ok(code)
      return { challenge: result.challenge, code }
    },
    async deactivate() {
      const release = await accountLock.acquire()
      try {
        state.status = 'inactive'
        await repository.revokeUserSessions(user.id, now)
      } finally {
        release()
      }
    },
    async reactivate() {
      const release = await accountLock.acquire()
      try {
        state.status = 'active'
      } finally {
        release()
      }
    },
    async sessionFor(response) {
      const token = response.cookies.find(cookie => cookie.name === 'carepoint_session')?.value
      return token ? sessionService.getSession(token, { now }) : null
    },
  }
}

test('successful OTP creates one transactional Admin session and replay is rejected', async () => {
  const harness = createHarness()
  const credentials = await harness.issueChallenge()
  const response = responseStub()
  const result = await harness.adminAuthService.verifyTwoFactor({ ...credentials, response })

  assert.equal(result.status, 'verified')
  assert.equal((await harness.sessionFor(response)).role, 'admin')
  assert.equal(harness.state.sessions.length, 1)
  assert.equal(harness.state.audits.filter(event => event.eventType === 'admin_2fa_succeeded').length, 1)
  assert.equal(harness.state.audits.filter(event => event.eventType === 'login_succeeded').length, 1)

  const replay = await harness.adminAuthService.verifyTwoFactor({
    ...credentials,
    response: responseStub(),
  })
  assert.equal(replay.status, 'invalid')
  assert.equal(harness.state.sessions.length, 1)
})

test('deactivation before OTP verification prevents session creation, even after reactivation', async () => {
  const harness = createHarness()
  const credentials = await harness.issueChallenge()
  await harness.deactivate()

  const result = await harness.adminAuthService.verifyTwoFactor({
    ...credentials,
    response: responseStub(),
  })
  assert.equal(result.status, 'invalid')
  assert.equal(harness.state.sessions.length, 0)

  await harness.reactivate()
  assert.equal(harness.state.sessions.length, 0)
})

test('deactivation racing after OTP verification locks the account until session commit, then revokes it', async () => {
  const insertionStarted = deferred()
  const allowInsertion = deferred()
  const harness = createHarness({
    beforeSessionInsert: async () => {
      insertionStarted.resolve()
      await allowInsertion.promise
    },
  })
  const credentials = await harness.issueChallenge()
  const response = responseStub()
  const verification = harness.adminAuthService.verifyTwoFactor({ ...credentials, response })
  await insertionStarted.promise
  const deactivation = harness.deactivate()
  allowInsertion.resolve()

  const [result] = await Promise.all([verification, deactivation])
  assert.equal(result.status, 'verified')
  assert.equal(harness.state.status, 'inactive')
  assert.equal(harness.state.sessions.length, 1)
  assert.ok(harness.state.sessions[0].revoked_at)
  assert.equal(await harness.sessionFor(response), null)

  await harness.reactivate()
  assert.equal(await harness.sessionFor(response), null)
})

test('deactivation after session commit revokes it and reactivation never restores it', async () => {
  const harness = createHarness()
  const credentials = await harness.issueChallenge()
  const response = responseStub()
  await harness.adminAuthService.verifyTwoFactor({ ...credentials, response })
  assert.equal((await harness.sessionFor(response)).role, 'admin')

  await harness.deactivate()
  assert.equal(await harness.sessionFor(response), null)
  await harness.reactivate()
  assert.equal(await harness.sessionFor(response), null)
})

test('failed transactional session insertion rolls back OTP consumption and permits a retry', async () => {
  const harness = createHarness()
  const credentials = await harness.issueChallenge()
  const [challengeRow] = harness.state.codes.values()
  harness.state.insertFailure = new Error('test session insert failure')

  await assert.rejects(
    harness.adminAuthService.verifyTwoFactor({ ...credentials, response: responseStub() }),
    /test session insert failure/,
  )
  assert.equal(challengeRow.consumed_at, null)
  assert.equal(harness.state.sessions.length, 0)
  assert.equal(harness.state.audits.some(event => event.eventType === 'admin_2fa_succeeded'), false)

  harness.state.insertFailure = null
  const response = responseStub()
  const retry = await harness.adminAuthService.verifyTwoFactor({ ...credentials, response })
  assert.equal(retry.status, 'verified')
  assert.equal((await harness.sessionFor(response)).role, 'admin')
})
