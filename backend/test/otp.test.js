import assert from 'node:assert/strict'
import { createHmac, randomBytes } from 'node:crypto'
import test from 'node:test'
import {
  OtpKeyConfigurationError,
  createOtpDigest,
  createOtpKeyring,
  generateOtp,
  getOtpLength,
  loadOtpKeyring,
  verifyOtpDigest,
} from '../src/auth/otp.js'
import { truncateExpiryToWholeSeconds } from '../src/auth/secureTokens.js'

const key1 = Buffer.alloc(32, 0x11)
const key2 = Buffer.alloc(32, 0x22)
const baseContext = {
  keyVersion: 1,
  userId: '42',
  purpose: 'email_verification',
  channel: 'email',
  destination: '  Ada@Example.COM ',
  expiresAt: truncateExpiryToWholeSeconds(new Date('2030-01-02T03:04:05.987Z')),
  otp: '004271',
}
const keyring1 = createOtpKeyring({ currentVersion: 1, currentSecret: key1, previousSecrets: { 2: key2 } })

test('OTP generation returns padded numeric codes for explicit lengths', () => {
  for (const digits of [6, 8, 10]) {
    const otp = generateOtp({ digits })
    assert.match(otp, new RegExp(`^\\d{${digits}}$`))
  }
})

test('OTP generation rejects unsupported lengths', () => {
  for (const digits of [0, 5, 11, 6.5, '6']) {
    assert.throws(() => generateOtp({ digits }), RangeError)
  }
})

test('OTP length configuration defaults to 6 and accepts its documented boundaries', () => {
  assert.equal(getOtpLength({}), 6)
  assert.equal(getOtpLength({ AUTH_OTP_LENGTH: '6' }), 6)
  assert.equal(getOtpLength({ AUTH_OTP_LENGTH: '10' }), 10)

  for (const configured of ['5', '11', '06', 'six', 8, null]) {
    assert.throws(() => getOtpLength({ AUTH_OTP_LENGTH: configured }), RangeError)
  }
})

test('OTP generation and digest verification enforce the same configured length', () => {
  const otpLength = getOtpLength({ AUTH_OTP_LENGTH: '8' })
  const otp = generateOtp({ digits: otpLength })
  const context = { ...baseContext, otp }
  const digest = createOtpDigest(context, keyring1, { otpLength })

  assert.match(otp, /^\d{8}$/)
  assert.equal(verifyOtpDigest(context, digest, keyring1, { otpLength }), true)
  assert.throws(() => createOtpDigest(context, keyring1, { otpLength: 6 }), /exactly 6 digits/)
})

test('OTP HMAC exactly matches the migration 0003 canonical input', () => {
  const digest = createOtpDigest(baseContext, keyring1)
  const message = [
    '1',
    '42',
    'email_verification',
    'email',
    'ada@example.com',
    '1893553445',
    '004271',
  ].join('\0')
  const expected = createHmac('sha256', key1).update(message, 'utf8').digest()

  assert.equal(digest.length, 32)
  assert.deepEqual(digest, expected)
  assert.equal(verifyOtpDigest(baseContext, expected, keyring1), true)
  assert.equal(verifyOtpDigest({ ...baseContext, otp: '004272' }, expected, keyring1), false)
})

test('OTP HMAC binds every context field and normalizes email only', () => {
  const digest = createOtpDigest(baseContext, keyring1)
  const changed = [
    { keyVersion: 2 },
    { userId: '43' },
    { purpose: 'password_reset' },
    { destination: 'other@example.com' },
    { expiresAt: truncateExpiryToWholeSeconds(new Date('2030-01-02T03:04:06Z')) },
    { otp: '004272' },
  ]

  for (const patch of changed) {
    assert.notDeepEqual(createOtpDigest({ ...baseContext, ...patch }, keyring1), digest)
  }

  assert.deepEqual(
    createOtpDigest({ ...baseContext, destination: 'ada@example.com' }, keyring1),
    digest,
  )
  const phone = { ...baseContext, purpose: 'phone_verification', channel: 'phone', destination: '+1 555 0100' }
  assert.notDeepEqual(createOtpDigest(phone, keyring1), createOtpDigest({ ...phone, destination: '+1 555 0100 ' }, keyring1))
})

test('destination utility applies essential checks without imposing email syntax policy', () => {
  const nonEmailDestination = { ...baseContext, destination: 'not-an-email' }
  const digest = createOtpDigest(nonEmailDestination, keyring1)
  assert.equal(verifyOtpDigest(nonEmailDestination, digest, keyring1), true)

  // PostgreSQL btrim removes ASCII spaces; tabs are retained in the normalized value.
  const withTabs = { ...baseContext, destination: ' \tAda@Example.COM\t ' }
  const retainedTabs = { ...baseContext, destination: '\tada@example.com\t' }
  assert.deepEqual(createOtpDigest(withTabs, keyring1), createOtpDigest(retainedTabs, keyring1))
})

test('destination blank validation matches PostgreSQL default btrim behavior', () => {
  assert.throws(
    () => createOtpDigest({ ...baseContext, destination: '   ' }, keyring1),
    /OTP destination is invalid/,
  )
  assert.doesNotThrow(() => createOtpDigest({ ...baseContext, destination: '\t' }, keyring1))
})

