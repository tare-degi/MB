import { createHmac, randomInt, timingSafeEqual } from 'node:crypto'
import { expiryEpochSeconds } from './secureTokens.js'

const SHA256_BYTES = 32
const MAX_DATABASE_ID = 9_223_372_036_854_775_807n
const MAX_KEY_VERSION = 2_147_483_647
const MIN_OTP_LENGTH = 6
const MAX_OTP_LENGTH = 10
const DEFAULT_OTP_LENGTH = 6
const MAX_DESTINATION_BYTES = 1_024
const OTP_PURPOSES = new Set([
  'email_verification',
  'phone_verification',
  'password_reset',
  'admin_login_2fa',
])
const keyringSecrets = new WeakMap()

export class OtpKeyConfigurationError extends Error {
  constructor() {
    super('OTP HMAC key configuration is invalid or unavailable.')
    this.name = 'OtpKeyConfigurationError'
  }
}

function validateKeyVersion(version) {
  if (!Number.isInteger(version) || version < 1 || version > MAX_KEY_VERSION) {
    throw new OtpKeyConfigurationError()
  }
  return version
}

function validateOtpLength(length) {
  if (!Number.isInteger(length) || length < MIN_OTP_LENGTH || length > MAX_OTP_LENGTH) {
    throw new RangeError(`OTP length must be between ${MIN_OTP_LENGTH} and ${MAX_OTP_LENGTH} digits.`)
  }
  return length
}

/** Read the shared OTP length setting (6–10 numeric digits; defaults to 6). */
export function getOtpLength(env = process.env) {
  const configured = env.AUTH_OTP_LENGTH
  if (configured === undefined || configured === '') return DEFAULT_OTP_LENGTH
  if (typeof configured !== 'string' || !/^(?:[6-9]|10)$/.test(configured)) {
    throw new RangeError(`AUTH_OTP_LENGTH must be between ${MIN_OTP_LENGTH} and ${MAX_OTP_LENGTH}.`)
  }
  return Number(configured)
}

function copySecret(secret) {
  if (!Buffer.isBuffer(secret) || secret.length < SHA256_BYTES) {
    throw new OtpKeyConfigurationError()
  }
  return Buffer.from(secret)
}

/** Build a keyring. Previous keys remain available for rows issued before rotation. */
export function createOtpKeyring({ currentVersion, currentSecret, previousSecrets = {} } = {}) {
  validateKeyVersion(currentVersion)
  const keys = new Map()
  keys.set(currentVersion, copySecret(currentSecret))

  if (!previousSecrets || typeof previousSecrets !== 'object' || Array.isArray(previousSecrets)) {
    throw new OtpKeyConfigurationError()
  }

  for (const [versionText, secret] of Object.entries(previousSecrets)) {
    if (!/^[1-9]\d*$/.test(versionText)) throw new OtpKeyConfigurationError()
    const version = Number(versionText)
    validateKeyVersion(version)
    if (keys.has(version)) throw new OtpKeyConfigurationError()
    keys.set(version, copySecret(secret))
  }

  const keyring = Object.freeze({ currentVersion })
  keyringSecrets.set(keyring, keys)
  return keyring
}

function decodeBase64Secret(value) {
  if (typeof value !== 'string' || !/^(?:[A-Za-z0-9+/]{4})*(?:[A-Za-z0-9+/]{2}==|[A-Za-z0-9+/]{3}=)?$/.test(value)) {
    throw new OtpKeyConfigurationError()
  }
  const secret = Buffer.from(value, 'base64')
  if (secret.length < SHA256_BYTES || secret.toString('base64') !== value) {
    throw new OtpKeyConfigurationError()
  }
  return secret
}

/**
 * Read the active key and any retained prior keys from environment variables.
 * AUTH_OTP_HMAC_SECRET is base64 for the active key; AUTH_OTP_HMAC_KEY_VERSION
 * identifies it; AUTH_OTP_HMAC_PREVIOUS_KEYS is a JSON object of version to
 * base64-secret entries retained for verifying older outstanding codes.
 */
export function loadOtpKeyring(env = process.env) {
  try {
    const versionText = env.AUTH_OTP_HMAC_KEY_VERSION
    if (typeof versionText !== 'string' || !/^[1-9]\d*$/.test(versionText)) {
      throw new OtpKeyConfigurationError()
    }
    const currentVersion = Number(versionText)
    validateKeyVersion(currentVersion)

    const currentSecret = decodeBase64Secret(env.AUTH_OTP_HMAC_SECRET)
    let previousSecrets = {}
    if (env.AUTH_OTP_HMAC_PREVIOUS_KEYS !== undefined && env.AUTH_OTP_HMAC_PREVIOUS_KEYS !== '') {
      previousSecrets = JSON.parse(env.AUTH_OTP_HMAC_PREVIOUS_KEYS)
      if (!previousSecrets || typeof previousSecrets !== 'object' || Array.isArray(previousSecrets)) {
        throw new OtpKeyConfigurationError()
      }
      previousSecrets = Object.fromEntries(
        Object.entries(previousSecrets).map(([version, secret]) => [version, decodeBase64Secret(secret)]),
      )
    }

    return createOtpKeyring({ currentVersion, currentSecret, previousSecrets })
  } catch {
    // Do not include environment values or key material in configuration errors.
    throw new OtpKeyConfigurationError()
  }
}

