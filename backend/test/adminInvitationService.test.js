import test from 'node:test'
import assert from 'node:assert/strict'
import { createAdminInvitationService } from '../src/auth/adminInvitationService.js'
import { hashToken, verifyToken } from '../src/auth/secureTokens.js'

const start = new Date('2032-05-06T07:08:09.000Z')

function makeHarness({
  existingUser = null,
  actor = {
    id: '1',
    email: 'superadmin@example.test',
    role: 'super_admin',
    status: 'active',
  },
  sendFailure = false,
  auditFailure = false,
  invitationTtlMs,
  frontendOrigin = 'https://carepoint.example',
  insertFailure = null,
} = {}) {
  const state = {
    invitations: [],
    audits: [],
    messages: [],
    trace: [],
    now: new Date(start),
    expiredEmails: [],
    revokedIds: [],
  }
  let snapshot
  const client = {
    async query(statement) {
      state.trace.push(statement)
      if (statement === 'BEGIN') snapshot = structuredClone({
        invitations: state.invitations,
        audits: state.audits,
        expiredEmails: state.expiredEmails,
        revokedIds: state.revokedIds,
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
    async findUserById(id, options) {
      assert.equal(String(id), '1')
      assert.equal(options.queryable, client)
      assert.equal(options.forUpdate, true)
      return actor
    },
    async findUserByEmail(email, options) {
      assert.equal(email, 'admin@example.test')
      assert.equal(options.queryable, client)
      assert.equal(options.forUpdate, true)
      return existingUser
    },
    async expirePendingAdminInvitations(email, timestamp, options) {
      assert.equal(email, 'admin@example.test')
      assert.equal(timestamp.getTime(), start.getTime())
      assert.equal(options.queryable, client)
      state.expiredEmails.push(email)
      return []
    },
    async insertAdminInvitation(input, options) {
      assert.equal(options.queryable, client)
      if (insertFailure) throw insertFailure
      const row = {
        id: '42',
        email: input.email,
        first_name: input.firstName,
        last_name: input.lastName,
        invited_role: 'admin',
        tokenHash: input.tokenHash,
        expiresAt: input.expiresAt,
      }
      state.invitations.push(row)
      return row
    },
    async revokeAdminInvitation(id, revokedAt, options) {
      assert.equal(options.queryable, client)
      state.revokedIds.push(String(id))
      const invitation = state.invitations.find(item => item.id === String(id))
      if (!invitation || invitation.revokedAt || invitation.acceptedAt) return null
      invitation.revokedAt = revokedAt
      return invitation
    },
  }
  const auditService = {
    async record(event, options) {
      assert.equal(options.queryable, client)
      if (auditFailure) throw new Error('simulated audit failure')
      state.audits.push(event)
    },
  }
  const emailSender = {
    async sendEmail(message) {
      state.messages.push(message)
      if (sendFailure) throw new Error('private email provider details')
    },
  }
  const options = {
    pool,
    repository,
    auditService,
    emailSender,
    frontendOrigin,
    now: () => new Date(state.now),
  }
  if (invitationTtlMs !== undefined) options.invitationTtlMs = invitationTtlMs
  return {
    service: createAdminInvitationService(options),
    state,
  }
}

async function create(harness) {
  return harness.service.createInvitation({
    fullName: 'Alex Admin',
    email: ' ADMIN@example.test ',
    actorUserId: '1',
  })
}

test('creates an Admin invitation with a one-time email token and stores only its hash', async () => {
  const harness = makeHarness()
  const result = await create(harness)
  const { state } = harness
  const tokenMatch = state.messages[0].text.match(/\/admin\/invite#token=([^\s]+)/)
  assert.ok(tokenMatch)
  const token = decodeURIComponent(tokenMatch[1])

  assert.deepEqual(result, {
    status: 'sent',
    invitation: { id: '42', expiresAt: new Date(start.getTime() + 7 * 24 * 60 * 60 * 1000) },
  })
  assert.equal(state.invitations.length, 1)
  assert.equal(state.invitations[0].email, 'admin@example.test')
  assert.equal(state.invitations[0].invited_role, 'admin')
  assert.equal(state.invitations[0].tokenHash, hashToken(token))
  assert.equal(verifyToken(token, state.invitations[0].tokenHash), true)
  assert.equal(JSON.stringify(result).includes(token), false)
  assert.equal(JSON.stringify(state.invitations).includes(token), false)
  assert.match(state.messages[0].subject, /Carepoint/)
  assert.match(state.messages[0].html, /Carepoint/)
  assert.equal(state.audits[0].eventType, 'invitation_created')
  assert.deepEqual(state.audits[0].metadata, { role: 'admin' })
  assert.equal(state.trace.at(-1), 'COMMIT')
})

test('expires old pending invitations before inserting a replacement in one transaction', async () => {
  const harness = makeHarness()
  await create(harness)
  assert.deepEqual(harness.state.expiredEmails, ['admin@example.test'])
  assert.deepEqual(harness.state.trace.slice(0, 2), ['BEGIN', 'COMMIT'])
})

test('uses the configured invitation lifetime consistently in storage and email', async () => {
  const harness = makeHarness({ invitationTtlMs: 2 * 60 * 60 * 1000 })
  await create(harness)
  assert.equal(harness.state.invitations[0].expiresAt.getTime(), start.getTime() + 2 * 60 * 60 * 1000)
  assert.match(harness.state.messages[0].text, /expires in 2 hours/)
})

test('rejects an email already assigned to an account and rolls back', async () => {
  const harness = makeHarness({ existingUser: { id: '9', role: 'patient' } })
  await assert.rejects(create(harness), { name: 'AdminInvitationConflictError', status: 409 })
  assert.equal(harness.state.invitations.length, 0)
  assert.equal(harness.state.messages.length, 0)
  assert.equal(harness.state.trace.at(-1), 'ROLLBACK')
})

test('maps a concurrent pending-invitation uniqueness conflict to a safe client error', async () => {
  const harness = makeHarness({
    insertFailure: Object.assign(new Error('database details'), {
      code: '23505',
      constraint: 'admin_invitations_pending_email_key',
    }),
  })
  await assert.rejects(create(harness), { name: 'AdminInvitationConflictError', status: 409 })
  assert.equal(harness.state.messages.length, 0)
  assert.equal(harness.state.trace.at(-1), 'ROLLBACK')
})

test('requires an active Super Admin actor before creating invitations', async () => {
  const harness = makeHarness({ actor: { id: '1', email: 'admin@example.test', role: 'admin', status: 'active' } })
  await assert.rejects(create(harness), { name: 'AdminInvitationAuthorizationError', status: 403 })
  assert.equal(harness.state.invitations.length, 0)
  assert.equal(harness.state.messages.length, 0)
})

test('rejects malformed email and full name before opening a transaction', async () => {
  const harness = makeHarness()
  await assert.rejects(
    harness.service.createInvitation({ fullName: 'Alex', email: 'admin@example.test', actorUserId: '1' }),
    { name: 'AdminInvitationInputError', status: 400 },
  )
  await assert.rejects(
    harness.service.createInvitation({ fullName: 'Alex Admin', email: 'bad email', actorUserId: '1' }),
    { name: 'AdminInvitationInputError', status: 400 },
  )
  assert.deepEqual(harness.state.trace, [])
})

test('email-delivery failure invalidates the invitation and does not expose provider details', async () => {
  const harness = makeHarness({ sendFailure: true })
  await assert.rejects(create(harness), error => {
    assert.equal(error.name, 'AdminInvitationDeliveryError')
    assert.equal(error.status, 503)
    assert.doesNotMatch(error.message, /private email provider details/)
    return true
  })
  assert.ok(harness.state.invitations[0].revokedAt)
  assert.equal(harness.state.revokedIds[0], '42')
  assert.equal(harness.state.audits.at(-1).eventType, 'invitation_revoked')
  assert.equal(harness.state.trace.filter(statement => statement === 'BEGIN').length, 2)
})

test('reports delivery cleanup failure without exposing the underlying error', async () => {
  let connectionCount = 0
  const service = createAdminInvitationService({
    pool: {
      connect: async () => {
        connectionCount += 1
        if (connectionCount > 1) throw new Error('private database details')
        return { async query() { return { rows: [] } }, release() {} }
      },
    },
    repository: {
      findUserById: async () => ({ id: '1', role: 'super_admin', status: 'active' }),
      findUserByEmail: async () => null,
      expirePendingAdminInvitations: async () => [],
      insertAdminInvitation: async () => ({
        id: '42',
        email: 'admin@example.test',
        first_name: 'Alex',
      }),
      revokeAdminInvitation: async () => null,
    },
    emailSender: { async sendEmail() { throw new Error('private email provider details') } },
    auditService: { async record() {} },
    frontendOrigin: 'https://carepoint.example',
  })
  await assert.rejects(service.createInvitation({
    fullName: 'Alex Admin',
    email: 'admin@example.test',
    actorUserId: '1',
  }), error => {
    assert.equal(error.name, 'AdminInvitationDeliveryError')
    assert.match(error.message, /could not be safely invalidated/)
    assert.doesNotMatch(error.message, /private/)
    return true
  })
})

test('revokes a pending invitation transactionally and records an audit event', async () => {
  const harness = makeHarness()
  await create(harness)
  const result = await harness.service.revokeInvitation({
    invitationId: '42',
    actorUserId: '1',
  })
  assert.deepEqual(result, { status: 'revoked' })
  assert.ok(harness.state.invitations[0].revokedAt)
  assert.equal(harness.state.audits.at(-1).eventType, 'invitation_revoked')
  assert.equal(harness.state.trace.at(-1), 'COMMIT')
})

test('returns a non-revealing result when an invitation cannot be revoked', async () => {
  const harness = makeHarness()
  const result = await harness.service.revokeInvitation({
    invitationId: '999',
    actorUserId: '1',
  })
  assert.deepEqual(result, { status: 'not_revocable' })
  assert.equal(harness.state.audits.length, 0)
  assert.equal(harness.state.trace.at(-1), 'COMMIT')
})

test('rolls back invitation and audit together when audit recording fails', async () => {
  const harness = makeHarness({ auditFailure: true })
  await assert.rejects(create(harness), /simulated audit failure/)
  assert.deepEqual(harness.state.invitations, [])
  assert.deepEqual(harness.state.audits, [])
  assert.equal(harness.state.messages.length, 0)
  assert.equal(harness.state.trace.at(-1), 'ROLLBACK')
})
