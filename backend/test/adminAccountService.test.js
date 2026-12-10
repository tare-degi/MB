import test from 'node:test'
import assert from 'node:assert/strict'
import {
  AdminAccountInputError,
  createAdminAccountService,
} from '../src/auth/adminAccountService.js'

const row = {
  id: '42',
  name: 'Ada Admin',
  email: 'ada@example.test',
  role: 'admin',
  status: 'active',
  createdAt: new Date('2032-05-13T07:08:09.000Z'),
  password_hash: 'must-not-escape',
  totp_secret_encrypted: 'must-not-escape',
  session_token: 'must-not-escape',
}

test('lists only safe Admin account fields and returns pagination metadata', async () => {
  const calls = []
  const service = createAdminAccountService({
    repository: {
      async listAdminAccounts(input) {
        calls.push(input)
        return { total: '31', accounts: [row] }
      },
    },
  })

  const result = await service.listAccounts({ page: '2', limit: '15' })
  assert.deepEqual(calls, [{ limit: 15, offset: 15 }])
  assert.deepEqual(result, {
    accounts: [{
      id: '42',
      name: 'Ada Admin',
      email: 'ada@example.test',
      role: 'ADMIN',
      status: 'active',
      createdAt: '2032-05-13T07:08:09.000Z',
    }],
    pagination: { page: 2, limit: 15, total: 31, totalPages: 3 },
  })
  assert.equal(JSON.stringify(result).includes('must-not-escape'), false)
})

test('defaults to the first page and a bounded page size', async () => {
  let received
  const service = createAdminAccountService({
    repository: {
      async listAdminAccounts(input) {
        received = input
        return { total: '0', accounts: [] }
      },
    },
  })
  assert.deepEqual(await service.listAccounts(), {
    accounts: [],
    pagination: { page: 1, limit: 20, total: 0, totalPages: 0 },
  })
  assert.deepEqual(received, { limit: 20, offset: 0 })
})

test('rejects malformed, nonpositive, excessive, and unsafe pagination values', async () => {
  const service = createAdminAccountService({
    repository: { async listAdminAccounts() { throw new Error('must not query') } },
  })
  for (const options of [
    { page: '0' },
    { page: '-1' },
    { page: '1.5' },
    { page: '1e2' },
    { page: '9007199254740991' },
    { limit: '0' },
    { limit: '101' },
    { limit: '01' },
    { limit: ['10'] },
  ]) {
    await assert.rejects(service.listAccounts(options), AdminAccountInputError)
  }
})

test('rejects repository records that do not represent Admin accounts', async () => {
  const service = createAdminAccountService({
    repository: {
      async listAdminAccounts() {
        return { total: '1', accounts: [{ ...row, role: 'super_admin' }] }
      },
    },
  })
  await assert.rejects(service.listAccounts(), /invalid account record/)
})

function statusHarness({
  status = 'inactive',
  role = 'admin',
  actorRole = 'super_admin',
  actorStatus = 'active',
  auditError,
} = {}) {
  const state = {
    users: new Map([
      ['77', { id: '77', role: actorRole, status: actorStatus }],
      ['42', { id: '42', role, status }],
    ]),
    sessions: [{ id: 'session-1', userId: '42', revoked: status !== 'active' }],
    audits: [],
  }
  const calls = []
  let transactionTail = Promise.resolve()

  const pool = {
    async connect() {
      let releaseLock
      let snapshot
      return {
        async query(statement) {
          calls.push(statement)
          if (statement === 'BEGIN') {
            const previous = transactionTail
            transactionTail = new Promise(resolve => { releaseLock = resolve })
            await previous
            snapshot = {
              users: new Map([...state.users].map(([id, user]) => [id, { ...user }])),
              sessions: state.sessions.map(session => ({ ...session })),
              audits: state.audits.map(event => ({ ...event, metadata: { ...event.metadata } })),
            }
          } else if (statement === 'ROLLBACK' && snapshot) {
            state.users = snapshot.users
            state.sessions = snapshot.sessions
            state.audits = snapshot.audits
          }
        },
        release() {
          releaseLock?.()
        },
      }
    },
  }
  const repository = {
    async listAdminAccounts() {
      return { total: '0', accounts: [] }
    },
    async findUserById(id, { queryable, forUpdate } = {}) {
      calls.push({ operation: 'findUserById', id: String(id), forUpdate, queryable })
      return state.users.get(String(id)) ?? null
    },
    async updateAdminAccountStatus({ userId, previousStatus, newStatus }, { queryable } = {}) {
      calls.push({ operation: 'updateAdminAccountStatus', userId, queryable })
      const user = state.users.get(String(userId))
      if (!queryable || user?.role !== 'admin' || user.status !== previousStatus) return null
      user.status = newStatus
      if (previousStatus === 'active' && newStatus !== 'active') {
        for (const session of state.sessions) {
          if (!session.revoked) session.revoked = true
        }
      }
      return { id: user.id, role: user.role, status: user.status }
    },
  }
  const auditService = {
    async record(event, { queryable } = {}) {
      calls.push({ operation: 'audit', queryable })
      state.audits.push({ ...event, metadata: { ...event.metadata } })
      if (auditError) throw auditError
    },
  }
  const service = createAdminAccountService({ pool, repository, auditService })
  return { service, state, calls }
}

