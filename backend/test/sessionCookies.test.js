import test from 'node:test'
import assert from 'node:assert/strict'
import { clearSessionCookies, getSessionCookieOptions, setSessionCookies } from '../src/auth/sessionCookies.js'

test('persistent cookie expires with the server session and uses secure production attributes', () => {
  const expiresAt = new Date('2030-01-31T12:00:00.000Z')
  const options = getSessionCookieOptions({ production: true, rememberMe: true, expiresAt })
  assert.deepEqual(options, {
    path: '/api', sameSite: 'lax', secure: true, httpOnly: true, expires: expiresAt,
  })
})

test('non-remembered cookie remains a browser-session cookie', () => {
  const options = getSessionCookieOptions({ production: false, rememberMe: false })
  assert.deepEqual(options, { path: '/api', sameSite: 'lax', secure: false, httpOnly: true })
  assert.equal('expires' in options, false)
  assert.equal('maxAge' in options, false)
})

test('sets HttpOnly session cookie and readable CSRF cookie with matching lifetime policy', () => {
  const calls = []
  const response = { cookie: (...args) => calls.push(args) }
  const expiresAt = new Date('2030-01-31T12:00:00.000Z')
  setSessionCookies(response, { sessionToken: 'session-secret', csrfToken: 'csrf-secret' }, {
    production: true, rememberMe: true, expiresAt,
  })
  assert.equal(calls[0][0], 'carepoint_session')
  assert.equal(calls[0][1], 'session-secret')
  assert.equal(calls[0][2].httpOnly, true)
  assert.equal(calls[0][2].secure, true)
  assert.equal(calls[0][2].path, '/api')
  assert.equal(calls[0][2].expires, expiresAt)
  assert.equal(calls[1][0], 'carepoint_session_csrf')
  assert.equal(calls[1][1], 'csrf-secret')
  assert.equal(calls[1][2].httpOnly, false)
  // The CSRF cookie must be readable by document.cookie on every app page;
  // a /api-scoped cookie is invisible to scripts on /patient/* and similar.
  assert.equal(calls[1][2].path, '/')
  assert.equal(calls[1][2].secure, true)
  assert.equal(calls[1][2].expires, expiresAt)
})

test('clears both cookies using the same paths, SameSite, Secure, and HttpOnly attributes they were set with', () => {
  const calls = []
  clearSessionCookies({ clearCookie: (...args) => calls.push(args) }, { production: true })
  assert.deepEqual(calls, [
    ['carepoint_session', { path: '/api', sameSite: 'lax', secure: true, httpOnly: true }],
    ['carepoint_session_csrf', { path: '/', sameSite: 'lax', secure: true, httpOnly: false }],
  ])
})

test('requires expiry for persistent cookies and rejects unsafe SameSite=None in development', () => {
  assert.throws(() => getSessionCookieOptions({ rememberMe: true }), /expiry must be a valid Date/)
  assert.throws(() => getSessionCookieOptions({ sameSite: 'none' }), /require production Secure/)
})
