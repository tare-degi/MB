import test from 'node:test'
import assert from 'node:assert/strict'
import { createAuthRepository } from '../src/auth/authRepository.js'
import { withTransaction } from '../src/db/transaction.js'

function fakePool({ rows = [], result } = {}) {
  const calls = []
  return {
    calls,
    pool: {
      async query(text, values) {
        calls.push({ text, values })
        return result ?? { rows }
      },
    },
  }
}

test('uses injected database dependency and parameterizes user lookup', async () => {
  const fake = fakePool({ rows: [{ id: '42', email: 'person@example.test' }] })
  const repository = createAuthRepository({ pool: fake.pool })
  const found = await repository.findUserByEmail(' PERSON@example.test ')
  assert.equal(found.id, '42')
  assert.match(fake.calls[0].text, /lower\(u\.email\) = \$1/)
  assert.deepEqual(fake.calls[0].values, ['person@example.test'])
})

test('persists account status audit metadata through the existing JSONB insert', async () => {
  const fake = fakePool({ rows: [{ id: '1' }] })
  const repository = createAuthRepository({ pool: fake.pool })
  const metadata = {
    targetUserId: '42',
    action: 'deactivated',
    previousStatus: 'active',
    newStatus: 'inactive',
  }

  await repository.insertAuditEvent({
    userId: '77',
    eventType: 'account_status_changed',
    success: true,
    metadata,
  })

  assert.match(fake.calls[0].text, /INSERT INTO auth_audit_log \(user_id, event_type, success, ip, metadata\)/)
  assert.match(fake.calls[0].text, /VALUES \(\$1, \$2, \$3, \$4, \$5\)/)
  assert.deepEqual(fake.calls[0].values, ['77', 'account_status_changed', true, null, metadata])
})

test('preserves maximum PostgreSQL BIGINT IDs as decimal strings', async () => {
  const fake = fakePool({ rows: [{ id: '9223372036854775807' }] })
  const repository = createAuthRepository({ pool: fake.pool })
  await repository.findUserById(9223372036854775807n)
  assert.deepEqual(fake.calls[0].values, ['9223372036854775807'])
  await repository.findUserById('9223372036854775807')
  assert.deepEqual(fake.calls[1].values, ['9223372036854775807'])
})

test('locks Admin status updates to the existing role and expected previous status', async () => {
  const fake = fakePool()
  const repository = createAuthRepository({ pool: fake.pool })
  const client = {
    async query(text, values) {
      fake.calls.push({ text, values })
      return { rows: [{ id: '42', role: 'admin', status: 'inactive' }] }
    },
  }

  const updated = await repository.updateAdminAccountStatus({
    userId: '42',
    previousStatus: 'active',
    newStatus: 'inactive',
  }, { queryable: client })

  assert.deepEqual(updated, { id: '42', role: 'admin', status: 'inactive' })
  assert.match(fake.calls[0].text, /UPDATE users[\s\S]*WHERE id = \$1[\s\S]*role = 'admin'[\s\S]*status = \$2/)
  assert.match(fake.calls[0].text, /SET status = \$3/)
  assert.deepEqual(fake.calls[0].values, ['42', 'active', 'inactive'])
  await assert.rejects(repository.updateAdminAccountStatus({
    userId: '42', previousStatus: 'inactive', newStatus: 'active',
  }), /requires a transaction client/)
  await assert.rejects(repository.updateAdminAccountStatus({
    userId: '42', previousStatus: 'inactive', newStatus: 'deleted',
  }, { queryable: client }), /status transition is invalid/)
})

