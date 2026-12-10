import test from 'node:test'
import assert from 'node:assert/strict'
import { createOtpKeyring } from '../src/auth/otp.js'
import { createAdminAuthService } from '../src/auth/adminAuthService.js'
import { createAdminTwoFactorService } from '../src/auth/adminTwoFactorService.js'

const otpKeyring = createOtpKeyring({
  currentVersion: 1,
  currentSecret: Buffer.alloc(32, 7),
})

const baseTime = new Date('2032-01-01T10:00:00.000Z')

function adminUser(overrides = {}) {
  return {
    id: '7',
    email: 'admin@example.test',
    first_name: 'Ada',
    last_name: 'Admin',
    role: 'admin',
    status: 'active',
    email_verified_at: null,
    ...overrides,
  }
}

/**
 * Transaction-aware fake pool that models BEGIN/COMMIT/ROLLBACK.
 * Tracks transaction lifecycle and can trigger snapshot/restore on the
 * repository's in-memory state.
 */
function createTransactionAwarePool(codes, users) {
  const poolState = { committed: false, rolledBack: false, queryCount: 0, released: false }
  let snapshot = null
  return {
    async connect() {
      const client = {
        async query(sql, params) {
          poolState.queryCount++
          const sqlStr = String(sql)
          if (sqlStr.includes('BEGIN')) {
            snapshot = {
              codes: new Map([...codes.entries()].map(([k, v]) => [k, { ...v }])),
              users: users.map(u => ({ ...u })),
            }
          } else if (sqlStr.includes('ROLLBACK')) {
            poolState.rolledBack = true
            if (snapshot) {
              codes.clear()
              for (const [k, v] of snapshot.codes) {
                codes.set(k, v)
              }
              for (let i = 0; i < users.length; i++) {
                Object.assign(users[i], snapshot.users[i])
              }
              snapshot = null
            }
          } else if (sqlStr.includes('COMMIT')) {
            poolState.committed = true
            snapshot = null
          }
          return { rows: [] }
        },
        async release() {
          poolState.released = true
        },
      }
      return client
    },
    get committed() { return poolState.committed },
    get rolledBack() { return poolState.rolledBack },
    get released() { return poolState.released },
    get queryCount() { return poolState.queryCount },
  }
}

