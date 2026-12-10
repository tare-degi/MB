import test from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import createApp from '../src/app.js'
import { createAuthMiddleware } from '../src/auth/authMiddleware.js'
import {
  AdminAccountInputError,
  createAdminAccountService,
} from '../src/auth/adminAccountService.js'

async function withApp(app, callback) {
  const server = createServer(app)
  await new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', resolve)
  })
  try {
    await callback(`http://127.0.0.1:${server.address().port}`)
  } finally {
    await new Promise((resolve, reject) => {
      server.close(error => error ? reject(error) : resolve())
    })
  }
}

function createHarness({ role = 'super_admin', accounts, total = '2', listingError } = {}) {
  const calls = []
  const authMiddleware = createAuthMiddleware({
    sessionService: {
      async getSession(token) {
        if (token !== 'valid-session') return null
        return {
          id: 'session-1',
          userId: '77',
          role,
          status: 'active',
          twoFactorAt: new Date(),
        }
      },
      async validateCsrfToken() { return false },
    },
  })
  const adminAccountService = createAdminAccountService({
    repository: {
      async listAdminAccounts(input) {
        calls.push(input)
        if (listingError) throw listingError
        return {
          total,
          accounts: accounts ?? [{
            id: '42',
            name: 'Ada Admin',
            email: 'ada@example.test',
            role: 'admin',
            status: 'active',
            createdAt: '2032-05-13T07:08:09.000Z',
          }],
        }
      },
    },
  })
  const app = createApp({
    pool: { async query() { throw new Error('route must not query the database') } },
    adminAccountService,
    authMiddleware,
  })
  return { app, calls }
}

function requestOptions({ authenticated = true } = {}) {
  return {
    headers: authenticated ? { cookie: 'carepoint_session=valid-session' } : {},
  }
}

function createStatusRouteHarness({ role = 'super_admin', statusError } = {}) {
  const calls = []
  const authMiddleware = createAuthMiddleware({
    sessionService: {
      async getSession(token) {
        if (token !== 'valid-session') return null
        return {
          id: 'session-1',
          userId: '77',
          role,
          status: 'active',
          twoFactorAt: new Date(),
        }
      },
      async validateCsrfToken() { return true },
    },
  })
  const adminAccountService = {
    async listAccounts() { return { accounts: [], pagination: { page: 1, limit: 20, total: 0, totalPages: 0 } } },
    async activateAccount(input) {
      calls.push({ action: 'activate', input })
      if (statusError) throw statusError
      return { id: input.accountId, status: 'active' }
    },
    async deactivateAccount(input) {
      calls.push({ action: 'deactivate', input })
      if (statusError) throw statusError
      return { id: input.accountId, status: 'inactive' }
    },
  }
  const app = createApp({
    pool: { async query() { throw new Error('route must not query the database') } },
    adminAccountService,
    authMiddleware,
  })
  return { app, calls }
}

function statusRequestOptions({ authenticated = true, body } = {}) {
  const options = {
    method: 'PATCH',
    headers: authenticated
      ? { cookie: 'carepoint_session=valid-session', 'x-csrf-token': 'valid-csrf' }
      : {},
  }
  if (body !== undefined) {
    options.headers['content-type'] = 'application/json'
    options.body = JSON.stringify(body)
  }
  return options
}

test('Super Admin receives paginated registered Admin accounts with only safe fields', async () => {
  const { app, calls } = createHarness({
    accounts: [{
      id: '42',
      name: 'Ada Admin',
      email: 'ada@example.test',
      role: 'admin',
      status: 'active',
      createdAt: '2032-05-13T07:08:09.000Z',
    }],
    total: '17',
  })
  await withApp(app, async baseUrl => {
    const response = await fetch(`${baseUrl}/api/admin/accounts?page=2&limit=10`, requestOptions())
    assert.equal(response.status, 200)
    assert.deepEqual(await response.json(), {
      accounts: [{
        id: '42',
        name: 'Ada Admin',
        email: 'ada@example.test',
        role: 'ADMIN',
        status: 'active',
        createdAt: '2032-05-13T07:08:09.000Z',
      }],
      pagination: { page: 2, limit: 10, total: 17, totalPages: 2 },
    })
  })
  assert.deepEqual(calls, [{ limit: 10, offset: 10 }])
})

test('ordinary Admin receives 403 and is not allowed to list accounts', async () => {
  const { app, calls } = createHarness({ role: 'admin' })
  await withApp(app, async baseUrl => {
    const response = await fetch(`${baseUrl}/api/admin/accounts`, requestOptions())
    assert.equal(response.status, 403)
    assert.deepEqual(await response.json(), { error: 'Access denied.' })
  })
  assert.deepEqual(calls, [])
})

