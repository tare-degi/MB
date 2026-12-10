import test from 'node:test'
import assert from 'node:assert/strict'
import { createAdminInvitationAcceptanceService } from '../src/auth/adminInvitationAcceptanceService.js'
import { generateSecureToken, hashToken, verifyToken } from '../src/auth/secureTokens.js'

const start = new Date('2032-05-06T07:08:09.000Z')

function makeHarness({
  invitationOverrides = {},
  existingUser = null,
  insertFailure = null,
  verificationFailure = false,
  acceptanceFailure = false,
  auditFailure = false,
  passwordHasher = async () => 'argon2id-test-hash',
} = {}) {
  const token = generateSecureToken()
  const state = {
    token,
    tokenHash: hashToken(token),
    invitation: {
      id: '42',
      email: 'admin@example.test',
      first_name: 'Alex',
      last_name: 'Admin',
      invited_role: 'admin',
      accepted_user_id: null,
      accepted_at: null,
      revoked_at: null,
      created_at: new Date(start.getTime() - 60_000),
      expires_at: new Date(start.getTime() + 60 * 60 * 1000),
      ...invitationOverrides,
    },
    user: null,
    audits: [],
    trace: [],
    lookups: [],
    insertInput: null,
    verifiedAt: null,
    acceptedWith: null,
    hasherCalls: [],
  }
  let snapshot
  const client = {
    async query(statement) {
      state.trace.push(statement)
      if (statement === 'BEGIN') snapshot = structuredClone({
        invitation: state.invitation,
        user: state.user,
        audits: state.audits,
        insertInput: state.insertInput,
        verifiedAt: state.verifiedAt,
        acceptedWith: state.acceptedWith,
      })
      if (statement === 'ROLLBACK' && snapshot) {
        Object.assign(state, snapshot)
        snapshot = null
      }
      return { rows: [] }
    },
    release() {},
  }
  const pool = { async connect() { return client } }
  const repository = {
    async findAdminInvitationByTokenHash(digest, options = {}) {
      state.lookups.push({ digest, ...options })
      if (digest !== state.tokenHash) return null
      if (options.forUpdate) assert.equal(options.queryable, client)
      return state.invitation ? { ...state.invitation } : null
    },
    async findUserByEmail(email, options) {
      assert.equal(email, 'admin@example.test')
      assert.equal(options.queryable, client)
      assert.equal(options.forUpdate, true)
      return existingUser
    },
    async insertUser(input, options) {
      assert.equal(options.queryable, client)
      if (insertFailure) throw insertFailure
      state.insertInput = input
      state.user = {
        id: '88',
        email: input.email,
        first_name: input.firstName,
        last_name: input.lastName,
        role: input.role,
        status: input.status,
        email_verified_at: null,
      }
      return state.user
    },
    async setEmailVerifiedAt(userId, timestamp, options) {
      assert.equal(userId, '88')
      assert.equal(options.queryable, client)
      if (verificationFailure) return null
      state.verifiedAt = timestamp
      state.user.email_verified_at = timestamp
      return { id: userId, email_verified_at: timestamp }
    },
    async acceptAdminInvitation(invitationId, acceptedUserId, acceptedAt, options) {
      assert.equal(options.queryable, client)
      state.acceptedWith = { invitationId, acceptedUserId, acceptedAt }
      if (acceptanceFailure || state.invitation.accepted_at !== null) return null
      state.invitation.accepted_user_id = acceptedUserId
      state.invitation.accepted_at = acceptedAt
      return { ...state.invitation }
    },
  }
  const auditService = {
    async record(event, options) {
      assert.equal(options.queryable, client)
      if (auditFailure) throw new Error('audit write failed')
      state.audits.push(event)
    },
  }
  const service = createAdminInvitationAcceptanceService({
    pool,
    repository,
    auditService,
    passwordHasher: async password => {
      state.hasherCalls.push(password)
      return passwordHasher(password)
    },
    now: () => new Date(start),
  })
  return { service, state }
}

