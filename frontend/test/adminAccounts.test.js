import test from 'node:test'
import assert from 'node:assert/strict'
import {
  activateAdminAccount,
  deactivateAdminAccount,
  getAdminAccounts,
} from '../src/api/adminAccounts.js'
import { ApiRequestError } from '../src/api/client.js'
import { isSuperAdminSession } from '../src/auth/sessionPolicy.js'

test('only a verified Super Admin session qualifies for account management', () => {
  assert.equal(isSuperAdminSession({ role: 'SUPER_ADMIN', twoFactorVerified: true }), true)
  assert.equal(isSuperAdminSession({ role: 'SUPER_ADMIN', twoFactorVerified: false }), false)
  assert.equal(isSuperAdminSession({ role: 'ADMIN', twoFactorVerified: true }), false)
  assert.equal(isSuperAdminSession({ role: 'PATIENT', twoFactorVerified: true }), false)
})

test('account API fetches one bounded page from the existing endpoint', async t => {
  let request
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    request = { url, options }
    return new Response(JSON.stringify({
      accounts: [{
        id: '42',
        name: 'Ada Admin',
        email: 'ada@example.test',
        role: 'ADMIN',
        status: 'active',
        createdAt: '2032-05-13T07:08:09.000Z',
      }],
      pagination: { page: 2, limit: 20, total: 21, totalPages: 2 },
    }), { status: 200 })
  })

  const result = await getAdminAccounts({ page: 2 })
  assert.equal(request.url, '/api/admin/accounts?page=2&limit=20')
  assert.equal(request.options.method, 'GET')
  assert.equal(request.options.credentials, 'same-origin')
  assert.equal(result.accounts[0].email, 'ada@example.test')
  assert.deepEqual(result.pagination, { page: 2, limit: 20, total: 21, totalPages: 2 })
})

test('account API rejects invalid pagination before making a request', async t => {
  let requests = 0
  t.mock.method(globalThis, 'fetch', async () => {
    requests += 1
    return new Response('{}', { status: 200 })
  })
  await assert.rejects(getAdminAccounts({ page: 0 }), /Account page must be/)
  await assert.rejects(getAdminAccounts({ limit: 101 }), /Account page size must be/)
  assert.equal(requests, 0)
})

test('activation and deactivation use their existing PATCH endpoints with CSRF protection', async t => {
  const originalDocument = globalThis.document
  globalThis.document = { cookie: 'carepoint_session_csrf=csrf-secret' }
  t.after(() => {
    if (originalDocument === undefined) delete globalThis.document
    else globalThis.document = originalDocument
  })
  const requests = []
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    requests.push({ url, options })
    return new Response(JSON.stringify({
      account: { id: '42', status: url.endsWith('/activate') ? 'active' : 'inactive' },
    }), { status: 200 })
  })

  const activated = await activateAdminAccount('42')
  const deactivated = await deactivateAdminAccount('42')
  assert.deepEqual(requests.map(({ url, options }) => [url, options.method]), [
    ['/api/admin/accounts/42/activate', 'PATCH'],
    ['/api/admin/accounts/42/deactivate', 'PATCH'],
  ])
  for (const { options } of requests) {
    assert.equal(options.headers['X-CSRF-Token'], 'csrf-secret')
    assert.deepEqual(JSON.parse(options.body), {})
    assert.equal(options.credentials, 'same-origin')
  }
  assert.deepEqual(activated, { account: { id: '42', status: 'active' } })
  assert.deepEqual(deactivated, { account: { id: '42', status: 'inactive' } })
})

test('account API preserves authorization failures from the server', async t => {
  t.mock.method(globalThis, 'fetch', async () => new Response(JSON.stringify({
    error: 'Access denied.',
  }), { status: 403 }))
  await assert.rejects(activateAdminAccount('42'), error => {
    assert.ok(error instanceof ApiRequestError)
    assert.equal(error.status, 403)
    assert.equal(error.message, 'Access denied.')
    return true
  })
})

test('account API rejects empty or non-string account identifiers', async () => {
  await assert.rejects(activateAdminAccount(''), /account ID is required/)
  await assert.rejects(deactivateAdminAccount(42), /account ID is required/)
})