test('unauthenticated requests receive 401 before reaching the service', async () => {
  const { app, calls } = createHarness()
  await withApp(app, async baseUrl => {
    const response = await fetch(`${baseUrl}/api/admin/accounts`, requestOptions({ authenticated: false }))
    assert.equal(response.status, 401)
    assert.deepEqual(await response.json(), { error: 'Authentication required.' })
  })
  assert.deepEqual(calls, [])
})

test('invalid pagination values and caller-supplied role filters are rejected', async () => {
  const { app, calls } = createHarness()
  await withApp(app, async baseUrl => {
    for (const query of ['page=0', 'page=1.5', 'limit=101', 'role=super_admin']) {
      const response = await fetch(`${baseUrl}/api/admin/accounts?${query}`, requestOptions())
      assert.equal(response.status, 400)
      assert.deepEqual(await response.json(), { error: 'Pagination parameters are invalid.' })
    }
  })
  assert.deepEqual(calls, [])
})

test('repository failures return a generic response without leaking database details', async () => {
  const { app } = createHarness({
    listingError: new Error('private database connection detail'),
  })
  const originalError = console.error
  const logged = []
  console.error = (...args) => logged.push(args)
  try {
    await withApp(app, async baseUrl => {
      const response = await fetch(`${baseUrl}/api/admin/accounts`, requestOptions())
      assert.equal(response.status, 500)
      const body = await response.json()
      assert.deepEqual(body, { error: 'Admin accounts could not be retrieved.' })
      assert.equal(JSON.stringify(body).includes('private database'), false)
    })
  } finally {
    console.error = originalError
  }
  assert.deepEqual(logged, [[
    'admin_account_listing_failed',
    { event: 'admin_account_listing_failed' },
  ]])
})

test('Super Admin can activate and deactivate accounts with safe status responses', async () => {
  const { app, calls } = createStatusRouteHarness()
  await withApp(app, async baseUrl => {
    const activated = await fetch(
      `${baseUrl}/api/admin/accounts/42/activate`,
      statusRequestOptions(),
    )
    assert.equal(activated.status, 200)
    assert.deepEqual(await activated.json(), { account: { id: '42', status: 'active' } })

    const deactivated = await fetch(
      `${baseUrl}/api/admin/accounts/42/deactivate`,
      statusRequestOptions(),
    )
    assert.equal(deactivated.status, 200)
    assert.deepEqual(await deactivated.json(), { account: { id: '42', status: 'inactive' } })
  })
  assert.deepEqual(calls, [
    { action: 'activate', input: { accountId: '42', actorUserId: '77', ip: '127.0.0.1' } },
    { action: 'deactivate', input: { accountId: '42', actorUserId: '77', ip: '127.0.0.1' } },
  ])
})

test('both status routes require authentication and exact Super Admin authorization', async () => {
  const unauthorized = createStatusRouteHarness()
  const ordinaryAdmin = createStatusRouteHarness({ role: 'admin' })
  await withApp(unauthorized.app, async baseUrl => {
    for (const action of ['activate', 'deactivate']) {
      const response = await fetch(
        `${baseUrl}/api/admin/accounts/42/${action}`,
        statusRequestOptions({ authenticated: false }),
      )
      assert.equal(response.status, 401)
      assert.deepEqual(await response.json(), { error: 'Authentication required.' })
    }
  })
  await withApp(ordinaryAdmin.app, async baseUrl => {
    for (const action of ['activate', 'deactivate']) {
      const response = await fetch(
        `${baseUrl}/api/admin/accounts/42/${action}`,
        statusRequestOptions(),
      )
      assert.equal(response.status, 403)
      assert.deepEqual(await response.json(), { error: 'Access denied.' })
    }
  })
  assert.equal(unauthorized.calls.length, 0)
  assert.equal(ordinaryAdmin.calls.length, 0)
})

test('status routes reject caller-supplied body fields', async () => {
  const { app, calls } = createStatusRouteHarness()
  await withApp(app, async baseUrl => {
    const response = await fetch(
      `${baseUrl}/api/admin/accounts/42/activate`,
      statusRequestOptions({ body: { status: 'active', role: 'admin' } }),
    )
    assert.equal(response.status, 400)
    assert.deepEqual(await response.json(), { error: 'Request body must be empty.' })
  })
  assert.equal(calls.length, 0)
})

test('status operation errors use safe API responses', async () => {
  const invalid = createStatusRouteHarness({
    statusError: new AdminAccountInputError('Account ID is invalid.'),
  })
  await withApp(invalid.app, async baseUrl => {
    const response = await fetch(
      `${baseUrl}/api/admin/accounts/nope/activate`,
      statusRequestOptions(),
    )
    assert.equal(response.status, 400)
    assert.deepEqual(await response.json(), { error: 'Account ID is invalid.' })
  })
})
