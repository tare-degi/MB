import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'

const MIN_TOKEN_BYTES = 16
const MAX_TOKEN_BYTES = 128
const MAX_TOKEN_LENGTH = Math.ceil((MAX_TOKEN_BYTES * 4) / 3)
const TOKEN_PATTERN = /^[A-Za-z0-9_-]+$/
const TOKEN_DIGEST_PATTERN = /^[a-f0-9]{64}$/

/** Generate a cryptographically secure, unpadded base64url token. */
export function generateSecureToken({ byteLength = 32 } = {}) {
  if (!Number.isInteger(byteLength) || byteLength < MIN_TOKEN_BYTES || byteLength > MAX_TOKEN_BYTES) {
    throw new RangeError(`Token byte length must be between ${MIN_TOKEN_BYTES} and ${MAX_TOKEN_BYTES}.`)
  }

  return randomBytes(byteLength).toString('base64url')
}

function isValidToken(token) {
  if (typeof token !== 'string' || token.length < 22 || token.length > MAX_TOKEN_LENGTH) return false
  if (!TOKEN_PATTERN.test(token)) return false

  const bytes = Buffer.from(token, 'base64url')
  return bytes.length >= MIN_TOKEN_BYTES
    && bytes.length <= MAX_TOKEN_BYTES
    && bytes.toString('base64url') === token
}

/** Return a SHA-256 hex digest suitable for storing high-entropy generated tokens. */
export function hashToken(token) {
  if (!isValidToken(token)) {
    throw new TypeError('Token must be a valid base64url token generated with at least 16 random bytes.')
  }

  return createHash('sha256').update(token, 'ascii').digest('hex')
}

/** Verify a raw generated token against its lowercase SHA-256 hex digest. */
export function verifyToken(token, digest) {
  if (!isValidToken(token) || typeof digest !== 'string' || !TOKEN_DIGEST_PATTERN.test(digest)) {
    return false
  }

  const actual = createHash('sha256').update(token, 'ascii').digest()
  const expected = Buffer.from(digest, 'hex')
  return timingSafeEqual(actual, expected)
}

/** Truncate a valid Date to whole seconds before persisting it. */
export function truncateExpiryToWholeSeconds(expiry) {
  if (!(expiry instanceof Date) || !Number.isFinite(expiry.getTime())) {
    throw new TypeError('Expiry must be a valid Date.')
  }

  return new Date(Math.floor(expiry.getTime() / 1000) * 1000)
}

/** Return epoch seconds only for a valid whole-second expiry value. */
export function expiryEpochSeconds(expiry) {
  if (!(expiry instanceof Date) || !Number.isFinite(expiry.getTime())) {
    throw new TypeError('Expiry must be a valid Date.')
  }
  if (expiry.getUTCMilliseconds() !== 0) {
    throw new RangeError('Expiry must be truncated to whole seconds before use.')
  }

  return Math.floor(expiry.getTime() / 1000)
}

/** Treat an expiry as elapsed at the exact expiry instant. */
export function isExpired(expiry, now = new Date()) {
  if (!(expiry instanceof Date) || !Number.isFinite(expiry.getTime())) {
    throw new TypeError('Expiry must be a valid Date.')
  }
  if (!(now instanceof Date) || !Number.isFinite(now.getTime())) {
    throw new TypeError('Current time must be a valid Date.')
  }

  return expiry.getTime() <= now.getTime()
}