test('Doctor invitation repository methods persist normalized data and resolve pending records', async () => {
  const calls = []
  const client = {
    async query(text, values) {
      calls.push({ text, values })
      if (/INSERT INTO doctor_invitations/i.test(text)) {
        return { rows: [{ id: '42', email: 'doctor@example.test' }] }
      }
      if (/ORDER BY created_at DESC/i.test(text)) {
        return { rows: [{ id: '42', invited_by_email: 'admin@example.test' }] }
      }
      if (/SELECT id::text AS id, email, first_name, last_name, phone\s+FROM/i.test(text)) {
        return { rows: [{ id: '42' }] }
      }
      if (/UPDATE doctor_invitations/i.test(text)) return { rows: [{ id: '42' }] }
      throw new Error('Unexpected repository query')
    },
  }
  const pool = {
    async query(text, values) {
      return client.query(text, values)
    },
  }
  const repository = createAuthRepository({ pool })
  const expiresAt = new Date('2032-05-13T07:08:09.000Z')
  const now = new Date('2032-05-06T07:08:09.000Z')

  await repository.insertDoctorInvitation({
    email: ' DOCTOR@example.test ',
    firstName: ' Ada ',
    lastName: ' Okafor ',
    phone: ' +251 911 234 567 ',
    tokenHash: 'a'.repeat(64),
    invitedByUserId: '7',
    invitedByEmail: ' ADMIN@example.test ',
    expiresAt,
  }, { queryable: client })
  await repository.findPendingDoctorInvitationByEmail('DOCTOR@example.test', now, { queryable: client })
  await repository.expirePendingDoctorInvitations('DOCTOR@example.test', now, { queryable: client })
  await repository.revokeDoctorInvitation('42', now, { queryable: client })
  await repository.listDoctorInvitations(50, { queryable: client })

  assert.match(calls[0].text, /INSERT INTO doctor_invitations/)
  assert.deepEqual(calls[0].values, [
    'doctor@example.test',
    'Ada',
    'Okafor',
    '+251 911 234 567',
    'a'.repeat(64),
    '7',
    'admin@example.test',
    expiresAt,
  ])
  assert.match(calls[1].text, /expires_at > \$2/)
  assert.deepEqual(calls[1].values, ['doctor@example.test', now])
  assert.match(calls[2].text, /expires_at <= \$2/)
  assert.match(calls[2].text, /SET revoked_at/)
  assert.deepEqual(calls[2].values, ['doctor@example.test', now])
  assert.match(calls[3].text, /WHERE id = \$1\s+AND accepted_at IS NULL\s+AND revoked_at IS NULL/)
  assert.deepEqual(calls[3].values, ['42', now])
  assert.match(calls[4].text, /SELECT id::text AS id, email, first_name, last_name, phone,/)
  assert.match(calls[4].text, /ORDER BY created_at DESC, id DESC\s+LIMIT \$1/)
  assert.deepEqual(calls[4].values, [50])
  await assert.rejects(repository.listDoctorInvitations(0, { queryable: client }), /list size is invalid/)
  await assert.rejects(repository.listDoctorInvitations(51), /list size is invalid/)
  await assert.rejects(repository.listDoctorInvitations('42'), /list size is invalid/)
  await assert.rejects(repository.expirePendingDoctorInvitations('doctor@example.test', now), /requires a transaction client/)
  await assert.rejects(repository.revokeDoctorInvitation('42', now), /requires a transaction client/)
})

test('Doctor invitation token lookup uses only the supplied hash and returns validation fields', async () => {
  const row = {
    id: '42',
    email: 'doctor@example.test',
    first_name: 'Ada',
    last_name: 'Okafor',
    expires_at: new Date('2032-05-13T07:08:09.000Z'),
    accepted_user_id: null,
    accepted_at: null,
    revoked_at: null,
  }
  const fake = fakePool({ rows: [row] })
  const repository = createAuthRepository({ pool: fake.pool })
  const tokenHash = 'a'.repeat(64)

  assert.deepEqual(await repository.findDoctorInvitationByTokenHash(tokenHash), row)
  assert.match(fake.calls[0].text, /SELECT id::text AS id, email, first_name, last_name, phone, created_at, expires_at/)
  assert.match(fake.calls[0].text, /WHERE token_hash = \$1/)
  assert.deepEqual(fake.calls[0].values, [tokenHash])
  assert.doesNotMatch(fake.calls[0].text, /token_hash\s*,|invited_by/)
})