test('accepts a valid invitation atomically and creates an active email-verified Admin', async () => {
  const { service, state } = makeHarness()
  const result = await service.acceptInvitation({
    token: state.token,
    password: 'StrongPass9!',
  })

  assert.equal(result.status, 'accepted')
  assert.deepEqual(result.user, {
    id: '88',
    email: 'admin@example.test',
    name: 'Alex Admin',
    role: 'ADMIN',
    emailVerifiedAt: start,
  })
  assert.deepEqual(state.insertInput, {
    email: 'admin@example.test',
    passwordHash: 'argon2id-test-hash',
    firstName: 'Alex',
    lastName: 'Admin',
    role: 'admin',
    status: 'active',
  })
  assert.equal(state.verifiedAt.getTime(), start.getTime())
  assert.equal(state.invitation.accepted_user_id, '88')
  assert.equal(state.invitation.accepted_at.getTime(), start.getTime())
  assert.equal(state.audits[0].eventType, 'invitation_accepted')
  assert.deepEqual(state.audits[0].metadata, { role: 'admin', authMethod: 'invitation_token' })
  assert.equal(state.lookups[0].digest, hashToken(state.token))
  assert.equal(state.lookups[0].forUpdate, true)
  assert.equal(state.trace.at(-1), 'COMMIT')
  assert.equal(JSON.stringify(result).includes(state.token), false)
  assert.equal(JSON.stringify(result).includes(state.tokenHash), false)
})

test('validates invitation using only safe, masked identity information', async () => {
  const { service, state } = makeHarness()
  const result = await service.validateInvitation({ token: state.token })
  assert.deepEqual(result, {
    status: 'valid',
    invitation: {
      firstName: 'Alex',
      lastName: 'Admin',
      maskedEmail: 'a***@example.test',
      expiresAt: state.invitation.expires_at,
    },
  })
  assert.equal(JSON.stringify(result).includes(state.token), false)
  assert.equal(JSON.stringify(result).includes(state.tokenHash), false)
  assert.equal(JSON.stringify(result).includes('admin@example.test'), false)
})

test('invalid token is rejected without opening a transaction or hashing a password', async () => {
  const { service, state } = makeHarness()
  assert.deepEqual(await service.acceptInvitation({
    token: 'not-a-token',
    password: 'StrongPass9!',
  }), { status: 'invalid' })
  assert.deepEqual(await service.validateInvitation({ token: 'not-a-token' }), { status: 'invalid' })
  assert.equal(state.trace.length, 0)
  assert.deepEqual(state.hasherCalls, [])
})

test('expired, revoked, and previously accepted invitations cannot create accounts', async (t) => {
  const scenarios = [
    { name: 'expired', invitationOverrides: { expires_at: new Date(start.getTime()) }, expected: 'expired' },
    { name: 'revoked', invitationOverrides: { revoked_at: new Date(start.getTime() - 1000) }, expected: 'invalid' },
    {
      name: 'accepted',
      invitationOverrides: {
        accepted_user_id: '77',
        accepted_at: new Date(start.getTime() - 1000),
      },
      expected: 'already_accepted',
    },
  ]
  for (const scenario of scenarios) {
    await t.test(scenario.name, async () => {
      const { service, state } = makeHarness({ invitationOverrides: scenario.invitationOverrides })
      assert.deepEqual(await service.acceptInvitation({
        token: state.token,
        password: 'StrongPass9!',
      }), { status: scenario.expected })
      assert.equal(state.user, null)
      assert.equal(state.trace.at(-1), 'COMMIT')
    })
  }
})

test('invitation email and role cannot be changed by acceptance input', async () => {
  const { service, state } = makeHarness()
  const result = await service.acceptInvitation({
    token: state.token,
    password: 'StrongPass9!',
    email: 'attacker@example.test',
    role: 'super_admin',
    fullName: 'Attacker Name',
  })
  assert.equal(result.user.email, 'admin@example.test')
  assert.equal(result.user.name, 'Alex Admin')
  assert.equal(result.user.role, 'ADMIN')
  assert.equal(state.insertInput.role, 'admin')
})

