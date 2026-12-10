import test from 'node:test'
import assert from 'node:assert/strict'
import { createRequestRateLimiter } from '../src/middleware/requestRateLimiter.js'

function invoke(middleware, { ip = '127.0.0.1', email } = {}) {
  const result = { status: null, headers: {}, body: null, next: false }
  const req = { ip, body: { email }, socket: { remoteAddress: ip } }
  const res = {
    set(name, value) { result.headers[name] = value; return this },
    status(value) { result.status = value; return this },
    json(value) { result.body = value; return this },
  }
  middleware(req, res, (error) => {
    if (error) throw error
    result.next = true
  })
  return result
}

test('limits by source IP and returns a generic 429 with Retry-After', () => {
  let currentTime = 1_000
  const limiter = createRequestRateLimiter({
    windowMs: 60_000, ipLimit: 1, now: () => currentTime,
  })
  assert.equal(invoke(limiter).next, true)
  const blocked = invoke(limiter)
  assert.equal(blocked.status, 429)
  assert.equal(blocked.headers['Retry-After'], '60')
  assert.deepEqual(blocked.body, { error: 'Too many requests. Please try again later.' })
  currentTime += 60_000
  assert.equal(invoke(limiter).next, true)
})

test('limits the same normalized email across different source IPs without account lookup', () => {
  const limiter = createRequestRateLimiter({
    windowMs: 60_000, ipLimit: 10, emailLimit: 1, now: () => 10_000,
  })
  assert.equal(invoke(limiter, { ip: '192.0.2.1', email: ' PATIENT@example.test ' }).next, true)
  const blocked = invoke(limiter, { ip: '192.0.2.2', email: 'patient@example.test' })
  assert.equal(blocked.status, 429)
  assert.deepEqual(blocked.body, { error: 'Too many requests. Please try again later.' })
  assert.equal(invoke(limiter, { ip: '192.0.2.2', email: 'unknown@example.test' }).next, true)
})

test('resend cooldown permits one request per email each minute regardless of account state', () => {
  let currentTime = 10_000
  const limiter = createRequestRateLimiter({
    windowMs: 60_000, ipLimit: 10, emailLimit: 1, now: () => currentTime,
  })
  assert.equal(invoke(limiter, { ip: '192.0.2.1', email: 'unknown@example.test' }).next, true)
  assert.equal(invoke(limiter, { ip: '192.0.2.2', email: 'unknown@example.test' }).status, 429)
  currentTime += 60_000
  assert.equal(invoke(limiter, { ip: '192.0.2.2', email: 'unknown@example.test' }).next, true)
})

test('invalid email values still consume the IP budget', () => {
  const limiter = createRequestRateLimiter({ windowMs: 1_000, ipLimit: 1, emailLimit: 1 })
  assert.equal(invoke(limiter, { email: 'not-an-email' }).next, true)
  assert.equal(invoke(limiter, { email: 'also-invalid' }).status, 429)
})