test('Doctor invitation acceptance repository locks rows and conditionally consumes once', async () => {
  const calls = []
  const row = { id: '42', email: 'doctor@example.test' }
  const client = {
    async query(text, values) {
      calls.push({ text, values })
      if (/SELECT id::text AS id, email, first_name, last_name, phone, created_at, expires_at/.test(text)) {
        return { rows: [row] }
      }
      return { rows: [{ id: '42', accepted_user_id: '88' }] }
    },
  }
  const repository = createAuthRepository({ pool: fakePool().pool })
  const tokenHash = 'b'.repeat(64)
  assert.deepEqual(await repository.findDoctorInvitationByTokenHash(tokenHash, {
    queryable: client,
    forUpdate: true,
  }), row)
  const acceptedAt = new Date('2032-05-06T07:08:09.000Z')
  await repository.acceptDoctorInvitation('42', '88', acceptedAt, { queryable: client })

  assert.match(calls[0].text, /WHERE token_hash = \$1[\s\S]*FOR UPDATE/)
  assert.deepEqual(calls[0].values, [tokenHash])
  assert.match(calls[1].text, /accepted_user_id IS NULL[\s\S]*revoked_at IS NULL[\s\S]*expires_at > \$3/)
  assert.deepEqual(calls[1].values, ['42', '88', acceptedAt])
  await assert.rejects(repository.findDoctorInvitationByTokenHash(tokenHash, {
    forUpdate: true,
  }), /requires a transaction client/)
  await assert.rejects(repository.acceptDoctorInvitation('42', '88', acceptedAt), /requires a transaction client/)
})

test('Doctor invitation acceptance creates only a pending approval profile', async () => {
  const fake = fakePool({ rows: [{
    id: '91',
    user_id: '88',
    approval_status: 'pending',
    directory_status: 'available',
  }] })
  const repository = createAuthRepository({ pool: fake.pool })
  assert.deepEqual(await repository.insertDoctorProfile({
    userId: '88',
    approvalStatus: 'pending',
  }), {
    id: '91',
    user_id: '88',
    approval_status: 'pending',
    directory_status: 'available',
  })
  assert.match(fake.calls[0].text, /INSERT INTO doctor_profiles \(user_id, approval_status\)/)
  assert.deepEqual(fake.calls[0].values, ['88', 'pending'])
  await assert.rejects(repository.insertDoctorProfile({
    userId: '88',
    approvalStatus: 'approved',
  }), /must start pending approval/)
})

test('accepts safe number IDs but rejects unsafe, nonpositive, and out-of-range IDs before querying', async () => {
  const fake = fakePool({ rows: [{ id: '9007199254740991' }] })
  const repository = createAuthRepository({ pool: fake.pool })
  await repository.findUserById(Number.MAX_SAFE_INTEGER)
  assert.deepEqual(fake.calls[0].values, ['9007199254740991'])
  await assert.rejects(repository.findUserById(Number.MAX_SAFE_INTEGER + 1), /positive PostgreSQL BIGINT/)
  await assert.rejects(repository.findUserById('9223372036854775808'), /positive PostgreSQL BIGINT/)
  await assert.rejects(repository.findUserById(0), /positive PostgreSQL BIGINT/)
  assert.equal(fake.calls.length, 1)
})