test('OTP utilities accept every valid migration 0003 purpose and channel pairing', () => {
  const validPairs = [
    ['email_verification', 'email'],
    ['phone_verification', 'phone'],
    ['password_reset', 'email'],
    ['admin_login_2fa', 'email'],
  ]

  for (const [purpose, channel] of validPairs) {
    const context = {
      ...baseContext,
      purpose,
      channel,
      destination: channel === 'email' ? 'user@example.org' : '+1-555-0100',
    }
    const digest = createOtpDigest(context, keyring1)
    assert.equal(digest.length, 32)
    assert.equal(verifyOtpDigest(context, digest, keyring1), true)
  }
})

test('password-reset OTPs reject the phone channel', () => {
  assert.throws(() => createOtpDigest({
    ...baseContext,
    purpose: 'password_reset',
    channel: 'phone',
    destination: '+1-555-0100',
  }, keyring1), /OTP purpose and channel do not match/)
})

test('OTP context accepts the maximum BIGINT and bigint or safe-number IDs', () => {
  const maximum = '9223372036854775807'
  const asString = createOtpDigest({ ...baseContext, userId: maximum }, keyring1)
  const asBigint = createOtpDigest({ ...baseContext, userId: BigInt(maximum) }, keyring1)
  const asSafeNumber = createOtpDigest({ ...baseContext, userId: 42 }, keyring1)
  const asSafeString = createOtpDigest({ ...baseContext, userId: '42' }, keyring1)

  assert.deepEqual(asBigint, asString)
  assert.deepEqual(asSafeNumber, asSafeString)
})

test('OTP keyring supports rotation and rejects unsupported key versions', () => {
  const rotatedKeyring = createOtpKeyring({
    currentVersion: 2,
    currentSecret: key2,
    previousSecrets: { 1: key1 },
  })
  const oldDigest = createOtpDigest(baseContext, rotatedKeyring)
  assert.equal(verifyOtpDigest(baseContext, oldDigest, rotatedKeyring), true)

  const newContext = { ...baseContext, keyVersion: 2 }
  const newDigest = createOtpDigest(newContext, rotatedKeyring)
  assert.equal(verifyOtpDigest(newContext, newDigest, rotatedKeyring), true)
  assert.notDeepEqual(oldDigest, newDigest)

  assert.throws(() => createOtpDigest({ ...baseContext, keyVersion: 3 }, rotatedKeyring), OtpKeyConfigurationError)
  assert.throws(() => createOtpDigest(baseContext), OtpKeyConfigurationError)
})

test('OTP verifier fails closed for malformed digests', () => {
  assert.equal(verifyOtpDigest(baseContext, Buffer.alloc(31), keyring1), false)
  assert.equal(verifyOtpDigest(baseContext, 'not-a-digest', keyring1), false)
})

test('OTP context rejects invalid IDs, purposes, channels, delimiters, lengths, and expiry precision', () => {
  const invalidContexts = [
    { userId: 0 },
    { userId: '01' },
    { userId: '9223372036854775808' },
    { purpose: 'unknown' },
    { purpose: 'email_verification', channel: 'phone' },
    { destination: 'bad\0destination' },
    { destination: 'x'.repeat(1_025) },
    { otp: '12345' },
    { otp: '12345678901' },
    { otp: 123456 },
    { expiresAt: new Date('2030-01-02T03:04:05.001Z') },
  ]

  for (const patch of invalidContexts) {
    assert.throws(() => createOtpDigest({ ...baseContext, ...patch }, keyring1))
  }
})

test('key configuration rejects missing, short, malformed, duplicate, and unsupported versions', () => {
  assert.throws(() => createOtpKeyring(), OtpKeyConfigurationError)
  assert.throws(() => createOtpKeyring({ currentVersion: 0, currentSecret: key1 }), OtpKeyConfigurationError)
  assert.throws(() => createOtpKeyring({ currentVersion: 1, currentSecret: Buffer.alloc(31) }), OtpKeyConfigurationError)
  assert.throws(() => createOtpKeyring({ currentVersion: 1, currentSecret: key1, previousSecrets: { 1: key2 } }), OtpKeyConfigurationError)
  assert.throws(() => createOtpKeyring({ currentVersion: 1.5, currentSecret: key1 }), OtpKeyConfigurationError)

  const env = {
    AUTH_OTP_HMAC_SECRET: randomBytes(32).toString('base64'),
    AUTH_OTP_HMAC_KEY_VERSION: '2',
    AUTH_OTP_HMAC_PREVIOUS_KEYS: JSON.stringify({ 1: key1.toString('base64') }),
  }
  assert.equal(loadOtpKeyring(env).currentVersion, 2)
  assert.throws(() => loadOtpKeyring({ ...env, AUTH_OTP_HMAC_KEY_VERSION: '0' }), OtpKeyConfigurationError)
  assert.throws(() => loadOtpKeyring({ ...env, AUTH_OTP_HMAC_SECRET: '%%%=' }), OtpKeyConfigurationError)
  assert.throws(() => loadOtpKeyring({ ...env, AUTH_OTP_HMAC_SECRET: Buffer.alloc(31).toString('base64') }), OtpKeyConfigurationError)
  assert.throws(() => loadOtpKeyring({ ...env, AUTH_OTP_HMAC_PREVIOUS_KEYS: '{not-json' }), OtpKeyConfigurationError)
  assert.throws(() => loadOtpKeyring({}), OtpKeyConfigurationError)
})