test('activates an inactive Admin and records actor, target, action, and transition', async () => {
  const { service, state, calls } = statusHarness()
  assert.deepEqual(await service.activateAccount({ accountId: '42', actorUserId: '77' }), {
    id: '42',
    status: 'active',
  })
  assert.equal(state.users.get('42').status, 'active')
  assert.deepEqual(state.audits[0], {
    eventType: 'account_status_changed',
    userId: '77',
    success: true,
    ip: null,
    metadata: {
      targetUserId: '42',
      action: 'activated',
      previousStatus: 'inactive',
      newStatus: 'active',
    },
  })
  assert.deepEqual(calls.filter(call => typeof call === 'object' && call.operation === 'findUserById')
    .map(call => [call.id, call.forUpdate]), [['77', true], ['42', true]])
  assert.equal(calls.at(-1), 'COMMIT')
})

test('deactivates an active Admin in a locked transaction and records the transition', async () => {
  const { service, state } = statusHarness({ status: 'active' })
  assert.deepEqual(await service.deactivateAccount({ accountId: '42', actorUserId: '77', ip: '192.0.2.3' }), {
    id: '42',
    status: 'inactive',
  })
  assert.equal(state.users.get('42').status, 'inactive')
  assert.deepEqual(state.audits[0].metadata, {
    targetUserId: '42',
    action: 'deactivated',
    previousStatus: 'active',
    newStatus: 'inactive',
  })
  assert.equal(state.audits[0].userId, '77')
  assert.equal(state.audits[0].ip, '192.0.2.3')
  assert.equal(state.sessions[0].revoked, true)
})

test('repeated status requests are idempotent and do not write audit events', async () => {
  const active = statusHarness({ status: 'active' })
  assert.deepEqual(await active.service.activateAccount({ accountId: '42', actorUserId: '77' }), {
    id: '42',
    status: 'active',
  })
  assert.equal(active.state.audits.length, 0)

  const inactive = statusHarness()
  assert.deepEqual(await inactive.service.deactivateAccount({ accountId: '42', actorUserId: '77' }), {
    id: '42',
    status: 'inactive',
  })
  assert.equal(inactive.state.audits.length, 0)
})

test('rejects invalid IDs, missing accounts, non-Admin roles, and inactive actors', async () => {
  const harness = statusHarness()
  await assert.rejects(
    harness.service.activateAccount({ accountId: '9223372036854775808', actorUserId: '77' }),
    AdminAccountInputError,
  )
  await assert.rejects(
    harness.service.activateAccount({ accountId: '43', actorUserId: '77' }),
    { name: 'AdminAccountNotFoundError' },
  )
  for (const role of ['super_admin', 'patient', 'doctor', 'other']) {
    const target = statusHarness({ role })
    await assert.rejects(
      target.service.activateAccount({ accountId: '42', actorUserId: '77' }),
      { name: 'AdminAccountConflictError' },
    )
    assert.equal(target.state.users.get('42').status, 'inactive')
    assert.equal(target.state.audits.length, 0)
  }
  const inactiveActor = statusHarness({ actorStatus: 'inactive' })
  await assert.rejects(
    inactiveActor.service.activateAccount({ accountId: '42', actorUserId: '77' }),
    { name: 'AdminAccountAuthorizationError' },
  )
})

test('audit failure rolls back the status update', async () => {
  const harness = statusHarness({ auditError: new Error('audit storage unavailable') })
  await assert.rejects(
    harness.service.activateAccount({ accountId: '42', actorUserId: '77' }),
    /audit storage unavailable/,
  )
  assert.equal(harness.state.users.get('42').status, 'inactive')
  assert.equal(harness.state.audits.length, 0)
  assert.equal(harness.calls.at(-1), 'ROLLBACK')
})

test('serializes competing status operations under the mocked transaction lock', async () => {
  const { service, state } = statusHarness()
  const results = await Promise.all([
    service.activateAccount({ accountId: '42', actorUserId: '77' }),
    service.deactivateAccount({ accountId: '42', actorUserId: '77' }),
  ])
  assert.deepEqual(results, [
    { id: '42', status: 'active' },
    { id: '42', status: 'inactive' },
  ])
  assert.equal(state.users.get('42').status, 'inactive')
  assert.deepEqual(state.audits.map(event => event.metadata), [
    { targetUserId: '42', action: 'activated', previousStatus: 'inactive', newStatus: 'active' },
    { targetUserId: '42', action: 'deactivated', previousStatus: 'active', newStatus: 'inactive' },
  ])
})

test('reactivation does not restore sessions revoked by deactivation', async () => {
  const { service, state } = statusHarness({ status: 'active' })
  await service.deactivateAccount({ accountId: '42', actorUserId: '77' })
  assert.equal(state.sessions[0].revoked, true)

  await service.activateAccount({ accountId: '42', actorUserId: '77' })
  assert.equal(state.users.get('42').status, 'active')
  assert.equal(state.sessions[0].revoked, true)
})