test('password-reset and user-session revocation queries are parameterized and preserve BIGINT identifiers', async () => {
  const fake = fakePool({ rows: [{ id: '9223372036854775807' }] })
  const repository = createAuthRepository({ pool: fake.pool })
  const timestamp = new Date('2032-05-06T07:08:09.000Z')
  const tokenHash = 'a'.repeat(64)
  await repository.insertPasswordReset({ userId: '9223372036854775807', tokenHash, expiresAt: new Date(timestamp.getTime() + 60_000) })
  assert.match(fake.calls[0].text, /INSERT INTO auth_password_resets/)
  assert.deepEqual(fake.calls[0].values.slice(0, 2), ['9223372036854775807', tokenHash])

  await repository.findPasswordResetByTokenHash(tokenHash, { forUpdate: true })
  assert.match(fake.calls[1].text, /FOR UPDATE OF r/)
  assert.deepEqual(fake.calls[1].values, [tokenHash])

  await repository.consumePasswordReset('9223372036854775807', timestamp)
  assert.match(fake.calls[2].text, /consumed_at IS NULL[\s\S]*expires_at > \$2/)
  assert.deepEqual(fake.calls[2].values, ['9223372036854775807', timestamp])

  await repository.revokeUserSessions('9223372036854775807', timestamp)
  assert.match(fake.calls[3].text, /UPDATE auth_sessions[\s\S]*WHERE user_id = \$1[\s\S]*revoked_at IS NULL/)
  assert.deepEqual(fake.calls[3].values, ['9223372036854775807', timestamp])
})

test('parameterizes inserts and returns BIGINT identifiers as strings', async () => {
  const fake = fakePool({ rows: [{ id: '9223372036854775807', role: 'patient' }] })
  const repository = createAuthRepository({ pool: fake.pool })
  const created = await repository.insertUser({
    email: ' PATIENT@example.test ', passwordHash: '$argon2id$hash',
    firstName: 'Pat', lastName: 'Example', role: 'patient',
  })
  assert.equal(created.id, '9223372036854775807')
  assert.match(fake.calls[0].text, /VALUES \(\$1, \$2, \$3, \$4, \$5, \$6, \$7\)/)
  assert.deepEqual(fake.calls[0].values, [
    'patient@example.test', '$argon2id$hash', 'Pat', 'Example', null, 'patient', 'active',
  ])
  assert.doesNotMatch(fake.calls[0].text, /PATIENT@example\.test|\$argon2id/)
})

test('accepts the Super Admin role in the shared role allowlist and parameterizes insertion', async () => {
  const fake = fakePool({ rows: [{ id: '7', role: 'super_admin' }] })
  const repository = createAuthRepository({ pool: fake.pool })
  const created = await repository.insertUser({
    email: 'admin@example.test', passwordHash: '$argon2id$hash',
    firstName: 'Super', lastName: 'Admin', role: 'super_admin',
  })
  assert.equal(created.role, 'super_admin')
  assert.equal(fake.calls.length, 1)
  assert.deepEqual(fake.calls[0].values, [
    'admin@example.test', '$argon2id$hash', 'Super', 'Admin', null, 'super_admin', 'active',
  ])
})

test('finds an existing Super Admin through the supplied transaction queryable', async () => {
  const fake = fakePool({ rows: [{ id: '7' }] })
  const repository = createAuthRepository({ pool: fake.pool })
  const transactionClient = {
    async query(text, values) {
      fake.calls.push({ text, values })
      return { rows: [{ id: '7' }] }
    },
  }

  const found = await repository.findSuperAdmin({ queryable: transactionClient })

  assert.equal(found.id, '7')
  assert.match(fake.calls[0].text, /FROM users[\s\S]*WHERE role = 'super_admin'/)
  assert.equal(fake.calls[0].values, undefined)
})

test('lists a bounded Admin-only page with matching total and safe selected columns', async () => {
  const expected = {
    total: '1',
    accounts: [{
      id: '42',
      name: 'Ada Admin',
      email: 'ada@example.test',
      role: 'admin',
      status: 'active',
      createdAt: new Date('2032-05-13T07:08:09.000Z'),
    }],
  }
  const fake = fakePool({ rows: [expected] })
  const repository = createAuthRepository({ pool: fake.pool })

  assert.deepEqual(await repository.listAdminAccounts({ limit: 25, offset: 25 }), expected)
  assert.match(fake.calls[0].text, /FROM users\s+WHERE role = 'admin'/)
  assert.match(fake.calls[0].text, /count\(\*\)::text FROM admin_accounts/)
  assert.match(fake.calls[0].text, /ORDER BY created_at DESC, ordering_id DESC\s+LIMIT \$1 OFFSET \$2/)
  assert.doesNotMatch(fake.calls[0].text, /password_hash|totp_secret|auth_sessions|admin_invitations/)
  assert.deepEqual(fake.calls[0].values, [25, 25])

  await assert.rejects(repository.listAdminAccounts({ limit: 101, offset: 0 }), /page size is invalid/)
  await assert.rejects(repository.listAdminAccounts({ limit: 25, offset: -1 }), /offset is invalid/)
  assert.equal(fake.calls.length, 1)
})

