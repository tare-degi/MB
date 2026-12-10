import test from 'node:test'
import assert from 'node:assert/strict'
import { apiGet, apiPatch, apiPost, apiPut, ApiRequestError } from '../src/api/client.js'

test('apiGet restores the existing session with same-origin credentials', async t => {
  let request
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    request = { url, options }
    return new Response(JSON.stringify({ user: { id: '42', role: 'DOCTOR' } }), { status: 200 })
  })

  const response = await apiGet('/api/auth/session')
  assert.equal(request.url, '/api/auth/session')
  assert.equal(request.options.method, 'GET')
  assert.equal(request.options.headers.Accept, 'application/json')
  assert.equal(request.options.credentials, 'same-origin')
  assert.deepEqual(response, { user: { id: '42', role: 'DOCTOR' } })
})

test('apiPost sends JSON and resolves a mocked 202 registration response', async t => {
  let request
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    request = { url, options }
    return new Response(JSON.stringify({ message: 'If this address can be registered, verification instructions will be sent.' }), {
      status: 202,
      headers: { 'Content-Type': 'application/json' },
    })
  })

  const body = { fullName: 'Care Point', email: 'patient@example.com', password: 'Never logged or echoed' }
  const response = await apiPost('/api/auth/register', body)

  assert.equal(request.url, '/api/auth/register')
  assert.equal(request.options.method, 'POST')
  assert.equal(request.options.headers['Content-Type'], 'application/json')
  assert.deepEqual(JSON.parse(request.options.body), body)
  assert.equal(response.message.startsWith('If this address can be registered'), true)
})

test('apiPatch sends JSON with the shared CSRF cookie and same-origin credentials', async t => {
  const originalDocument = globalThis.document
  globalThis.document = { cookie: 'carepoint_session_csrf=csrf-secret' }
  t.after(() => {
    if (originalDocument === undefined) delete globalThis.document
    else globalThis.document = originalDocument
  })
  let request
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    request = { url, options }
    return new Response(JSON.stringify({ account: { id: '42', status: 'active' } }), { status: 200 })
  })

  const response = await apiPatch('/api/admin/accounts/42/activate')
  assert.equal(request.options.method, 'PATCH')
  assert.equal(request.options.headers['Content-Type'], 'application/json')
  assert.equal(request.options.headers['X-CSRF-Token'], 'csrf-secret')
  assert.equal(request.options.credentials, 'same-origin')
  assert.deepEqual(JSON.parse(request.options.body), {})
  assert.deepEqual(response, { account: { id: '42', status: 'active' } })
})

test('apiPut sends JSON with the shared CSRF cookie and same-origin credentials', async t => {
  const originalDocument = globalThis.document
  globalThis.document = { cookie: 'carepoint_session_csrf=schedule-csrf' }
  t.after(() => {
    if (originalDocument === undefined) delete globalThis.document
    else globalThis.document = originalDocument
  })
  let request
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    request = { url, options }
    return new Response(JSON.stringify({ schedule: [] }), { status: 200 })
  })

  const schedule = [{ dayOfWeek: 1, isAvailable: false, startTime: null, endTime: null }]
  const response = await apiPut('/api/doctor/schedule', { schedule })
  assert.equal(request.url, '/api/doctor/schedule')
  assert.equal(request.options.method, 'PUT')
  assert.equal(request.options.headers['Content-Type'], 'application/json')
  assert.equal(request.options.headers['X-CSRF-Token'], 'schedule-csrf')
  assert.equal(request.options.credentials, 'same-origin')
  assert.deepEqual(JSON.parse(request.options.body), { schedule })
  assert.deepEqual(response, { schedule: [] })
})

test('apiPost exposes a mocked validation failure as a status-aware API error', async t => {
  t.mock.method(globalThis, 'fetch', async () => new Response(JSON.stringify({ error: 'Enter a valid email address.' }), {
    status: 400,
    headers: { 'Content-Type': 'application/json' },
  }))

  await assert.rejects(apiPost('/api/auth/register', {}), error => {
    assert.ok(error instanceof ApiRequestError)
    assert.equal(error.status, 400)
    assert.equal(error.message, 'Enter a valid email address.')
    return true
  })
})

test('apiPost preserves mocked network failures for the registration UI to handle', async t => {
  t.mock.method(globalThis, 'fetch', async () => { throw new TypeError('Network unavailable') })

  await assert.rejects(apiPost('/api/auth/register', {}), /Network unavailable/)
})

test('apiPost reports mocked rate limiting with HTTP 429', async t => {
  t.mock.method(globalThis, 'fetch', async () => new Response(JSON.stringify({ error: 'Too many requests.' }), {
    status: 429,
    headers: { 'Content-Type': 'application/json' },
  }))

  await assert.rejects(apiPost('/api/auth/register', {}), error => {
    assert.ok(error instanceof ApiRequestError)
    assert.equal(error.status, 429)
    return true
  })
})

test('apiPost keeps HTTP 5xx responses distinct from network failures', async t => {
  t.mock.method(globalThis, 'fetch', async () => new Response(JSON.stringify({ error: 'Internal Server Error' }), {
    status: 503,
    headers: { 'Content-Type': 'application/json' },
  }))

  await assert.rejects(apiPost('/api/auth/register', {}), error => {
    assert.ok(error instanceof ApiRequestError)
    assert.equal(error.status, 503)
    assert.equal(error.message, 'Internal Server Error')
    return true
  })
})

test('verification and resend requests use their existing endpoints with mocked responses', async t => {
  const requests = []
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    requests.push({ url, options })
    const payload = url.endsWith('/verify-email')
      ? { verified: true, message: 'Email verified.' }
      : { message: 'If this address can be verified, instructions will be sent.' }
    return new Response(JSON.stringify(payload), { status: url.endsWith('/verify-email') ? 200 : 202 })
  })

  const verified = await apiPost('/api/auth/verify-email', { email: 'patient@example.test', code: '123456' })
  const resent = await apiPost('/api/auth/resend-verification', { email: 'patient@example.test' })
  assert.equal(verified.verified, true)
  assert.match(resent.message, /If this address can be verified/)
  assert.deepEqual(requests.map(request => request.url), ['/api/auth/verify-email', '/api/auth/resend-verification'])
})

test('verification errors preserve invalid-code and resend cooldown statuses', async t => {
  t.mock.method(globalThis, 'fetch', async url => new Response(JSON.stringify({ error: 'This code is invalid or expired.' }), {
    status: url.endsWith('/verify-email') ? 400 : 429,
    headers: { 'Content-Type': 'application/json', 'Retry-After': '42' },
  }))
  await assert.rejects(apiPost('/api/auth/verify-email', {}), error => error instanceof ApiRequestError && error.status === 400)
  await assert.rejects(apiPost('/api/auth/resend-verification', {}), error => {
    assert.ok(error instanceof ApiRequestError)
    assert.equal(error.status, 429)
    assert.equal(error.retryAfterSeconds, 42)
    return true
  })
})
