import test from 'node:test'
import assert from 'node:assert/strict'
import { createDoctorInvitationService } from '../src/auth/doctorInvitationService.js'
import { generateSecureToken, hashToken, verifyToken } from '../src/auth/secureTokens.js'

const start = new Date('2032-05-06T07:08:09.000Z')

function makeHarness({
  actor = { id: '7', email: 'admin@example.test', role: 'admin', status: 'active' },
  existingUser = null,
  pendingInvitation = null,
  sendFailure = false,
  auditFailure = false,
  duplicateInsert = false,
  validationInvitation = null,
  acceptanceInvitation = null,
  insertUserFailure = null,
  doctorProfileFailure = false,
  revokeFailure = false,
  listRows = [],
  acceptanceFailure = false,
  passwordHasher = async () => 'argon2id-test-hash',
} = {}) {
  const state = {
    invitations: pendingInvitation ? [structuredClone(pendingInvitation)] : [],
    audits: [],
    messages: [],
    trace: [],
    actorLookups: [],
    acceptanceToken: generateSecureToken(),
    acceptanceInvitation: acceptanceInvitation ? structuredClone(acceptanceInvitation) : null,
    user: null,
    profile: null,
    insertUserInput: null,
    verifiedAt: null,
    acceptedWith: null,
    hasherCalls: [],
  }
  let snapshot
  let invitationLockTail = Promise.resolve()
  const invitationLockReleases = []
  const client = {
    async query(statement) {
      state.trace.push(statement)
      if (statement === 'BEGIN') {
        snapshot = structuredClone({
          invitations: state.invitations,
          audits: state.audits,
          acceptanceInvitation: state.acceptanceInvitation,
          user: state.user,
          profile: state.profile,
          insertUserInput: state.insertUserInput,
          verifiedAt: state.verifiedAt,
          acceptedWith: state.acceptedWith,
        })
      }
      if (statement === 'ROLLBACK' && snapshot) {
        Object.assign(state, snapshot)
        snapshot = null
      }
      if (statement === 'COMMIT') {
        snapshot = null
        invitationLockReleases.shift()?.()
      }
      return { rows: [] }
    },
    release() {},
  }
  const pool = { async connect() { return client } }
  const repository = {
    async findUserById(id, options) {
      state.actorLookups.push({ id, ...options })
      return actor
    },
    async findUserByEmail(email, options) {
      assert.equal(email, 'doctor@example.test')
      assert.equal(options.queryable, client)
      assert.equal(options.forUpdate, true)
      return existingUser
    },
    async findDoctorInvitationByTokenHash(tokenHash, options = {}) {
      state.trace.push('find-by-token-hash')
      if (options.forUpdate) {
        assert.equal(options.queryable, client)
        const previousLock = invitationLockTail
        let releaseLock
        invitationLockTail = new Promise(resolve => { releaseLock = resolve })
        await previousLock
        invitationLockReleases.push(releaseLock)
        const row = state.acceptanceInvitation
        return row?.tokenHash === tokenHash ? {
          id: row.id,
          email: row.email,
          first_name: row.firstName,
          last_name: row.lastName,
          phone: row.phone ?? null,
          created_at: row.createdAt,
          expires_at: row.expiresAt,
          accepted_user_id: row.acceptedUserId ?? null,
          accepted_at: row.acceptedAt ?? null,
          revoked_at: row.revokedAt ?? null,
        } : null
      }
      return validationInvitation?.tokenHash === tokenHash
        ? {
          email: validationInvitation.email,
          first_name: validationInvitation.firstName,
          last_name: validationInvitation.lastName,
          expires_at: validationInvitation.expiresAt,
          accepted_user_id: validationInvitation.acceptedUserId ?? null,
          accepted_at: validationInvitation.acceptedAt ?? null,
          revoked_at: validationInvitation.revokedAt ?? null,
        }
        : null
    },
    async insertUser(input, options) {
      assert.equal(options.queryable, client)
      state.trace.push('insert-user')
      if (insertUserFailure) throw insertUserFailure
      state.insertUserInput = input
      state.user = {
        id: '88',
        email: input.email,
        first_name: input.firstName,
        last_name: input.lastName,
        phone: input.phone,
        role: input.role,
        status: input.status,
        email_verified_at: null,
      }
      return state.user
    },
    async setEmailVerifiedAt(userId, timestamp, options) {
      assert.equal(userId, '88')
      assert.equal(options.queryable, client)
      state.trace.push('verify-email')
      state.verifiedAt = timestamp
      state.user.email_verified_at = timestamp
      return { id: userId, email_verified_at: timestamp }
    },
    async insertDoctorProfile(input, options) {
      assert.equal(options.queryable, client)
      assert.equal(input.userId, '88')
      state.trace.push('insert-doctor-profile')
      if (doctorProfileFailure) throw new Error('simulated doctor profile failure')
      state.profile = {
        id: '91',
        user_id: input.userId,
        approval_status: input.approvalStatus,
        directory_status: 'available',
      }
      return state.profile
    },
    async acceptDoctorInvitation(invitationId, acceptedUserId, acceptedAt, options) {
      assert.equal(options.queryable, client)
      state.trace.push('accept-doctor-invitation')
      state.acceptedWith = { invitationId, acceptedUserId, acceptedAt }
      const invitation = state.acceptanceInvitation
      if (acceptanceFailure || !invitation || invitation.acceptedAt || invitation.revokedAt
        || invitation.expiresAt <= acceptedAt) return null
      invitation.acceptedUserId = acceptedUserId
      invitation.acceptedAt = acceptedAt
      return { id: invitation.id, accepted_user_id: acceptedUserId, accepted_at: acceptedAt }
    },
    async expirePendingDoctorInvitations(email, timestamp, options) {
      assert.equal(email, 'doctor@example.test')
      assert.equal(timestamp.getTime(), start.getTime())
      assert.equal(options.queryable, client)
      state.trace.push('expire')
      for (const invitation of state.invitations) {
        if (!invitation.acceptedAt && !invitation.revokedAt && invitation.expiresAt <= timestamp) {
          invitation.revokedAt = timestamp
        }
      }
    },
    async findPendingDoctorInvitationByEmail(email, timestamp, options) {
      assert.equal(email, 'doctor@example.test')
      assert.equal(timestamp.getTime(), start.getTime())
      assert.equal(options.queryable, client)
      state.trace.push('find-pending')
      const found = state.invitations.find(invitation => (
        invitation.email === email
        && !invitation.acceptedAt
        && !invitation.revokedAt
        && invitation.expiresAt > timestamp
      )) ?? null
      if (!found) return null
      return {
        id: found.id,
        email: found.email,
        first_name: found.firstName,
        last_name: found.lastName,
        phone: found.phone ?? null,
      }
    },
    async insertDoctorInvitation(input, options) {
      assert.equal(options.queryable, client)
      state.trace.push('insert')
      if (duplicateInsert) {
        throw Object.assign(new Error('database details'), {
          code: '23505',
          constraint: 'doctor_invitations_pending_email_key',
        })
      }
      const invitation = {
        id: '42',
        email: input.email,
        firstName: input.firstName,
        lastName: input.lastName,
        phone: input.phone,
        tokenHash: input.tokenHash,
        invitedByUserId: input.invitedByUserId,
        invitedByEmail: input.invitedByEmail,
        expiresAt: input.expiresAt,
        acceptedAt: null,
        revokedAt: null,
      }
      state.invitations.push(invitation)
      return { ...invitation, first_name: invitation.firstName }
    },
    async revokeDoctorInvitation(id, timestamp, options) {
      assert.equal(options.queryable, client)
      state.trace.push('revoke')
      if (revokeFailure) throw new Error('simulated revoke failure')
      const invitation = state.invitations.find(item => item.id === String(id))
      if (!invitation || invitation.acceptedAt || invitation.revokedAt) return null
      invitation.revokedAt = timestamp
      return { id: invitation.id }
    },
    async listDoctorInvitations(limit, options = {}) {
      assert.deepEqual(options, {})
      assert.equal(limit, 50)
      state.trace.push('list')
      return listRows
    },
  }
  const auditService = {
    async record(event, options) {
      assert.equal(options.queryable, client)
      if (auditFailure) throw new Error('audit write failed')
      state.audits.push(event)
    },
  }
  const emailSender = {
    async sendEmail(message) {
      state.messages.push(message)
      if (sendFailure) throw new Error('private email provider details')
    },
  }

  return {
    state,
    service: createDoctorInvitationService({
      pool,
      repository,
      emailSender,
      auditService,
      frontendOrigin: 'https://carepoint.example',
      passwordHasher: async password => {
        state.hasherCalls.push(password)
        return passwordHasher(password)
      },
      now: () => new Date(start),
    }),
  }
}