function invitationInput(overrides = {}) {
  return {
    email: ' ADMIN@example.test ',
    firstName: 'Ada',
    lastName: 'Admin',
    tokenHash: 'a'.repeat(64),
    invitedByUserId: '9',
    invitedByEmail: ' SUPER@example.test ',
    expiresAt: new Date('2032-05-07T07:08:09.000Z'),
    ...overrides,
  }
}

test('creates an Admin-only invitation with normalized emails and only the token hash', async () => {
  const fake = fakePool({ rows: [{ id: '12', email: 'admin@example.test', invited_role: 'admin' }] })
  const repository = createAuthRepository({ pool: fake.pool })
  const result = await repository.insertAdminInvitation({
    ...invitationInput(),
    invitedRole: 'super_admin',
    role: 'super_admin',
  })

  assert.equal(result.invited_role, 'admin')
  assert.match(fake.calls[0].text, /INSERT INTO admin_invitations/)
  assert.match(fake.calls[0].text, /VALUES \(\$1, \$2, \$3, 'admin', \$4, \$5, \$6, \$7\)/)
  assert.doesNotMatch(fake.calls[0].text, /invitedRole|super_admin/)
  assert.deepEqual(fake.calls[0].values, [
    'admin@example.test',
    'Ada',
    'Admin',
    'a'.repeat(64),
    '9',
    'super@example.test',
    new Date('2032-05-07T07:08:09.000Z'),
  ])
  assert.equal('token_hash' in result, false)
  assert.equal(fake.calls[0].values.includes('raw-invitation-token'), false)
})

test('looks up an invitation by token hash and can lock it with a transaction client', async () => {
  const invitation = { id: '12', email: 'admin@example.test', invited_role: 'admin' }
  const fake = fakePool({ rows: [invitation] })
  const repository = createAuthRepository({ pool: fake.pool })
  const transactionClient = {
    async query(text, values) {
      fake.calls.push({ text, values })
      return { rows: [invitation] }
    },
  }

  const found = await repository.findAdminInvitationByTokenHash('b'.repeat(64), {
    queryable: transactionClient,
    forUpdate: true,
  })

  assert.equal(found.id, '12')
  assert.match(fake.calls[0].text, /WHERE token_hash = \$1[\s\S]*FOR UPDATE/)
  assert.deepEqual(fake.calls[0].values, ['b'.repeat(64)])
  assert.equal('token_hash' in found, false)
  await assert.rejects(
    repository.findAdminInvitationByTokenHash('b'.repeat(64), { forUpdate: true }),
    /requires a transaction client/,
  )
  await assert.rejects(repository.findAdminInvitationByTokenHash('raw-token'), /SHA-256 hex digest/)
})

test('usable invitation lookup excludes expired invitations', async () => {
  const now = new Date('2032-05-06T07:08:09.000Z')
  const fake = fakePool({ rows: [] })
  const repository = createAuthRepository({ pool: fake.pool })

  assert.equal(await repository.findAdminInvitationByTokenHash('c'.repeat(64), { now }), null)

  assert.match(fake.calls[0].text, /accepted_at IS NULL/)
  assert.match(fake.calls[0].text, /revoked_at IS NULL/)
  assert.match(fake.calls[0].text, /expires_at > \$2/)
  assert.deepEqual(fake.calls[0].values, ['c'.repeat(64), now])
})

