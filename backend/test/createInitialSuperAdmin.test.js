import test from 'node:test'
import assert from 'node:assert/strict'
import {
  createInitialSuperAdmin,
  InitialSuperAdminBootstrapError,
} from '../scripts/createInitialSuperAdmin.js'
import { verifyPassword } from '../src/auth/password.js'

const validCredentials = () => ({
  fullName: 'Ada Lovelace',
  email: ' ADA@example.test ',
  password: 'StrongPass9!',
})

function createHarness({
  migrationApplied = true,
  existingSuperAdmin = null,
  insertError = null,
  auditError = null,
  passwordHasher,
} = {}) {
  const calls = []
  const client = {
    async query(text, values) {
      calls.push({ kind: 'query', text, values })
      if (text === 'BEGIN' || text === 'COMMIT' || text === 'ROLLBACK') return { rows: [] }
      if (text.includes('pg_advisory_xact_lock')) return { rows: [] }
      if (text.includes('FROM schema_migrations')) {
        return { rows: migrationApplied
          ? [{ name: '0004_auth_roles_and_account_management' }]
          : [] }
      }
      throw new Error('Unexpected query in bootstrap test.')
    },
    release(error) {
      calls.push({ kind: 'release', error })
    },
  }
  const pool = {
    async connect() {
      calls.push({ kind: 'connect' })
      return client
    },
  }
  const repository = {
    async findSuperAdmin(options) {
      calls.push({ kind: 'find-super-admin', options })
      return existingSuperAdmin
    },
    async insertUser(user, options) {
      calls.push({ kind: 'insert-user', user, options })
      if (insertError) throw insertError
      return { id: '42', email: user.email, role: user.role }
    },
  }
  const auditService = {
    async record(event, options) {
      calls.push({ kind: 'audit', event, options })
      if (auditError) throw auditError
    },
  }
  const output = []
  const run = (overrides = {}) => createInitialSuperAdmin({
    isTTY: true,
    prompt: async () => validCredentials(),
    output: (message) => output.push(message),
    pool,
    repository,
    auditService,
    ...(passwordHasher ? { passwordHasher } : {}),
    ...overrides,
  })
  return { calls, output, run }
}

test('creates the first Super Admin under an advisory lock in one transaction', async () => {
  const { calls, output, run } = createHarness({
    passwordHasher: async () => '$argon2id$encoded-hash',
  })
  const user = await run()
  const lockIndex = calls.findIndex((call) => call.kind === 'query' && call.text.includes('pg_advisory_xact_lock'))
  const ledgerIndex = calls.findIndex((call) => call.kind === 'query' && call.text.includes('FROM schema_migrations'))
  const lookupIndex = calls.findIndex((call) => call.kind === 'find-super-admin')
  const insertIndex = calls.findIndex((call) => call.kind === 'insert-user')
  const auditIndex = calls.findIndex((call) => call.kind === 'audit')

  assert.equal(user.role, 'super_admin')
  assert.ok(lockIndex > calls.findIndex((call) => call.text === 'BEGIN'))
  assert.ok(ledgerIndex > lockIndex)
  assert.ok(lookupIndex > ledgerIndex)
  assert.ok(insertIndex > lookupIndex)
  assert.ok(auditIndex > insertIndex)
  assert.ok(calls.some((call) => call.kind === 'query' && call.text === 'COMMIT'))
  assert.deepEqual(calls[lockIndex].values, [0x43505254, 1])
  assert.deepEqual(calls[insertIndex].user, {
    email: 'ada@example.test',
    passwordHash: '$argon2id$encoded-hash',
    firstName: 'Ada',
    lastName: 'Lovelace',
    role: 'super_admin',
    status: 'active',
  })
  assert.deepEqual(calls[auditIndex].event, {
    eventType: 'initial_super_admin_created',
    userId: '42',
    success: true,
    metadata: { role: 'super_admin' },
  })
  assert.deepEqual(output, [
    'Initial Super Admin created for ada@example.test. Sign in at /admin/login and complete email OTP verification.',
  ])
})

test('uses the existing password hasher and never outputs or audits the plaintext password', async () => {
  const secret = 'StrongPass9!'
  const { calls, output, run } = createHarness()
  await run({ prompt: async () => ({ ...validCredentials(), password: secret }) })

  const outputText = output.join('\n')
  const auditText = JSON.stringify(calls.find((call) => call.kind === 'audit').event)
  const insert = calls.find((call) => call.kind === 'insert-user')
  assert.match(insert.user.passwordHash, /^\$argon2id\$/)
  assert.equal(await verifyPassword(secret, insert.user.passwordHash), true)
  assert.equal(outputText.includes(secret), false)
  assert.equal(auditText.includes(secret), false)
  assert.equal(calls.some((call) => call.values?.includes(secret)), false)
})

test('refuses creation when a Super Admin already exists', async () => {
  const { calls, run } = createHarness({ existingSuperAdmin: { id: '9' } })
  await assert.rejects(run(), /A Super Admin already exists/)
  assert.equal(calls.some((call) => call.kind === 'insert-user'), false)
  assert.equal(calls.some((call) => call.kind === 'audit'), false)
  assert.ok(calls.some((call) => call.kind === 'query' && call.text === 'ROLLBACK'))
})

test('refuses creation when migration 0004 is not recorded', async () => {
  const { calls, run } = createHarness({ migrationApplied: false })
  await assert.rejects(run(), /Migration 0004 is not recorded/)
  assert.equal(calls.some((call) => call.kind === 'insert-user'), false)
  assert.ok(calls.some((call) => call.kind === 'query' && call.text === 'ROLLBACK'))
})

test('rolls back insertion when user creation fails', async () => {
  const failure = new Error('insert failed')
  const { calls, run } = createHarness({ insertError: failure })
  await assert.rejects(run(), failure)
  assert.ok(calls.some((call) => call.kind === 'query' && call.text === 'ROLLBACK'))
  assert.equal(calls.some((call) => call.kind === 'query' && call.text === 'COMMIT'), false)
})

test('rolls back account creation when audit recording fails', async () => {
  const failure = new Error('audit failed')
  const { calls, run } = createHarness({ auditError: failure })
  await assert.rejects(run(), failure)
  assert.ok(calls.some((call) => call.kind === 'query' && call.text === 'ROLLBACK'))
  assert.equal(calls.some((call) => call.kind === 'query' && call.text === 'COMMIT'), false)
})

test('requires a TTY before prompting or opening a database connection', async () => {
  const { calls, run } = createHarness()
  let promptCalled = false
  await assert.rejects(run({
    isTTY: false,
    prompt: async () => { promptCalled = true; return validCredentials() },
  }), InitialSuperAdminBootstrapError)
  assert.equal(promptCalled, false)
  assert.equal(calls.length, 0)
})

test('does not create sessions or bypass OTP login', async () => {
  const { calls, run } = createHarness()
  await run()
  assert.equal(calls.some((call) => call.kind === 'session'), false)
  assert.equal(calls.some((call) => call.kind === 'audit'
    && call.event.eventType === 'login_succeeded'), false)
})