test('email verification and acceptance timestamps respect database creation-time constraints under clock skew', async () => {
  const { service, state } = makeHarness({
    invitationOverrides: { created_at: new Date(start.getTime() + 5_000) },
  })
  const result = await service.acceptInvitation({
    token: state.token,
    password: 'StrongPass9!',
  })
  assert.equal(result.status, 'accepted')
  assert.equal(state.verifiedAt.getTime(), start.getTime() + 5_000)
  assert.equal(state.invitation.accepted_at.getTime(), start.getTime() + 5_000)
})

test('password policy is enforced before account creation', async () => {
  const { service, state } = makeHarness()
  await assert.rejects(service.acceptInvitation({
    token: state.token,
    password: 'weak',
  }), { name: 'PasswordPolicyError', status: 400 })
  assert.equal(state.user, null)
  assert.equal(state.invitation.accepted_at, null)
  assert.deepEqual(state.hasherCalls, [])
})

test('duplicate account email leaves the invitation unused', async () => {
  const { service, state } = makeHarness({
    existingUser: { id: '9', email: 'admin@example.test', role: 'patient' },
  })
  assert.deepEqual(await service.acceptInvitation({
    token: state.token,
    password: 'StrongPass9!',
  }), { status: 'account_exists' })
  assert.equal(state.user, null)
  assert.equal(state.invitation.accepted_at, null)
  assert.deepEqual(state.hasherCalls, [])
})

test('database uniqueness conflict is handled as an existing account', async () => {
  const { service, state } = makeHarness({
    insertFailure: Object.assign(new Error('database details'), {
      code: '23505',
      constraint: 'users_email_lower_key',
    }),
  })
  assert.deepEqual(await service.acceptInvitation({
    token: state.token,
    password: 'StrongPass9!',
  }), { status: 'account_exists' })
  assert.equal(state.user, null)
  assert.equal(state.invitation.accepted_at, null)
  assert.equal(state.trace.at(-1), 'ROLLBACK')
})

test('account creation failure rolls back without consuming the invitation', async () => {
  const { service, state } = makeHarness({
    insertFailure: new Error('simulated user insert failure'),
  })
  await assert.rejects(service.acceptInvitation({
    token: state.token,
    password: 'StrongPass9!',
  }), /simulated user insert failure/)
  assert.equal(state.user, null)
  assert.equal(state.invitation.accepted_at, null)
  assert.equal(state.trace.at(-1), 'ROLLBACK')
})

test('email-verification or invitation-acceptance failures roll back account creation', async (t) => {
  for (const scenario of [
    { name: 'email verification', verificationFailure: true },
    { name: 'invitation acceptance', acceptanceFailure: true },
  ]) {
    await t.test(scenario.name, async () => {
      const { service, state } = makeHarness(scenario)
      await assert.rejects(service.acceptInvitation({
        token: state.token,
        password: 'StrongPass9!',
      }))
      assert.equal(state.user, null)
      assert.equal(state.invitation.accepted_at, null)
      assert.equal(state.trace.at(-1), 'ROLLBACK')
    })
  }
})

test('audit failure rolls back both the created account and invitation acceptance', async () => {
  const { service, state } = makeHarness({ auditFailure: true })
  await assert.rejects(service.acceptInvitation({
    token: state.token,
    password: 'StrongPass9!',
  }), /audit write failed/)
  assert.equal(state.user, null)
  assert.equal(state.invitation.accepted_at, null)
  assert.deepEqual(state.audits, [])
  assert.equal(state.trace.at(-1), 'ROLLBACK')
})

test('repeated acceptance is single-use and a race loser cannot create another account', async () => {
  const { service, state } = makeHarness()
  const accepted = await service.acceptInvitation({
    token: state.token,
    password: 'StrongPass9!',
  })
  const repeated = await service.acceptInvitation({
    token: state.token,
    password: 'StrongPass9!',
  })
  assert.equal(accepted.status, 'accepted')
  assert.deepEqual(repeated, { status: 'already_accepted' })
  assert.equal(state.user.id, '88')
  assert.equal(state.hasherCalls.length, 1)
  assert.equal(verifyToken(state.token, state.tokenHash), true)
})