test('usable invitation lookup excludes revoked and accepted invitations', async () => {
  const now = new Date('2032-05-06T07:08:09.000Z')
  const fake = fakePool({ rows: [] })
  const repository = createAuthRepository({ pool: fake.pool })

  assert.equal(await repository.findAdminInvitationByTokenHash('d'.repeat(64), { now }), null)
  assert.match(fake.calls[0].text, /accepted_at IS NULL/)
  assert.match(fake.calls[0].text, /revoked_at IS NULL/)
  assert.match(fake.calls[0].text, /expires_at > \$2/)
})

test('accepts a live invitation once and rejects a repeated acceptance', async () => {
  const accepted = { id: '12', accepted_user_id: '44', invited_role: 'admin' }
  let acceptanceCount = 0
  const fake = fakePool({
    result: undefined,
  })
  fake.pool.query = async (text, values) => {
    fake.calls.push({ text, values })
    acceptanceCount += 1
    return { rows: acceptanceCount === 1 ? [accepted] : [] }
  }
  const repository = createAuthRepository({ pool: fake.pool })
  const acceptedAt = new Date('2032-05-06T07:08:09.000Z')
  const transactionClient = {
    async query(text, values) {
      return fake.pool.query(text, values)
    },
  }

  assert.equal((await repository.acceptAdminInvitation('12', '44', acceptedAt, { queryable: transactionClient })).accepted_user_id, '44')
  assert.equal(await repository.acceptAdminInvitation('12', '44', acceptedAt, { queryable: transactionClient }), null)
  assert.equal(fake.calls.length, 2)
  for (const call of fake.calls) {
    assert.match(call.text, /accepted_at IS NULL/)
    assert.match(call.text, /revoked_at IS NULL/)
    assert.match(call.text, /expires_at > \$3/)
    assert.deepEqual(call.values, ['12', '44', acceptedAt])
  }
})

test('revokes an invitation only while it is unaccepted and unrevoked', async () => {
  const fake = fakePool({ rows: [{ id: '12', revoked_at: new Date('2032-05-06T07:08:09.000Z') }] })
  const repository = createAuthRepository({ pool: fake.pool })
  const revokedAt = new Date('2032-05-06T07:08:09.000Z')

  const result = await repository.revokeAdminInvitation('12', revokedAt)

  assert.equal(result.id, '12')
  assert.match(fake.calls[0].text, /accepted_at IS NULL/)
  assert.match(fake.calls[0].text, /revoked_at IS NULL/)
  assert.match(fake.calls[0].text, /GREATEST\(\$2::timestamptz, created_at\)/)
  assert.deepEqual(fake.calls[0].values, ['12', revokedAt])
})

test('expires pending invitations for an email without touching live or accepted rows', async () => {
  const fake = fakePool({ rows: [{ id: '12' }, { id: '13' }] })
  const repository = createAuthRepository({ pool: fake.pool })
  const expiredAt = new Date('2032-05-06T07:08:09.000Z')
  const transactionClient = {
    async query(text, values) {
      fake.calls.push({ text, values })
      return { rows: [{ id: '12' }, { id: '13' }] }
    },
  }

  assert.deepEqual(
    await repository.expirePendingAdminInvitations(' ADMIN@example.test ', expiredAt, { queryable: transactionClient }),
    ['12', '13'],
  )
  assert.match(fake.calls[0].text, /lower\(email\) = \$1/)
  assert.match(fake.calls[0].text, /accepted_at IS NULL/)
  assert.match(fake.calls[0].text, /revoked_at IS NULL/)
  assert.match(fake.calls[0].text, /expires_at <= \$2/)
  assert.match(fake.calls[0].text, /GREATEST\(\$2::timestamptz, created_at\)/)
  assert.deepEqual(fake.calls[0].values, [
    'admin@example.test',
    expiredAt,
  ])
})

