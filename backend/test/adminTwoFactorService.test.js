import test from 'node:test'
import assert from 'node:assert/strict'
import { createOtpKeyring } from '../src/auth/otp.js'
import { hashToken } from '../src/auth/secureTokens.js'
import {
  createAdminTwoFactorService,
  AdminTwoFactorDeliveryError,
} from '../src/auth/adminTwoFactorService.js'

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
    email_verified_at: new Date('2031-01-01T00:00:00.000Z'),
    ...overrides,
  }
}

function fakePool() {
  return {
    async connect() {
      return {
        async query() { return { rows: [] } },
        release() {},
      }
    },
  }
}

function createHarness({ users = [adminUser()], emailFails = false, maxAttempts = 3 } = {}) {
  const nowRef = { current: baseTime }
  const state = { codes: new Map(), nextId: 1, emails: [], audits: [] }
  const usersById = new Map(users.map(user => [String(user.id), user]))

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

  const service = createAdminTwoFactorService({
    pool: fakePool(),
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

  return { service, state, nowRef, repository }
}

function extractCode(message) {
  const match = message?.text?.match(/^\d{6}$/m)
  assert.ok(match, 'verification email must contain a six-digit code line')
  return match[0]
}

function codeFor(state, email) {
  return extractCode(state.emails.filter(message => message.to === email).at(-1))
}

function wrongCode(code) {
  return code === '000000' ? '000001' : '000000'
}

test('issues a single-use email challenge and never returns or stores the raw OTP', async () => {
  const { service, state } = createHarness()
  const user = adminUser()
  const issued = await service.issueChallenge({ user, ip: '127.0.0.1' })

  assert.equal(issued.codeLength, 6)
  assert.equal(typeof issued.challenge, 'string')
  assert.equal(issued.challenge.length >= 22, true)
  assert.equal('code' in issued, false)
  assert.equal(JSON.stringify(issued).includes(codeFor(state, user.email)), false)

  const [row] = state.codes.values()
  assert.equal(row.challenge_hash, hashToken(issued.challenge))
  assert.equal(row.challenge_hash === issued.challenge, false)
  assert.equal(row.purpose, 'admin_login_2fa')
  assert.equal(row.channel, 'email')
  assert.equal(row.destination, user.email)
  assert.equal(row.code_hmac.length, 32)
  assert.equal(row.code_hmac.toString('hex').includes(codeFor(state, user.email)), false)
  assert.equal(state.emails.length, 1)
  assert.equal(state.emails[0].to, user.email)
  assert.match(state.emails[0].subject, /Carepoint/)
  assert.match(state.emails[0].text, /Carepoint administration/)
})

test('verifies the correct code once, records success, and rejects replay', async () => {
  const { service, state, nowRef } = createHarness()
  const user = adminUser()
  const issued = await service.issueChallenge({ user })
  const code = codeFor(state, user.email)

  const verified = await service.verifyChallenge({ challenge: issued.challenge, code, ip: '127.0.0.1' })
  assert.equal(verified.status, 'verified')
  assert.equal(verified.user.id, user.id)
  assert.equal(verified.user.role, 'admin')
  assert.equal(verified.user.email, user.email)
  assert.equal(verified.twoFactorAt.getTime(), nowRef.current.getTime())
  assert.equal([...state.codes.values()][0].consumed_at.getTime(), nowRef.current.getTime())
  assert.equal(state.audits.at(-1).eventType, 'admin_2fa_succeeded')
  assert.deepEqual(state.audits.at(-1).metadata, {
    role: 'admin', authMethod: 'email_otp', channel: 'email',
  })

  const replay = await service.verifyChallenge({ challenge: issued.challenge, code })
  assert.equal(replay.status, 'invalid')
  assert.equal(state.audits.at(-1).eventType, 'admin_2fa_failed')
})

test('wrong codes increment attempts and invalidate the challenge at the configured limit', async () => {
  const { service, state } = createHarness({ maxAttempts: 3 })
  const user = adminUser()
  const issued = await service.issueChallenge({ user })
  const code = codeFor(state, user.email)
  const bad = wrongCode(code)

  const first = await service.verifyChallenge({ challenge: issued.challenge, code: bad })
  assert.equal(first.status, 'invalid')
  assert.equal(first.attemptsRemaining, 2)
  assert.equal([...state.codes.values()][0].attempts, 1)

  const second = await service.verifyChallenge({ challenge: issued.challenge, code: bad })
  assert.equal(second.status, 'invalid')
  assert.equal(second.attemptsRemaining, 1)

  const third = await service.verifyChallenge({ challenge: issued.challenge, code: bad })
  assert.equal(third.status, 'attempt_limit')
  assert.equal([...state.codes.values()][0].consumed_at instanceof Date, true)

  const afterLimit = await service.verifyChallenge({ challenge: issued.challenge, code })
  assert.equal(afterLimit.status, 'invalid')
  assert.equal(state.audits.filter(event => event.eventType === 'admin_2fa_failed').length, 4)
})

test('expired challenges are invalidated and cannot be used', async () => {
  const { service, state, nowRef } = createHarness()
  const user = adminUser()
  const issued = await service.issueChallenge({ user })
  const code = codeFor(state, user.email)

  nowRef.current = new Date(issued.expiresAt.getTime() + 1000)
  const expired = await service.verifyChallenge({ challenge: issued.challenge, code })
  assert.equal(expired.status, 'expired')
  assert.equal([...state.codes.values()][0].consumed_at instanceof Date, true)
  assert.equal(state.audits.at(-1).eventType, 'admin_2fa_failed')
  assert.equal(state.audits.at(-1).metadata.reason, 'expired')
})

test('resend enforces the cooldown, invalidates the old challenge, and issues a new one', async () => {
  const { service, state, nowRef } = createHarness()
  const user = adminUser()
  const issued = await service.issueChallenge({ user })
  const firstCode = codeFor(state, user.email)

  const cooldown = await service.resendChallenge({ challenge: issued.challenge })
  assert.equal(cooldown.status, 'cooldown')
  assert.equal(cooldown.retryAfterSeconds >= 1, true)
  assert.equal(state.emails.length, 1)

  nowRef.current = new Date(nowRef.current.getTime() + 61_000)
  const resent = await service.resendChallenge({ challenge: issued.challenge })
  assert.equal(resent.status, 'sent')
  assert.notEqual(resent.challenge, issued.challenge)
  assert.equal(state.emails.length, 2)

  const oldChallenge = await service.verifyChallenge({ challenge: issued.challenge, code: firstCode })
  assert.equal(oldChallenge.status, 'invalid')

  const secondCode = codeFor(state, user.email)
  const verified = await service.verifyChallenge({ challenge: resent.challenge, code: secondCode })
  assert.equal(verified.status, 'verified')
})

test('a challenge is bound to its account and cannot be verified with another account code', async () => {
  const userA = adminUser({ id: '7', email: 'admin.a@example.test' })
  const userB = adminUser({ id: '8', email: 'admin.b@example.test' })
  const { service, state } = createHarness({ users: [userA, userB] })

  const issuedA = await service.issueChallenge({ user: userA })
  const issuedB = await service.issueChallenge({ user: userB })
  const codeA = codeFor(state, userA.email)
  const codeB = codeFor(state, userB.email)
  assert.notEqual(codeA, codeB)

  const crossAccount = await service.verifyChallenge({ challenge: issuedA.challenge, code: codeB })
  assert.equal(crossAccount.status, 'invalid')

  const correct = await service.verifyChallenge({ challenge: issuedA.challenge, code: codeA })
  assert.equal(correct.status, 'verified')
  assert.equal(correct.user.id, userA.id)

  const other = await service.verifyChallenge({ challenge: issuedB.challenge, code: codeB })
  assert.equal(other.status, 'verified')
  assert.equal(other.user.id, userB.id)
})

test('delivery failure consumes the undelivered challenge and reports a generic error', async () => {
  const { service, state } = createHarness({ emailFails: true })
  const user = adminUser()
  await assert.rejects(
    service.issueChallenge({ user }),
    AdminTwoFactorDeliveryError,
  )
  const [row] = state.codes.values()
  assert.equal(row.consumed_at instanceof Date, true)
  assert.equal(state.emails.length, 0)
})

test('malformed challenges and codes fail closed without creating state', async () => {
  const { service, state } = createHarness()
  assert.equal((await service.verifyChallenge({ challenge: 'not-a-token', code: '123456' })).status, 'invalid')
  assert.equal((await service.verifyChallenge({ challenge: 'not-a-token', code: 'bad' })).status, 'invalid')
  assert.equal((await service.resendChallenge({ challenge: 'not-a-token' })).status, 'invalid')
  assert.equal(state.codes.size, 0)
})

test('Admin with null email_verified_at completes OTP verification and persists the timestamp', async () => {
  const unverifiedAdmin = adminUser({ email_verified_at: null })
  const { service, state, repository } = createHarness({ users: [unverifiedAdmin] })
  const issued = await service.issueChallenge({ user: unverifiedAdmin })
  const code = codeFor(state, unverifiedAdmin.email)

  let persistedUserId = null
  let persistedTimestamp = null
  let onVerifiedCalled = false

  const verified = await service.verifyChallenge({
    challenge: issued.challenge,
    code,
    ip: '127.0.0.1',
    onVerified: async (user, twoFactorAt, { queryable }) => {
      onVerifiedCalled = true
      persistedUserId = user.id
      persistedTimestamp = twoFactorAt
      if (typeof repository.setEmailVerifiedAt === 'function') {
        await repository.setEmailVerifiedAt(user.id, twoFactorAt, { queryable })
      }
      user.email_verified_at = twoFactorAt
    },
  })

  assert.equal(verified.status, 'verified')
  assert.equal(verified.user.email_verified_at.getTime(), baseTime.getTime())
  assert.equal(persistedUserId, unverifiedAdmin.id)
  assert.equal(persistedTimestamp.getTime(), baseTime.getTime())
  assert.equal(onVerifiedCalled, true)
})

test('Super Admin with null email_verified_at completes OTP verification', async () => {
  const unverifiedSuperAdmin = adminUser({ role: 'super_admin', email_verified_at: null, id: '8' })
  const { service, state } = createHarness({ users: [unverifiedSuperAdmin] })
  const issued = await service.issueChallenge({ user: unverifiedSuperAdmin })
  const code = codeFor(state, unverifiedSuperAdmin.email)

  const verified = await service.verifyChallenge({
    challenge: issued.challenge,
    code,
    ip: '127.0.0.1',
    onVerified: async (user, twoFactorAt) => {
      user.email_verified_at = twoFactorAt
    },
  })

  assert.equal(verified.status, 'verified')
  assert.equal(verified.user.role, 'super_admin')
  assert.equal(verified.user.email_verified_at.getTime(), baseTime.getTime())
})

test('Returned verified user object is immutable after verification', async () => {
  const { service, state } = createHarness()
  const user = adminUser({ email_verified_at: null })
  const issued = await service.issueChallenge({ user })
  const code = codeFor(state, user.email)

  const verified = await service.verifyChallenge({
    challenge: issued.challenge,
    code,
    ip: '127.0.0.1',
    onVerified: async (user, twoFactorAt) => {
      user.email_verified_at = twoFactorAt
    },
  })

  assert.equal(verified.status, 'verified')
  assert.throws(() => {
    verified.user.email_verified_at = new Date('2033-01-01T00:00:00.000Z')
  }, TypeError)
  assert.throws(() => {
    verified.user.role = 'patient'
  }, TypeError)
})

test('A failure in onVerified throws and does not complete verification', async () => {
  const { service, state } = createHarness()
  const user = adminUser({ email_verified_at: null })
  const issued = await service.issueChallenge({ user })
  const code = codeFor(state, user.email)

  await assert.rejects(
    service.verifyChallenge({
      challenge: issued.challenge,
      code,
      ip: '127.0.0.1',
      onVerified: async () => {
        throw new Error('session creation failed')
      },
    }),
    Error
  )
})
