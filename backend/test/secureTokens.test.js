import assert from 'node:assert/strict'
import { createHash } from 'node:crypto'
import test from 'node:test'
import {
  expiryEpochSeconds,
  generateSecureToken,
  hashToken,
  isExpired,
  truncateExpiryToWholeSeconds,
  verifyToken,
} from '../src/auth/secureTokens.js'

test('secure tokens have the requested entropy length and are independently random', () => {
  const first = generateSecureToken()
  const second = generateSecureToken()
  assert.equal(Buffer.from(first, 'base64url').length, 32)
  assert.notEqual(first, second)

  const shorter = generateSecureToken({ byteLength: 16 })
  assert.equal(Buffer.from(shorter, 'base64url').length, 16)
})

test('secure token generation rejects invalid byte lengths', () => {
  for (const byteLength of [0, 15, 129, 1.5, '32']) {
    assert.throws(() => generateSecureToken({ byteLength }), RangeError)
  }
})

test('token digest matches SHA-256 and verifies only the matching token', () => {
  const token = generateSecureToken()
  const digest = hashToken(token)
  assert.equal(digest, createHash('sha256').update(token, 'ascii').digest('hex'))
  assert.equal(verifyToken(token, digest), true)
  assert.equal(verifyToken(generateSecureToken(), digest), false)
  assert.equal(verifyToken(token, digest.toUpperCase()), false)
})

test('token digest functions reject malformed token inputs safely', () => {
  for (const token of ['', 'not a token', 'short']) {
    assert.throws(() => hashToken(token), TypeError)
    assert.equal(verifyToken(token, 'a'.repeat(64)), false)
  }
  assert.equal(verifyToken(generateSecureToken(), 'bad-digest'), false)
})

test('expiry is truncated before storage and epoch seconds derive from that value', () => {
  const requested = new Date('2030-01-02T03:04:05.987Z')
  const stored = truncateExpiryToWholeSeconds(requested)
  assert.equal(stored.toISOString(), '2030-01-02T03:04:05.000Z')
  assert.equal(expiryEpochSeconds(stored), 1_893_553_445)
  assert.throws(() => expiryEpochSeconds(requested), RangeError)
  assert.notEqual(stored, requested)
})

test('expiry boundary is inclusive and accepts an injected current time', () => {
  const expiry = new Date('2030-01-02T03:04:05.000Z')
  assert.equal(isExpired(expiry, new Date('2030-01-02T03:04:04.999Z')), false)
  assert.equal(isExpired(expiry, expiry), true)
  assert.equal(isExpired(expiry, new Date('2030-01-02T03:04:06.000Z')), true)
})

test('expiry helpers reject invalid input', () => {
  assert.throws(() => truncateExpiryToWholeSeconds('2030-01-02'), TypeError)
  assert.throws(() => expiryEpochSeconds(new Date(NaN)), TypeError)
  assert.throws(() => isExpired(new Date(), 'now'), TypeError)
})
