import test from 'node:test'
import assert from 'node:assert/strict'
import { createPasswordResetService } from '../src/auth/passwordResetService.js'
import { hashToken, verifyToken } from '../src/auth/secureTokens.js'

const start = new Date('2032-05-06T07:08:09.000Z')

function makeHarness({ existingUser = true, userOverrides = {}, sendFailure = false, failRevoke = false, frontendOrigin = 'https://carepoint.example' } = {}) {
  const state = {
    resets: [], sessions: [{ id: 's1', userId: '8', revokedAt: null }, { id: 's2', userId: '9', revokedAt: null }],
    audits: [], messages: [], hashes: [], trace: [], now: new Date(start),
  }
  let transactionSnapshot
  const client = {
    async query(statement) {
      state.trace.push(statement)
      if (statement === 'BEGIN') transactionSnapshot = structuredClone({ resets: state.resets, sessions: state.sessions, audits: state.audits, passwordUpdate: state.passwordUpdate })
      if (statement === 'ROLLBACK' && transactionSnapshot) Object.assign(state, transactionSnapshot)
      return { rows: [] }
    },
    release() {},
  }
  const pool = { async connect() { return client } }
  const user = existingUser ? {
    id: '8', email: 'patient@example.test', first_name: 'Care', role: 'patient', status: 'active', email_verified_at: start,
    ...userOverrides,
  } : null
  const repository = {
    async findUserByEmail(email, options) {
      assert.equal(email, user?.email ?? 'patient@example.test')
      assert.equal(options.queryable, client)
      assert.equal(options.forUpdate, true)
      return user
    },
    async consumeActivePasswordResets(userId, consumedAt, { queryable }) {
      assert.equal(queryable, client)
      for (const reset of state.resets) if (reset.userId === String(userId) && !reset.consumedAt) reset.consumedAt = consumedAt
    },
    async insertPasswordReset(input, { queryable }) {
      assert.equal(queryable, client)
      const row = { id: String(state.resets.length + 1), userId: String(input.userId), tokenHash: input.tokenHash, expiresAt: input.expiresAt, consumedAt: null }
      state.resets.push(row)
      state.hashes.push(input.tokenHash)
      return row
    },
    async findPasswordResetByTokenHash(digest, { queryable, forUpdate }) {
      assert.equal(queryable, client)
      assert.equal(forUpdate, true)
      const row = state.resets.find(reset => reset.tokenHash === digest)
      return row ? {
        ...row,
        user_id: row.userId,
        token_hash: row.tokenHash,
        expires_at: row.expiresAt,
        consumed_at: row.consumedAt,
        role: user?.role ?? 'patient',
        status: user?.status ?? 'active',
        email_verified_at: user?.email_verified_at !== undefined ? user.email_verified_at : start,
      } : null
    },
    async consumePasswordReset(id, consumedAt, { queryable }) {
      assert.equal(queryable, client)
      const row = state.resets.find(reset => reset.id === String(id))
      if (!row || row.consumedAt || row.expiresAt <= consumedAt) return null
      row.consumedAt = consumedAt
      return row
    },
    async updatePasswordHash(userId, passwordHash, { queryable }) {
      assert.equal(queryable, client)
      state.passwordUpdate = { userId: String(userId), passwordHash }
      return state.passwordUpdate
    },
    async revokeUserSessions(userId, revokedAt, { queryable }) {
      assert.equal(queryable, client)
      if (failRevoke) throw new Error('simulated session revocation failure')
      for (const session of state.sessions) if (session.userId === String(userId) && !session.revokedAt) session.revokedAt = revokedAt
      return state.sessions.filter(session => session.userId === String(userId)).map(session => session.id)
    },
  }
  const auditService = { async record(event, { queryable }) { assert.equal(queryable, client); state.audits.push(event) } }
  const emailSender = { async sendEmail(message) { state.messages.push(message); if (sendFailure) throw new Error('private transport failure') } }
  const service = createPasswordResetService({
    pool, repository, auditService, emailSender, frontendOrigin,
    now: () => new Date(state.now),
    passwordHasher: async password => { state.hashedInput = password; return 'argon2id-test-hash' },
  })
  return { service, state }
}