/** Generate a numeric OTP using AUTH_OTP_LENGTH (default 6; allowed range 6–10). */
export function generateOtp({ digits = getOtpLength() } = {}) {
  validateOtpLength(digits)

  return randomInt(0, 10 ** digits).toString().padStart(digits, '0')
}

function canonicalUserId(userId) {
  if (typeof userId === 'bigint') {
    if (userId < 1n || userId > MAX_DATABASE_ID) throw new TypeError('OTP user ID is invalid.')
    return userId.toString()
  }
  if (typeof userId === 'number') {
    if (!Number.isSafeInteger(userId) || userId < 1) throw new TypeError('OTP user ID is invalid.')
    return String(userId)
  }
  if (typeof userId !== 'string' || !/^[1-9]\d{0,18}$/.test(userId)) {
    throw new TypeError('OTP user ID is invalid.')
  }

  const parsed = BigInt(userId)
  if (parsed > MAX_DATABASE_ID) throw new TypeError('OTP user ID is invalid.')
  return userId
}

function validateDestinationInput(destination) {
  if (typeof destination !== 'string'
      || destination === ''
      || /^ +$/.test(destination)
      || destination.includes('\0')) {
    throw new TypeError('OTP destination is invalid.')
  }
  // Intentional utility-level resource limit. Migration 0003 has no destination
  // length limit; application validation may apply a narrower delivery policy.
  if (Buffer.byteLength(destination, 'utf8') > MAX_DESTINATION_BYTES) {
    throw new RangeError(`OTP destination exceeds ${MAX_DESTINATION_BYTES} bytes.`)
  }
}

function canonicalDestination(channel, destination) {
  validateDestinationInput(destination)
  if (channel !== 'email') return destination

  // PostgreSQL btrim(text) removes ASCII spaces by default. Match that behavior
  // before applying the database contract's lowercase normalization.
  return destination.replace(/^ +| +$/g, '').toLowerCase()
}

function validateOtpContext({ keyVersion, userId, purpose, channel, destination, expiresAt, otp }, otpLength) {
  validateKeyVersion(keyVersion)
  const canonicalId = canonicalUserId(userId)

  if (typeof purpose !== 'string' || !OTP_PURPOSES.has(purpose)) {
    throw new TypeError('OTP purpose is invalid.')
  }
  if (typeof channel !== 'string' || !['email', 'phone'].includes(channel)) {
    throw new TypeError('OTP channel is invalid.')
  }
  const validPair = (purpose === 'email_verification' && channel === 'email')
    || (purpose === 'phone_verification' && channel === 'phone')
    || (purpose === 'admin_login_2fa' && channel === 'email')
    || (purpose === 'password_reset' && channel === 'email')
  if (!validPair) throw new TypeError('OTP purpose and channel do not match.')

  const canonicalEmailOrPhone = canonicalDestination(channel, destination)
  const expirySeconds = expiryEpochSeconds(expiresAt)
  if (typeof otp !== 'string' || !new RegExp(`^\\d{${otpLength}}$`).test(otp)) {
    throw new TypeError(`OTP must contain exactly ${otpLength} digits.`)
  }

  return [
    String(keyVersion),
    canonicalId,
    purpose,
    channel,
    canonicalEmailOrPhone,
    String(expirySeconds),
    otp,
  ].join('\0')
}

function resolveKey(keyring, version) {
  validateKeyVersion(version)
  const keys = keyring && keyringSecrets.get(keyring)
  if (!keys) throw new OtpKeyConfigurationError()
  const key = keys.get(version)
  if (!Buffer.isBuffer(key) || key.length < SHA256_BYTES) throw new OtpKeyConfigurationError()
  return key
}

/** Create the 32-byte BYTEA digest prescribed by migration 0003. */
export function createOtpDigest(context, keyring = loadOtpKeyring(), { otpLength = getOtpLength() } = {}) {
  if (!context || typeof context !== 'object' || Array.isArray(context)) {
    throw new TypeError('OTP context must be an object.')
  }
  validateOtpLength(otpLength)
  const message = validateOtpContext(context, otpLength)
  const key = resolveKey(keyring, context.keyVersion)
  return createHmac('sha256', key).update(message, 'utf8').digest()
}

/** Verify an OTP digest using constant-time comparison; malformed digests fail closed. */
export function verifyOtpDigest(context, digest, keyring = loadOtpKeyring(), options = {}) {
  if (!Buffer.isBuffer(digest) || digest.length !== SHA256_BYTES) return false

  const expected = createOtpDigest(context, keyring, options)
  return timingSafeEqual(expected, digest)
}