function create(harness, overrides = {}) {
  return harness.service.createInvitation({
    firstName: ' Ada ',
    lastName: ' Okafor ',
    email: ' DOCTOR@example.test ',
    phone: ' +251 911 234 567 ',
    actorUserId: '7',
    ...overrides,
  })
}

function makeAcceptanceHarness(options = {}) {
  const token = generateSecureToken()
  const acceptanceInvitation = {
    id: '42',
    email: 'doctor@example.test',
    firstName: 'Ada',
    lastName: 'Okafor',
    phone: '+251 911 234 567',
    tokenHash: hashToken(token),
    createdAt: new Date(start.getTime() - 60_000),
    expiresAt: new Date(start.getTime() + 60 * 60 * 1000),
    acceptedUserId: null,
    acceptedAt: null,
    revokedAt: null,
    ...options.invitationOverrides,
  }
  const harness = makeHarness({
    ...options,
    acceptanceInvitation,
  })
  return { ...harness, token }
}

test('active Admin creates a seven-day Doctor invitation with only its token hash persisted', async () => {
  const harness = makeHarness()
  const result = await create(harness)
  const { state } = harness
  const { tokenHash, ...storedInvitation } = state.invitations[0]
  const tokenMatch = state.messages[0].text.match(/\/doctor\/invite#token=([^\s]+)/)
  assert.ok(tokenMatch)
  const token = decodeURIComponent(tokenMatch[1])

  assert.deepEqual(result, {
    status: 'sent',
    invitation: {
      id: '42',
      expiresAt: new Date(start.getTime() + 7 * 24 * 60 * 60 * 1000),
    },
  })
  assert.deepEqual(storedInvitation, {
    id: '42',
    email: 'doctor@example.test',
    firstName: 'Ada',
    lastName: 'Okafor',
    phone: '+251 911 234 567',
    invitedByUserId: '7',
    invitedByEmail: 'admin@example.test',
    expiresAt: new Date(start.getTime() + 7 * 24 * 60 * 60 * 1000),
    acceptedAt: null,
    revokedAt: null,
  })
  assert.equal(tokenHash, hashToken(token))
  assert.equal(verifyToken(token, tokenHash), true)
  assert.equal(JSON.stringify(result).includes(token), false)
  assert.equal(JSON.stringify(state.invitations).includes(token), false)
  assert.equal(state.messages[0].to, 'doctor@example.test')
  assert.match(state.messages[0].text, /An Admin has invited you/)
  assert.match(state.messages[0].html, /does not mean your professional profile has been approved/)
  assert.match(state.messages[0].text, /expires in 7 days/)
  assert.deepEqual(state.audits[0], {
    eventType: 'invitation_created',
    userId: '7',
    success: true,
    ip: null,
    metadata: { role: 'doctor' },
  })
  assert.ok(state.actorLookups.every(lookup => lookup.forUpdate === true && lookup.queryable === state.actorLookups[0].queryable))
  assert.ok(state.trace.indexOf('expire') < state.trace.indexOf('find-pending'))
})

test('active Super Admin creates a Doctor invitation attributed to the actual administrator', async () => {
  const harness = makeHarness({
    actor: { id: '7', email: 'super@example.test', role: 'super_admin', status: 'active' },
  })
  const result = await create(harness)
  const { state } = harness
  const { tokenHash, ...storedInvitation } = state.invitations[0]

  assert.equal(result.status, 'sent')
  assert.deepEqual(storedInvitation, {
    id: '42',
    email: 'doctor@example.test',
    firstName: 'Ada',
    lastName: 'Okafor',
    phone: '+251 911 234 567',
    invitedByUserId: '7',
    invitedByEmail: 'super@example.test',
    expiresAt: new Date(start.getTime() + 7 * 24 * 60 * 60 * 1000),
    acceptedAt: null,
    revokedAt: null,
  })
  assert.equal(tokenHash, hashToken(decodeURIComponent(state.messages[0].text.match(/\/doctor\/invite#token=([^\s]+)/)[1])))
  assert.deepEqual(state.audits[0], {
    eventType: 'invitation_created',
    userId: '7',
    success: true,
    ip: null,
    metadata: { role: 'doctor' },
  })
  assert.ok(state.actorLookups.every(lookup => lookup.forUpdate === true))
  assert.equal(JSON.stringify(result).includes(tokenHash), false)
})

test('rejects unauthorized or inactive administrators in the service', async t => {
  for (const actor of [
    { id: '7', email: 'admin@example.test', role: 'patient', status: 'active' },
    { id: '7', email: 'admin@example.test', role: 'doctor', status: 'active' },
    { id: '7', email: 'admin@example.test', role: 'admin', status: 'inactive' },
    { id: '7', email: 'admin@example.test', role: 'super_admin', status: 'inactive' },
  ]) {
    await t.test(`${actor.role}/${actor.status}`, async () => {
      const harness = makeHarness({ actor })
      await assert.rejects(create(harness), { name: 'DoctorInvitationAuthorizationError', status: 403 })
      assert.equal(harness.state.invitations.length, 0)
      assert.equal(harness.state.messages.length, 0)
    })
  }
})

test('rejects an existing account or valid pending invitation safely', async t => {
  const futureInvitation = {
    id: '41',
    email: 'doctor@example.test',
    expiresAt: new Date(start.getTime() + 60_000),
    acceptedAt: null,
    revokedAt: null,
  }
  const scenarios = [
    { name: 'account', options: { existingUser: { id: '99', role: 'patient' } } },
    { name: 'invitation', options: { pendingInvitation: futureInvitation } },
  ]
  for (const scenario of scenarios) {
    await t.test(scenario.name, async () => {
      const harness = makeHarness(scenario.options)
      await assert.rejects(create(harness), error => {
        assert.equal(error.name, 'DoctorInvitationConflictError')
        assert.equal(error.status, 409)
        assert.equal(error.reason, scenario.name === 'account' ? 'existing_account' : 'pending_invitation')
        return true
      })
      assert.equal(harness.state.messages.length, 0)
      assert.equal(harness.state.invitations.length, scenario.name === 'invitation' ? 1 : 0)
    })
  }
})

test('expires a pending invitation transactionally before creating its replacement', async () => {
  const expiredInvitation = {
    id: '41',
    email: 'doctor@example.test',
    expiresAt: new Date(start.getTime() - 1),
    acceptedAt: null,
    revokedAt: null,
  }
  const harness = makeHarness({ pendingInvitation: expiredInvitation })
  await create(harness)
  assert.equal(harness.state.invitations[0].revokedAt.getTime(), start.getTime())
  assert.equal(harness.state.invitations.length, 2)
  assert.ok(harness.state.trace.indexOf('expire') < harness.state.trace.indexOf('insert'))
})

test('maps a concurrent pending-email uniqueness conflict to a safe conflict', async () => {
  const harness = makeHarness({ duplicateInsert: true })
  await assert.rejects(create(harness), error => {
    assert.equal(error.name, 'DoctorInvitationConflictError')
    assert.equal(error.status, 409)
    assert.equal(error.reason, 'pending_invitation')
    return true
  })
  assert.equal(harness.state.messages.length, 0)
  assert.equal(harness.state.invitations.length, 0)
})

test('email delivery failure revokes the invitation and audits the revocation', async () => {
  const harness = makeHarness({ sendFailure: true })
  await assert.rejects(create(harness), error => {
    assert.equal(error.name, 'DoctorInvitationDeliveryError')
    assert.equal(error.status, 503)
    assert.doesNotMatch(error.message, /private email provider details/)
    return true
  })
  assert.ok(harness.state.invitations[0].revokedAt)
  assert.deepEqual(harness.state.audits.map(event => event.eventType), ['invitation_created', 'invitation_revoked'])
  assert.deepEqual(harness.state.audits[1].metadata, { role: 'doctor', reason: 'admin_action' })
})

test('audit failure prevents email delivery and fails creation', async () => {
  const harness = makeHarness({ auditFailure: true })
  await assert.rejects(create(harness), /audit write failed/)
  assert.equal(harness.state.invitations.length, 0)
  assert.equal(harness.state.messages.length, 0)
})

test('records one static non-sensitive delivery event after a successful send', async () => {
  const harness = makeHarness()
  const logs = []
  const originalLog = console.log
  console.log = (...parts) => logs.push(parts)
  try {
    await create(harness)
  } finally {
    console.log = originalLog
  }
  assert.deepEqual(logs, [['doctor_invitation_email_delivery_ok', { event: 'doctor_invitation_email_delivery_ok' }]])
  const signature = JSON.stringify(logs)
  assert.equal(signature.includes('doctor@example.test'), false)
  assert.equal(signature.includes('ADA'), false)
})

test('delivery failure emits only static diagnostic events and never provider details', async () => {
  const harness = makeHarness({ sendFailure: true })
  const logs = []
  const originalError = console.error
  console.error = (...parts) => logs.push(parts)
  try {
    await assert.rejects(create(harness), error => {
      assert.equal(error.name, 'DoctorInvitationDeliveryError')
      assert.match(error.message, /the invitation was invalidated/)
      return true
    })
  } finally {
    console.error = originalError
  }
  assert.deepEqual(logs, [['doctor_invitation_email_delivery_failed', { event: 'doctor_invitation_email_delivery_failed' }]])
  const signature = JSON.stringify(logs)
  assert.equal(signature.includes('doctor@example.test'), false)
  assert.equal(signature.includes('provider'), false)
})

test('records when delivery cleanup fails so support can resolve the stale invitation', async () => {
  const harness = makeHarness({ sendFailure: true, revokeFailure: true })
  const logs = []
  const originalError = console.error
  console.error = (...parts) => logs.push(parts)
  try {
    await assert.rejects(create(harness), error => {
      assert.equal(error.name, 'DoctorInvitationDeliveryError')
      assert.match(error.message, /could not be safely invalidated/)
      return true
    })
  } finally {
    console.error = originalError
  }
  assert.deepEqual(logs.map(event => event[0]), [
    'doctor_invitation_email_delivery_failed',
    'doctor_invitation_invalidation_failed',
  ])
  assert.equal(JSON.stringify(logs).includes('simulated revoke failure'), false)
})

function livePendingInvitation() {
  return {
    id: '41',
    email: 'doctor@example.test',
    firstName: 'Ada',
    lastName: 'Okafor',
    phone: '+251 911 234 567',
    expiresAt: new Date(start.getTime() + 60_000),
    acceptedAt: null,
    revokedAt: null,
  }
}

test('lists recent invitations with derived status and only safe fields', async () => {
  const createdAt = new Date(start.getTime() - 90_000)
  const harness = makeHarness({
    listRows: [
      {
        id: '12', email: 'pending@example.test', first_name: 'Ada', last_name: 'Okafor',
        invited_by_user_id: '7', invited_by_email: 'admin@example.test',
        created_at: createdAt,
        expires_at: new Date(start.getTime() + 90_000),
        accepted_at: null, revoked_at: null,
      },
      {
        id: '11', email: 'accepted@example.test', first_name: 'Ada', last_name: 'Okafor',
        invited_by_user_id: null, invited_by_email: 'admin@example.test',
        created_at: createdAt,
        expires_at: new Date(start.getTime() + 90_000),
        accepted_at: new Date(start.getTime() - 30_000), revoked_at: null,
      },
      {
        id: '10', email: 'revoked@example.test', first_name: 'Ada', last_name: 'Okafor',
        invited_by_user_id: '7', invited_by_email: 'admin@example.test',
        created_at: createdAt,
        expires_at: new Date(start.getTime() + 90_000),
        accepted_at: null, revoked_at: new Date(start.getTime() - 60_000),
      },
      {
        id: '9', email: 'expired@example.test', first_name: 'Ada', last_name: 'Okafor',
        invited_by_user_id: '7', invited_by_email: 'admin@example.test',
        created_at: new Date(start.getTime() - 8 * 24 * 60 * 60 * 1000),
        expires_at: new Date(start.getTime() - 90_000),
        accepted_at: null, revoked_at: null,
      },
    ],
  })
  const result = await harness.service.listInvitations()

  assert.deepEqual(result, {
    status: 'listed',
    invitations: [
      {
        id: '12', email: 'pending@example.test', firstName: 'Ada', lastName: 'Okafor',
        status: 'pending', createdAt: createdAt.toISOString(),
        expiresAt: new Date(start.getTime() + 90_000).toISOString(),
        acceptedAt: null, revokedAt: null,
        invitedByUserId: '7', invitedByEmail: 'admin@example.test',
      },
      {
        id: '11', email: 'accepted@example.test', firstName: 'Ada', lastName: 'Okafor',
        status: 'accepted', createdAt: createdAt.toISOString(),
        expiresAt: new Date(start.getTime() + 90_000).toISOString(),
        acceptedAt: new Date(start.getTime() - 30_000).toISOString(), revokedAt: null,
        invitedByUserId: null, invitedByEmail: 'admin@example.test',
      },
      {
        id: '10', email: 'revoked@example.test', firstName: 'Ada', lastName: 'Okafor',
        status: 'revoked', createdAt: createdAt.toISOString(),
        expiresAt: new Date(start.getTime() + 90_000).toISOString(),
        acceptedAt: null, revokedAt: new Date(start.getTime() - 60_000).toISOString(),
        invitedByUserId: '7', invitedByEmail: 'admin@example.test',
      },
      {
        id: '9', email: 'expired@example.test', firstName: 'Ada', lastName: 'Okafor',
        status: 'expired',
        createdAt: new Date(start.getTime() - 8 * 24 * 60 * 60 * 1000).toISOString(),
        expiresAt: new Date(start.getTime() - 90_000).toISOString(),
        acceptedAt: null, revokedAt: null,
        invitedByUserId: '7', invitedByEmail: 'admin@example.test',
      },
    ],
  })
  assert.equal(JSON.stringify(result).includes('token'), false)
})

test('revoke revokes the pending invitation and attributes the audit event to the acting administrator', async () => {
  const harness = makeHarness({ pendingInvitation: livePendingInvitation() })
  const result = await harness.service.revokeInvitation({
    invitationId: '41',
    actorUserId: '7',
    ip: '127.0.0.1',
  })

  assert.deepEqual(result, { status: 'revoked' })
  assert.equal(String(result).includes('token'), false)
  assert.equal(harness.state.invitations[0].revokedAt.getTime(), start.getTime())
  assert.deepEqual(harness.state.audits, [{
    eventType: 'invitation_revoked',
    userId: '7',
    success: true,
    ip: '127.0.0.1',
    metadata: { role: 'doctor', reason: 'admin_action' },
  }])
})

test('revoke returns a non-revealing result when the invitation cannot be revoked and records no audit', async () => {
  const harness = makeHarness()
  const result = await harness.service.revokeInvitation({ invitationId: '99', actorUserId: '7' })

  assert.deepEqual(result, { status: 'not_revocable' })
  assert.equal(harness.state.audits.length, 0)
  assert.equal(harness.state.messages.length, 0)
})

test('revoke requires an existing active administrator account', async t => {
  const scenarios = [
    { name: 'patient', actor: { id: '7', email: 'admin@example.test', role: 'patient', status: 'active' }, allowed: false },
    { name: 'doctor', actor: { id: '7', email: 'admin@example.test', role: 'doctor', status: 'active' }, allowed: false },
    { name: 'inactive Admin', actor: { id: '7', email: 'admin@example.test', role: 'admin', status: 'inactive' }, allowed: false },
    { name: 'inactive Super Admin', actor: { id: '7', email: 'admin@example.test', role: 'super_admin', status: 'inactive' }, allowed: false },
    { name: 'active Super Admin', actor: { id: '7', email: 'admin@example.test', role: 'super_admin', status: 'active' }, allowed: true },
  ]
  for (const scenario of scenarios) {
    await t.test(scenario.name, async () => {
      const harness = makeHarness({ actor: scenario.actor })
      if (scenario.allowed) {
        assert.deepEqual(
          await harness.service.revokeInvitation({ invitationId: '99', actorUserId: '7' }),
          { status: 'not_revocable' },
        )
        assert.equal(harness.state.audits.length, 0)
      } else {
        await assert.rejects(
          harness.service.revokeInvitation({ invitationId: '41', actorUserId: '7' }),
          { name: 'DoctorInvitationAuthorizationError', status: 403 },
        )
        assert.equal(harness.state.audits.length, 0)
      }
    })
  }
})

test('resend revokes the previous pending invitation, audits both events, and emails a fresh invitation', async () => {
  const harness = makeHarness({ pendingInvitation: livePendingInvitation() })
  const result = await harness.service.resendInvitation({
    email: ' DOCTOR@example.test ',
    actorUserId: '7',
    ip: '127.0.0.1',
  })

  assert.equal(result.status, 'sent')
  assert.equal(result.invitation.id, '42')
  assert.ok(result.invitation.expiresAt instanceof Date)
  assert.equal(String(result).includes('token'), false)
  assert.equal(harness.state.invitations.length, 2)
  assert.equal(harness.state.invitations[0].revokedAt.getTime(), start.getTime())
  assert.equal(harness.state.invitations[1].email, 'doctor@example.test')
  assert.equal(harness.state.invitations[1].invitedByEmail, 'admin@example.test')
  assert.deepEqual(harness.state.audits.map(event => ({
    eventType: event.eventType,
    userId: event.userId,
    ip: event.ip,
  })), [
    { eventType: 'invitation_revoked', userId: '7', ip: '127.0.0.1' },
    { eventType: 'invitation_created', userId: '7', ip: '127.0.0.1' },
  ])
  assert.equal(harness.state.messages.length, 1)
  assert.equal(harness.state.messages[0].to, 'doctor@example.test')
})

test('resend reports a non-pending result when no live invitation exists and sends nothing', async () => {
  const harness = makeHarness()
  const result = await harness.service.resendInvitation({
    email: 'doctor@example.test',
    actorUserId: '7',
  })

  assert.deepEqual(result, { status: 'not_pending' })
  assert.equal(harness.state.audits.length, 0)
  assert.equal(harness.state.messages.length, 0)
  assert.equal(harness.state.invitations.length, 0)
})

test('resend still revokes the previous invitation when the doctor already registered', async () => {
  const harness = makeHarness({
    existingUser: { id: '99', role: 'doctor' },
    pendingInvitation: livePendingInvitation(),
  })
  await assert.rejects(
    harness.service.resendInvitation({ email: 'doctor@example.test', actorUserId: '7' }),
    error => {
      assert.equal(error.name, 'DoctorInvitationConflictError')
      assert.equal(error.status, 409)
      assert.equal(error.reason, 'existing_account')
      return true
    },
  )
  assert.ok(harness.state.invitations[0].revokedAt)
  assert.deepEqual(harness.state.audits.map(event => event.eventType), ['invitation_revoked'])
  assert.equal(harness.state.messages.length, 0)
  assert.equal(harness.state.invitations.length, 1)
})

test('resend delivery failure revokes the fresh invitation and keeps the earlier revocation', async () => {
  const harness = makeHarness({
    sendFailure: true,
    pendingInvitation: livePendingInvitation(),
  })
  await assert.rejects(
    harness.service.resendInvitation({ email: 'doctor@example.test', actorUserId: '7', ip: '127.0.0.1' }),
    error => {
      assert.equal(error.name, 'DoctorInvitationDeliveryError')
      assert.equal(error.status, 503)
      assert.doesNotMatch(error.message, /private email provider details/)
      return true
    },
  )
  assert.equal(harness.state.invitations.length, 2)
  assert.ok(harness.state.invitations[0].revokedAt)
  assert.ok(harness.state.invitations[1].revokedAt)
  assert.deepEqual(harness.state.audits.map(event => event.eventType), [
    'invitation_revoked',
    'invitation_created',
    'invitation_revoked',
  ])
  assert.equal(harness.state.messages.length, 1)
})

test('resend requires an existing active administrator account', async t => {
  const scenarios = [
    { name: 'patient', actor: { id: '7', email: 'admin@example.test', role: 'patient', status: 'active' } },
    { name: 'doctor', actor: { id: '7', email: 'admin@example.test', role: 'doctor', status: 'active' } },
    { name: 'inactive Admin', actor: { id: '7', email: 'admin@example.test', role: 'admin', status: 'inactive' } },
    { name: 'inactive Super Admin', actor: { id: '7', email: 'admin@example.test', role: 'super_admin', status: 'inactive' } },
  ]
  for (const scenario of scenarios) {
    await t.test(scenario.name, async () => {
      const harness = makeHarness({ actor: scenario.actor, pendingInvitation: livePendingInvitation() })
      await assert.rejects(
        harness.service.resendInvitation({ email: 'doctor@example.test', actorUserId: '7' }),
        { name: 'DoctorInvitationAuthorizationError', status: 403 },
      )
      assert.equal(harness.state.audits.length, 0)
      assert.ok(harness.state.messages.length === 0)
      assert.equal(harness.state.invitations[0].revokedAt, null)
    })
  }
})

test('rejects malformed names, email, and phone before opening a transaction', async t => {
  const scenarios = [
    { firstName: '', lastName: 'Okafor', email: 'doctor@example.test' },
    { firstName: 'Ada', lastName: 'Okafor', email: 'bad email' },
    { firstName: 'Ada', lastName: 'Okafor', email: 'doctor@example.test', phone: 'x'.repeat(41) },
  ]
  for (const input of scenarios) {
    await t.test(JSON.stringify(input), async () => {
      const harness = makeHarness()
      await assert.rejects(create(harness, input), { name: 'DoctorInvitationInputError', status: 400 })
      assert.equal(harness.state.trace.length, 0)
    })
  }
})

test('validates a Doctor invitation without returning the full email or mutating state', async () => {
  const token = generateSecureToken()
  const invitation = {
    tokenHash: hashToken(token),
    email: 'doctor@example.test',
    firstName: 'Ada',
    lastName: 'Okafor',
    expiresAt: new Date(start.getTime() + 60_000),
  }
  const harness = makeHarness({ validationInvitation: invitation })
  const before = structuredClone(harness.state)
  const result = await harness.service.validateInvitation({ token })

  assert.deepEqual(result, {
    status: 'valid',
    invitation: {
      firstName: 'Ada',
      lastName: 'Okafor',
      maskedEmail: 'd***@example.test',
      expiresAt: invitation.expiresAt,
    },
  })
  assert.equal(JSON.stringify(result).includes(token), false)
  assert.equal(JSON.stringify(result).includes(invitation.tokenHash), false)
  assert.deepEqual(harness.state.invitations, before.invitations)
  assert.deepEqual(harness.state.audits, before.audits)
  assert.deepEqual(harness.state.messages, before.messages)
  assert.deepEqual(harness.state.trace, ['find-by-token-hash'])
})

test('returns the same invalid result for unknown, expired, revoked, and accepted invitations', async t => {
  const token = generateSecureToken()
  const base = {
    tokenHash: hashToken(token),
    email: 'doctor@example.test',
    firstName: 'Ada',
    lastName: 'Okafor',
    expiresAt: new Date(start.getTime() + 60_000),
  }
  const cases = [
    { name: 'unknown', options: {} },
    { name: 'expired', options: { validationInvitation: { ...base, expiresAt: new Date(start.getTime() - 1) } } },
    { name: 'revoked', options: { validationInvitation: { ...base, revokedAt: start } } },
    { name: 'accepted', options: { validationInvitation: { ...base, acceptedAt: start, acceptedUserId: '23' } } },
  ]
  for (const scenario of cases) {
    await t.test(scenario.name, async () => {
      const harness = makeHarness(scenario.options)
      assert.deepEqual(await harness.service.validateInvitation({ token }), { status: 'invalid' })
      assert.deepEqual(harness.state.trace, scenario.name === 'unknown' ? ['find-by-token-hash'] : ['find-by-token-hash'])
      assert.equal(harness.state.audits.length, 0)
      assert.equal(harness.state.messages.length, 0)
    })
  }
})

test('rejects malformed invitation tokens without looking up or mutating state', async () => {
  const harness = makeHarness()
  assert.deepEqual(await harness.service.validateInvitation({ token: 'not-a-token' }), { status: 'invalid' })
  assert.deepEqual(harness.state.trace, [])
  assert.equal(harness.state.audits.length, 0)
  assert.equal(harness.state.messages.length, 0)
})

test('accepts a Doctor invitation atomically with an active account and pending profile', async () => {
  const { service, state, token } = makeAcceptanceHarness()
  const result = await service.acceptInvitation({ token, password: 'StrongPass9!' })

  assert.deepEqual(result, {
    status: 'accepted',
    user: {
      id: '88',
      email: 'doctor@example.test',
      name: 'Ada Okafor',
      role: 'DOCTOR',
    },
    profile: { approvalStatus: 'pending' },
  })
  assert.deepEqual(state.insertUserInput, {
    email: 'doctor@example.test',
    passwordHash: 'argon2id-test-hash',
    firstName: 'Ada',
    lastName: 'Okafor',
    phone: '+251 911 234 567',
    role: 'doctor',
    status: 'active',
  })
  assert.equal(state.profile.approval_status, 'pending')
  assert.equal(state.acceptanceInvitation.acceptedUserId, '88')
  assert.equal(state.acceptanceInvitation.acceptedAt.getTime(), start.getTime())
  assert.equal(state.verifiedAt.getTime(), start.getTime())
  assert.equal(state.hasherCalls.length, 1)
  assert.deepEqual(state.audits[0], {
    eventType: 'invitation_accepted',
    userId: '88',
    success: true,
    metadata: { role: 'doctor', authMethod: 'invitation_token' },
  })
  assert.equal(state.trace.at(-1), 'COMMIT')
  assert.equal(JSON.stringify(result).includes(token), false)
  assert.equal(JSON.stringify(result).includes(hashToken(token)), false)
})

test('invalid, expired, revoked, and accepted invitations cannot create Doctor accounts', async t => {
  const cases = [
    { name: 'unknown', options: {} },
    { name: 'expired', options: { invitationOverrides: { expiresAt: new Date(start.getTime()) } } },
    { name: 'revoked', options: { invitationOverrides: { revokedAt: new Date(start.getTime() - 1) } } },
    {
      name: 'already accepted',
      options: {
        invitationOverrides: {
          acceptedUserId: '77',
          acceptedAt: new Date(start.getTime() - 1),
        },
      },
    },
  ]
  for (const scenario of cases) {
    await t.test(scenario.name, async () => {
      const { service, state, token } = makeAcceptanceHarness(scenario.options)
      const requestToken = scenario.name === 'unknown' ? generateSecureToken() : token
      const result = await service.acceptInvitation({ token: requestToken, password: 'StrongPass9!' })
      assert.equal(result.status, scenario.name === 'expired' ? 'expired'
        : scenario.name === 'already accepted' ? 'already_accepted' : 'invalid')
      assert.equal(state.user, null)
      assert.equal(state.profile, null)
      assert.deepEqual(state.hasherCalls, [])
    })
  }
})

test('malformed token and invalid password fail before account creation', async () => {
  const harness = makeAcceptanceHarness()
  assert.deepEqual(await harness.service.acceptInvitation({
    token: 'malformed',
    password: 'StrongPass9!',
  }), { status: 'invalid' })
  await assert.rejects(harness.service.acceptInvitation({
    token: harness.token,
    password: 'weak',
  }), { name: 'PasswordPolicyError', status: 400 })
  assert.equal(harness.state.user, null)
  assert.deepEqual(harness.state.hasherCalls, [])
})

test('existing account conflict leaves a valid invitation unused', async () => {
  const harness = makeAcceptanceHarness({
    existingUser: { id: '77', email: 'doctor@example.test', role: 'patient' },
  })
  assert.deepEqual(await harness.service.acceptInvitation({
    token: harness.token,
    password: 'StrongPass9!',
  }), { status: 'account_exists' })
  assert.equal(harness.state.user, null)
  assert.equal(harness.state.acceptanceInvitation.acceptedAt, null)
  assert.deepEqual(harness.state.hasherCalls, [])
})

test('Doctor profile or audit failure rolls back account and invitation changes', async t => {
  for (const scenario of [
    { name: 'profile creation', options: { doctorProfileFailure: true } },
    { name: 'audit recording', options: { auditFailure: true } },
    { name: 'invitation acceptance', options: { acceptanceFailure: true } },
  ]) {
    await t.test(scenario.name, async () => {
      const harness = makeAcceptanceHarness(scenario.options)
      await assert.rejects(harness.service.acceptInvitation({
        token: harness.token,
        password: 'StrongPass9!',
      }))
      assert.equal(harness.state.user, null)
      assert.equal(harness.state.profile, null)
      assert.equal(harness.state.acceptanceInvitation.acceptedAt, null)
      assert.equal(harness.state.trace.at(-1), 'ROLLBACK')
    })
  }
})

test('duplicate account insert conflicts safely and rolls back', async () => {
  const harness = makeAcceptanceHarness({
    insertUserFailure: Object.assign(new Error('database details'), {
      code: '23505',
      constraint: 'users_email_lower_key',
    }),
  })
  assert.deepEqual(await harness.service.acceptInvitation({
    token: harness.token,
    password: 'StrongPass9!',
  }), { status: 'account_exists' })
  assert.equal(harness.state.acceptanceInvitation.acceptedAt, null)
  assert.equal(harness.state.trace.at(-1), 'ROLLBACK')
})

test('concurrent acceptance attempts can consume a Doctor invitation only once', async () => {
  const harness = makeAcceptanceHarness()
  const outcomes = await Promise.all([
    harness.service.acceptInvitation({ token: harness.token, password: 'StrongPass9!' }),
    harness.service.acceptInvitation({ token: harness.token, password: 'StrongPass9!' }),
  ])
  assert.equal(outcomes.filter(result => result.status === 'accepted').length, 1)
  assert.equal(outcomes.filter(result => result.status === 'already_accepted').length, 1)
  assert.equal(harness.state.hasherCalls.length, 1)
  assert.equal(harness.state.audits.length, 1)
  assert.equal(harness.state.acceptanceInvitation.acceptedUserId, '88')
})