test('resolves expired invitations before inserting a replacement in one transaction', async () => {
  const calls = []
  const client = {
    async query(text, values) {
      calls.push({ text, values })
      if (text === 'BEGIN' || text === 'COMMIT' || text === 'ROLLBACK') return { rows: [] }
      if (text.includes('UPDATE admin_invitations')) return { rows: [{ id: '10' }] }
      if (text.includes('INSERT INTO admin_invitations')) {
        return { rows: [{ id: '11', email: 'admin@example.test', invited_role: 'admin' }] }
      }
      throw new Error('Unexpected query in invitation replacement test.')
    },
    release() {},
  }
  const pool = {
    async query(text, values) {
      calls.push({ text, values })
      throw new Error('Invitation replacement must use the transaction client.')
    },
    async connect() { return client },
  }
  const repository = createAuthRepository({ pool })
  const invitation = invitationInput()
  const now = new Date('2032-05-06T07:08:09.000Z')

  const created = await withTransaction(pool, async (queryable) => {
    const expired = await repository.expirePendingAdminInvitations(invitation.email, now, { queryable })
    assert.deepEqual(expired, ['10'])
    return repository.insertAdminInvitation(invitation, { queryable })
  })

  assert.equal(created.id, '11')
  const updateIndex = calls.findIndex((call) => call.text.includes('UPDATE admin_invitations'))
  const insertIndex = calls.findIndex((call) => call.text.includes('INSERT INTO admin_invitations'))
  assert.ok(updateIndex > calls.findIndex((call) => call.text === 'BEGIN'))
  assert.ok(insertIndex > updateIndex)
  assert.ok(calls.some((call) => call.text === 'COMMIT'))
})

test('duplicate pending invitations are rejected by the existing database unique constraint', async () => {
  const duplicateError = new Error('duplicate key value violates unique constraint')
  const fake = fakePool({ result: Promise.reject(duplicateError) })
  const repository = createAuthRepository({ pool: fake.pool })

  await assert.rejects(repository.insertAdminInvitation(invitationInput()), duplicateError)
  assert.match(fake.calls[0].text, /INSERT INTO admin_invitations/)
  assert.doesNotMatch(fake.calls[0].text, /ON CONFLICT|DO UPDATE|DO NOTHING/i)
})

test('failed invitation acceptance rolls back the surrounding transaction', async () => {
  const calls = []
  const client = {
    async query(text, values) {
      calls.push({ text, values })
      if (text === 'BEGIN' || text === 'COMMIT' || text === 'ROLLBACK') return { rows: [] }
      if (text.includes('UPDATE admin_invitations')) return { rows: [] }
      throw new Error('Unexpected query in failed acceptance test.')
    },
    release() {},
  }
  const pool = {
    async query() { throw new Error('Acceptance must use its transaction client.') },
    async connect() { return client },
  }
  const repository = createAuthRepository({ pool })
  const acceptedAt = new Date('2032-05-06T07:08:09.000Z')

  await assert.rejects(
    withTransaction(pool, async (queryable) => {
      const accepted = await repository.acceptAdminInvitation('12', '44', acceptedAt, { queryable })
      if (!accepted) throw new Error('Invitation is no longer usable.')
    }),
    /Invitation is no longer usable/,
  )
  assert.ok(calls.some((call) => call.text === 'ROLLBACK'))
  assert.equal(calls.some((call) => call.text === 'COMMIT'), false)
})

test('rejects unknown roles before querying the database', async () => {
  const fake = fakePool()
  const repository = createAuthRepository({ pool: fake.pool })
  await assert.rejects(repository.insertUser({
    email: 'admin@example.test', passwordHash: '$argon2id$hash',
    firstName: 'Super', lastName: 'Admin', role: 'owner',
  }), /User role is invalid/)
  assert.equal(fake.calls.length, 0)
})

test('verification-code persistence accepts only email channel and supported purposes', async () => {
  const fake = fakePool({ rows: [{ id: '7' }] })
  const repository = createAuthRepository({ pool: fake.pool })
  const expiry = new Date('2030-01-01T00:00:00.000Z')
  const codeHmac = Buffer.alloc(32, 1)
  await repository.insertVerificationCode({
    userId: '8', purpose: 'email_verification', channel: 'email',
    destination: ' USER@example.test ', codeHmac, hmacKeyVersion: 1, expiresAt: expiry,
  })
  assert.deepEqual(fake.calls[0].values.slice(0, 6), [
    '8', 'email_verification', 'email', 'user@example.test', codeHmac, 1,
  ])
  await assert.rejects(repository.insertVerificationCode({
    userId: '8', purpose: 'password_reset', channel: 'sms', destination: '555',
    codeHmac, hmacKeyVersion: 1, expiresAt: expiry,
  }), /email purpose and channel/)
  assert.equal(fake.calls.length, 1)
})