test('request issues a random token by email but persists only its SHA-256 hash and generic response', async () => {
  const { service, state } = makeHarness()
  const result = await service.requestReset({ email: ' PATIENT@example.test ' })
  assert.match(result.message, /If an eligible Carepoint account exists/)
  assert.equal(state.resets.length, 1)
  assert.match(state.resets[0].tokenHash, /^[a-f0-9]{64}$/)
  assert.equal(state.resets[0].expiresAt.getTime() - start.getTime(), 30 * 60 * 1000)
  assert.match(state.messages[0].subject, /Carepoint/)
  assert.match(state.messages[0].html, /Carepoint/)
  const link = state.messages[0].text.match(/https:\/\/carepoint\.example\/reset-password#token=([^\s]+)/)?.[1]
  assert.ok(link)
  const token = decodeURIComponent(link)
  assert.equal(verifyToken(token, state.resets[0].tokenHash), true)
  assert.equal(JSON.stringify(result).includes(token), false)
  assert.equal(JSON.stringify(state.resets[0]).includes(token), false)
})

test('unknown account receives the same generic response without an email', async () => {
  const { service, state } = makeHarness({ existingUser: false })
  const result = await service.requestReset({ email: 'patient@example.test' })
  assert.match(result.message, /If an eligible Carepoint account exists/)
  assert.equal(state.resets.length, 0)
  assert.equal(state.messages.length, 0)
})

test('a LAN frontend origin produces a phone-reachable password-reset link', async () => {
  const { service, state } = makeHarness({ frontendOrigin: 'http://192.168.1.20:5173' })
  const result = await service.requestReset({ email: 'patient@example.test' })
  assert.match(result.message, /If an eligible Carepoint account exists/)
  // The emailed text and the HTML button both target the LAN origin with the
  // token only in the URL fragment, and the token verifies against the hash
  // persisted for the reset request.
  const textLink = state.messages[0].text.match(/http:\/\/192\.168\.1\.20:5173\/reset-password#token=([^\s]+)/)?.[1]
  assert.ok(textLink)
  const htmlHref = state.messages[0].html.match(/href="http:\/\/192\.168\.1\.20:5173\/reset-password#token=([^"]+)"/)?.[1]
  assert.ok(htmlHref)
  const token = decodeURIComponent(textLink)
  assert.ok(token)
  assert.equal(verifyToken(token, state.resets[0].tokenHash), true)
})

test('new request consumes the previous active reset token', async () => {
  const { service, state } = makeHarness()
  await service.requestReset({ email: 'patient@example.test' })
  state.now = new Date(start.getTime() + 1000)
  await service.requestReset({ email: 'patient@example.test' })
  assert.ok(state.resets[0].consumedAt)
  assert.equal(state.resets[1].consumedAt, null)
})

test('valid token updates password, consumes token, and revokes only that patient sessions atomically', async () => {
  const { service, state } = makeHarness()
  await service.requestReset({ email: 'patient@example.test' })
  const token = decodeURIComponent(state.messages[0].text.match(/#token=([^\s]+)/)[1])
  assert.deepEqual(await service.resetPassword({ token, password: 'StrongPass9!' }), { status: 'reset' })
  assert.equal(state.passwordUpdate.userId, '8')
  assert.equal(state.passwordUpdate.passwordHash, 'argon2id-test-hash')
  assert.ok(state.resets[0].consumedAt)
  assert.ok(state.sessions[0].revokedAt)
  assert.equal(state.sessions[1].revokedAt, null)
  assert.equal(state.trace.at(-1), 'COMMIT')
})

test('invalid, expired, consumed and replayed tokens are rejected without password update', async () => {
  const { service, state } = makeHarness()
  await assert.rejects(service.resetPassword({ token: 'not-a-token', password: 'StrongPass9!' }), /invalid or has expired/)
  await service.requestReset({ email: 'patient@example.test' })
  const token = decodeURIComponent(state.messages[0].text.match(/#token=([^\s]+)/)[1])
  state.now = new Date(state.resets[0].expiresAt)
  assert.deepEqual(await service.resetPassword({ token, password: 'StrongPass9!' }), { status: 'expired' })
  state.now = new Date(start)
  assert.deepEqual(await service.resetPassword({ token, password: 'StrongPass9!' }), { status: 'reset' })
  assert.deepEqual(await service.resetPassword({ token, password: 'OtherPass9!' }), { status: 'invalid' })
  assert.equal(state.passwordUpdate.passwordHash, 'argon2id-test-hash')
})

test('password policy is enforced before password replacement', async () => {
  const { service, state } = makeHarness()
  await service.requestReset({ email: 'patient@example.test' })
  const token = decodeURIComponent(state.messages[0].text.match(/#token=([^\s]+)/)[1])
  await assert.rejects(service.resetPassword({ token, password: 'weak' }), /required policy/)
  assert.equal(state.passwordUpdate, undefined)
})

test('email delivery failure keeps the generic response and stores no raw token', async () => {
  const { service, state } = makeHarness({ sendFailure: true })
  const result = await service.requestReset({ email: 'patient@example.test' })
  assert.match(result.message, /If an eligible Carepoint account exists/)
  assert.equal(state.resets.length, 1)
  assert.equal(state.resets[0].tokenHash, hashToken(decodeURIComponent(state.messages[0].text.match(/#token=([^\s]+)/)[1])))
})

test('email delivery failure emits one non-sensitive diagnostic event and keeps the generic response', async () => {
  const { service, state } = makeHarness({ sendFailure: true })
  const logs = []
  const originalError = console.error
  console.error = (...parts) => logs.push(parts)
  try {
    const result = await service.requestReset({ email: 'patient@example.test' })
    assert.match(result.message, /If an eligible Carepoint account exists/)
  } finally {
    console.error = originalError
  }
  assert.equal(state.resets.length, 1)
  assert.equal(logs.length, 1)
  assert.equal(logs[0][0], 'password_reset_email_delivery_failed')
  assert.deepEqual(logs[0][1], { event: 'password_reset_email_delivery_failed' })
  const signature = JSON.stringify(logs)
  const token = decodeURIComponent(state.messages[0].text.match(/#token=([^\s]+)/)[1])
  assert.equal(signature.includes('patient@example.test'), false)
  assert.equal(signature.includes(token), false)
})

test('ineligible request keeps the generic response, sends nothing, and logs only a static event', async () => {
  const { service, state } = makeHarness({ existingUser: false })
  const logs = []
  const originalError = console.error
  console.error = (...parts) => logs.push(parts)
  try {
    const result = await service.requestReset({ email: 'patient@example.test' })
    assert.match(result.message, /If an eligible Carepoint account exists/)
  } finally {
    console.error = originalError
  }
  assert.equal(state.messages.length, 0)
  assert.equal(state.resets.length, 0)
  assert.equal(logs.length, 1)
  assert.equal(logs[0][0], 'password_reset_no_eligible_account')
  assert.deepEqual(logs[0][1], { event: 'password_reset_no_eligible_account' })
  assert.equal(JSON.stringify(logs).includes('patient@example.test'), false)
})

test('successful delivery logs only a static ok event without recipient or token', async () => {
  const { service, state } = makeHarness()
  const logs = []
  const originalLog = console.log
  console.log = (...parts) => logs.push(parts)
  try {
    const result = await service.requestReset({ email: 'patient@example.test' })
    assert.match(result.message, /If an eligible Carepoint account exists/)
  } finally {
    console.log = originalLog
  }
  assert.equal(state.messages.length, 1)
  assert.equal(logs.length, 1)
  assert.equal(logs[0][0], 'password_reset_email_delivery_ok')
  assert.deepEqual(logs[0][1], { event: 'password_reset_email_delivery_ok' })
  const signature = JSON.stringify(logs)
  const token = decodeURIComponent(state.messages[0].text.match(/#token=([^\s]+)/)[1])
  assert.equal(signature.includes('patient@example.test'), false)
  assert.equal(signature.includes(token), false)
})

test('transaction rollback prevents partial password reset on repository failure', async () => {
  const { service, state } = makeHarness({ failRevoke: true })
  await service.requestReset({ email: 'patient@example.test' })
  const token = decodeURIComponent(state.messages[0].text.match(/#token=([^\s]+)/)[1])
  await assert.rejects(service.resetPassword({ token, password: 'StrongPass9!' }), /simulated session revocation failure/)
  assert.equal(state.resets[0].consumedAt, null)
  assert.equal(state.passwordUpdate, undefined)
  assert.equal(state.sessions[0].revokedAt, null)
  assert.ok(state.trace.includes('ROLLBACK'))
})