function createIntegrationHarness({
  users = [adminUser()],
  emailFails = false,
  maxAttempts = 3,
} = {}) {
  const nowRef = { current: baseTime }
  const state = { codes: new Map(), nextId: 1, emails: [], audits: [], sessions: [] }
  const usersArray = [...users]
  const usersById = new Map(usersArray.map(user => [String(user.id), user]))
  const pool = createTransactionAwarePool(state.codes, usersArray)

  function userView(user) {
    return {
      email: user.email,
      first_name: user.first_name,
      last_name: user.last_name,
      role: user.role,
      status: user.status,
      email_verified_at: user.email_verified_at,
    }
  }

  const repository = {
    async findUserByEmail(email) {
      const user = usersArray.find(u => u.email === email)
      return user ?? null
    },
    async findUserById(id) {
      return usersArray.find(u => String(u.id) === String(id)) ?? null
    },
    async consumeAdminTwoFactorChallenges(userId, consumedAt) {
      for (const row of state.codes.values()) {
        if (String(row.user_id) === String(userId)
          && row.purpose === 'admin_login_2fa'
          && row.consumed_at === null) {
          row.consumed_at = consumedAt
        }
      }
      return []
    },
    async insertVerificationCode(input) {
      const user = usersById.get(String(input.userId))
      if (!user) throw new Error('unknown fake user')
      const row = {
        id: String(state.nextId++),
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
        created_at: nowRef.current,
        ...userView(user),
      }
      state.codes.set(row.id, row)
      return { ...row }
    },
    async findAdminTwoFactorChallenge(challengeHash) {
      return [...state.codes.values()].find(row => row.challenge_hash === challengeHash) ?? null
    },
    async incrementVerificationCodeAttempts(codeId) {
      const row = state.codes.get(String(codeId))
      if (!row || row.consumed_at !== null) return null
      row.attempts += 1
      return { id: row.id, attempts: row.attempts }
    },
    async consumeVerificationCode(codeId, consumedAt) {
      const row = state.codes.get(String(codeId))
      if (!row || row.consumed_at !== null) return null
      row.consumed_at = consumedAt
      return { id: row.id, consumed_at: consumedAt }
    },
    async setEmailVerifiedAt(userId, verifiedAt) {
      const user = usersById.get(String(userId))
      if (user) user.email_verified_at = verifiedAt
      return { id: String(userId), email_verified_at: verifiedAt }
    },
  }

  const emailSender = {
    async sendEmail(message) {
      if (emailFails) throw new Error('SMTP unavailable')
      state.emails.push(message)
    },
  }

  const auditService = {
    async record(event) { state.audits.push(event) },
  }

  const twoFactorService = createAdminTwoFactorService({
    pool,
    repository,
    emailSender,
    auditService,
    otpKeyring,
    otpLength: 6,
    challengeTtlMs: 10 * 60 * 1000,
    maxAttempts,
    resendCooldownMs: 60 * 1000,
    now: () => nowRef.current,
  })

  const sessionService = {
    async createAdminSessionInTransaction(input) {
      state.sessions.push({ ...input })
      return async response => {
        state.sessionResponses = { response }
      }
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

  return { service, twoFactorService, state, nowRef, repository, pool, sessionService, usersById }
}

function extractCode(message) {
  const match = message?.text?.match(/^\d{6}$/m)
  assert.ok(match, 'verification email must contain a six-digit code line')
  return match[0]
}

function codeFor(state, email) {
  return extractCode(state.emails.filter(message => message.to === email).at(-1))
}

test('Admin with null email_verified_at completes OTP verification through real two-factor service', async t => {
  const unverifiedAdmin = adminUser({ email_verified_at: null })
  const { service, twoFactorService, state } = createIntegrationHarness({ users: [unverifiedAdmin] })

  const issued = await twoFactorService.issueChallenge({ user: unverifiedAdmin, ip: '127.0.0.1' })
  assert.equal(typeof issued.challenge, 'string')
  const code = codeFor(state, unverifiedAdmin.email)

  const result = await service.verifyTwoFactor({
    challenge: issued.challenge,
    code,
    ip: '127.0.0.1',
  })

  assert.equal(result.status, 'verified')
  assert.equal(result.user.role, 'ADMIN')
  assert.equal(unverifiedAdmin.email_verified_at.getTime(), baseTime.getTime())
})

test('Super Admin with null email_verified_at completes OTP verification through real two-factor service', async () => {
  const unverifiedSuperAdmin = adminUser({ role: 'super_admin', email_verified_at: null, id: '8' })
  const { service, twoFactorService, state } = createIntegrationHarness({ users: [unverifiedSuperAdmin] })

  const issued = await twoFactorService.issueChallenge({ user: unverifiedSuperAdmin, ip: '127.0.0.1' })
  const code = codeFor(state, unverifiedSuperAdmin.email)

  const verified = await service.verifyTwoFactor({
    challenge: issued.challenge,
    code,
    ip: '127.0.0.1',
  })

  assert.equal(verified.status, 'verified')
  assert.equal(verified.user.role, 'SUPER_ADMIN')
  assert.equal(unverifiedSuperAdmin.email_verified_at.getTime(), baseTime.getTime())
})

test('Repository setEmailVerifiedAt is called during real verification', async () => {
  const unverifiedAdmin = adminUser({ email_verified_at: null })
  const { service, twoFactorService, state, repository } = createIntegrationHarness({ users: [unverifiedAdmin] })

  const issued = await twoFactorService.issueChallenge({ user: unverifiedAdmin, ip: '127.0.0.1' })
  const code = codeFor(state, unverifiedAdmin.email)

  const verified = await service.verifyTwoFactor({
    challenge: issued.challenge,
    code,
    ip: '127.0.0.1',
  })

  assert.equal(verified.status, 'verified')
  assert.equal(unverifiedAdmin.email_verified_at.getTime(), baseTime.getTime())
})

test('Session is created during real verification flow', async () => {
  const unverifiedAdmin = adminUser({ email_verified_at: null })
  const { service, twoFactorService, state, sessionService } = createIntegrationHarness({ users: [unverifiedAdmin] })

  const issued = await twoFactorService.issueChallenge({ user: unverifiedAdmin, ip: '127.0.0.1' })
  const code = codeFor(state, unverifiedAdmin.email)

  const verified = await service.verifyTwoFactor({
    challenge: issued.challenge,
    code,
    ip: '127.0.0.1',
  })

  assert.equal(verified.status, 'verified')
  assert.equal(state.sessions.length, 1)
  assert.equal(state.sessions[0].userId, unverifiedAdmin.id)
  assert.equal(state.sessions[0].role, unverifiedAdmin.role)
  assert.equal(state.sessions[0].twoFactorAt.getTime(), baseTime.getTime())
})

test('Returned verified user object is immutable after real verification', async () => {
  const unverifiedAdmin = adminUser({ email_verified_at: null, id: '99' })
  const { service, twoFactorService, state } = createIntegrationHarness({ users: [unverifiedAdmin] })

  const issued = await twoFactorService.issueChallenge({ user: unverifiedAdmin, ip: '127.0.0.1' })
  const code = codeFor(state, unverifiedAdmin.email)

  const verified = await service.verifyTwoFactor({
    challenge: issued.challenge,
    code,
    ip: '127.0.0.1',
  })

  assert.equal(verified.status, 'verified')
  assert.throws(() => {
    verified.user.email_verified_at = new Date('2033-01-01T00:00:00.000Z')
  }, TypeError)
  assert.throws(() => {
    verified.user.role = 'patient'
  }, TypeError)
})

test('Transaction rollback: onVerified failure rolls back verification-code consumption', async () => {
  const unverifiedAdmin = adminUser({ email_verified_at: null })
  const { service, twoFactorService, state, pool, sessionService } = createIntegrationHarness({ users: [unverifiedAdmin] })

  const issued = await twoFactorService.issueChallenge({ user: unverifiedAdmin, ip: '127.0.0.1' })
  const code = codeFor(state, unverifiedAdmin.email)

  // Record transaction state before verifyChallenge (issueChallenge already committed)
  const committedBefore = pool.committed
  const rolledBackBefore = pool.rolledBack

  const codeBefore = state.codes.get([...state.codes.keys()][0])
  const consumedAtBefore = codeBefore.consumed_at

  const originalCreate = sessionService.createAdminSessionInTransaction
  sessionService.createAdminSessionInTransaction = async () => {
    throw new Error('session creation failed')
  }

  await assert.rejects(
    service.verifyTwoFactor({
      challenge: issued.challenge,
      code,
      ip: '127.0.0.1',
    }),
    Error
  )

  sessionService.createAdminSessionInTransaction = originalCreate

  // Transaction should not have committed anything new during verifyChallenge
  assert.equal(pool.committed, committedBefore, 'Transaction should not commit when onVerified fails')
  // Transaction should have rolled back during verifyChallenge
  assert.equal(pool.rolledBack, true, 'Transaction should roll back when onVerified fails')
  assert.equal(pool.released, true, 'Database client should be released after rollback')

  // Verification code consumption should be rolled back
  const codeAfter = state.codes.get([...state.codes.keys()][0])
  assert.equal(codeAfter.consumed_at, null, 'Verification code consumed_at should be restored to null after rollback')

  // User email_verified_at should be restored to null
  assert.equal(unverifiedAdmin.email_verified_at, null, 'email_verified_at should be restored to null after rollback')

  // No session should have been committed
  assert.equal(state.sessions.length, 0, 'No session should be created when onVerified fails')
})