test('admin 2FA challenge lookup and invalidation are parameterized and preserve BIGINT identifiers', async () => {
  const challengeHash = 'c'.repeat(64)
  const timestamp = new Date('2032-05-06T07:08:09.000Z')
  const fake = fakePool({ rows: [{ id: '5', user_id: '9223372036854775807' }] })
  const repository = createAuthRepository({ pool: fake.pool })

  await repository.findAdminTwoFactorChallenge(challengeHash, { forUpdate: true })
  assert.match(fake.calls[0].text, /FROM auth_verification_codes AS c/)
  assert.match(fake.calls[0].text, /c\.purpose = 'admin_login_2fa'/)
  assert.match(fake.calls[0].text, /FOR UPDATE OF c, u/)
  assert.deepEqual(fake.calls[0].values, [challengeHash])

  await assert.rejects(
    repository.findAdminTwoFactorChallenge('not-a-digest'),
    /SHA-256 hex digest/,
  )

  fake.calls.length = 0
  const consumed = await repository.consumeAdminTwoFactorChallenges('9223372036854775807', timestamp)
  assert.deepEqual(consumed, ['5'])
  assert.match(fake.calls[0].text, /UPDATE auth_verification_codes[\s\S]*SET consumed_at = GREATEST\(\$2::timestamptz, created_at\)[\s\S]*purpose = 'admin_login_2fa'[\s\S]*consumed_at IS NULL/)
  assert.deepEqual(fake.calls[0].values, ['9223372036854775807', timestamp])
})

test('session insertion persists the supplied admin 2FA timestamp without database-time adjustment', async () => {
  const timestamp = new Date('2032-05-06T07:08:09.000Z')
  const fake = fakePool({ rows: [{ id: '9' }] })
  const repository = createAuthRepository({ pool: fake.pool })
  await repository.insertSession({
    userId: '12',
    tokenHash: 'a'.repeat(64),
    csrfTokenHash: 'b'.repeat(64),
    twoFactorAt: timestamp,
    expiresAt: new Date(timestamp.getTime() + 60_000),
  })
  assert.match(fake.calls[0].text, /VALUES \(\$1, \$2, \$3, \$4, \$5\)/)
  assert.doesNotMatch(fake.calls[0].text, /GREATEST|now\(\)/)
  assert.deepEqual(fake.calls[0].values, [
    '12',
    'a'.repeat(64),
    'b'.repeat(64),
    timestamp,
    new Date(timestamp.getTime() + 60_000),
  ])
})

test('session insertion preserves null 2FA timestamps for patient and doctor sessions', async () => {
  const timestamp = new Date('2032-05-06T07:08:09.000Z')
  const fake = fakePool({ rows: [{ id: '9' }] })
  const repository = createAuthRepository({ pool: fake.pool })

  await repository.insertSession({
    userId: '12',
    tokenHash: 'a'.repeat(64),
    csrfTokenHash: 'b'.repeat(64),
    twoFactorAt: null,
    expiresAt: new Date(timestamp.getTime() + 60_000),
  })

  assert.match(fake.calls[0].text, /VALUES \(\$1, \$2, \$3, \$4, \$5\)/)
  assert.equal(fake.calls[0].values[3], null)
})

test('does not provide role promotion or account workflows', () => {
  const fake = fakePool()
  const repository = createAuthRepository({ pool: fake.pool })
  assert.equal('promoteUser' in repository, false)
  assert.equal('registerPatient' in repository, false)
  assert.equal('login' in repository, false)
})
