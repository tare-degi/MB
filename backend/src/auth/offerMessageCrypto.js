import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto'

const AES_256_BYTES = 32
const GCM_IV_BYTES = 12
const GCM_AUTH_TAG_BYTES = 16
const MAX_KEY_VERSION = 2_147_483_647
const HEX_256_PATTERN = /^[0-9a-f]{64}$/i
const KEY_ENV_PATTERN = /^OFFER_MSG_KEY_([1-9]\d*)$/

const keyringSecrets = new WeakMap()

export class OfferMessageKeyConfigurationError extends Error {
  constructor(message = 'Offer message encryption key configuration is invalid or unavailable.') {
    super(message)
    this.name = 'OfferMessageKeyConfigurationError'
  }
}

export class OfferMessageCryptoError extends Error {
  constructor(message = 'Offer message cryptographic operation failed.') {
    super(message)
    this.name = 'OfferMessageCryptoError'
  }
}

function validateKeyVersion(version) {
  if (!Number.isInteger(version) || version < 1 || version > MAX_KEY_VERSION) {
    throw new OfferMessageKeyConfigurationError()
  }
  return version
}

function parseHexKey(hexValue) {
  if (typeof hexValue !== 'string' || !HEX_256_PATTERN.test(hexValue)) {
    throw new OfferMessageKeyConfigurationError()
  }
  const buf = Buffer.from(hexValue, 'hex')
  if (buf.length !== AES_256_BYTES) {
    throw new OfferMessageKeyConfigurationError()
  }
  return buf
}

function buildAad(offerId, senderUserId) {
  const oId = String(offerId ?? '').trim()
  const sId = String(senderUserId ?? '').trim()
  if (!/^\d+$/.test(oId) || !/^\d+$/.test(sId)) {
    throw new OfferMessageCryptoError('Valid offerId and senderUserId are required for AAD.')
  }
  return Buffer.from(`offer:${oId}:sender:${sId}`, 'utf8')
}

/**
 * Load active and historical AES-256-GCM keys from environment variables.
 * Key material is stored in a module-private WeakMap, never on the returned object.
 */
export function loadOfferMessageKeyring(env = process.env) {
  const versionText = env?.OFFER_MSG_CURRENT_KEY_VERSION
  if (typeof versionText !== 'string' || !/^[1-9]\d*$/.test(versionText.trim())) {
    throw new OfferMessageKeyConfigurationError()
  }
  const currentVersion = validateKeyVersion(Number(versionText.trim()))

  const keys = new Map()
  for (const [envName, envValue] of Object.entries(env ?? {})) {
    const match = KEY_ENV_PATTERN.exec(envName)
    if (!match) continue
    const version = validateKeyVersion(Number(match[1]))
    keys.set(version, parseHexKey(envValue))
  }

  if (!keys.has(currentVersion)) {
    throw new OfferMessageKeyConfigurationError()
  }

  const keyring = Object.freeze({ currentVersion })
  keyringSecrets.set(keyring, keys)
  return keyring
}

/** Create AES-256-GCM encrypt/decrypt helpers bound to a loaded keyring. */
export function createOfferMessageCrypto({ keyring } = {}) {
  if (!keyring || !keyringSecrets.has(keyring)) {
    throw new OfferMessageKeyConfigurationError()
  }

  return Object.freeze({
    currentVersion: keyring.currentVersion,

    encrypt(plaintext, { offerId, senderUserId } = {}) {
      if (typeof plaintext !== 'string' || plaintext.length === 0) {
        throw new OfferMessageCryptoError('Plaintext must be a non-empty string.')
      }
      const keys = keyringSecrets.get(keyring)
      const key = keys?.get(keyring.currentVersion)
      if (!Buffer.isBuffer(key) || key.length !== AES_256_BYTES) {
        throw new OfferMessageCryptoError()
      }

      const iv = randomBytes(GCM_IV_BYTES)
      const aad = buildAad(offerId, senderUserId)
      const cipher = createCipheriv('aes-256-gcm', key, iv)
      cipher.setAAD(aad)
      const ciphertext = Buffer.concat([cipher.update(plaintext, 'utf8'), cipher.final()])
      const authTag = cipher.getAuthTag()

      return {
        ciphertext,
        iv,
        authTag,
        keyVersion: keyring.currentVersion,
      }
    },

    decrypt({ ciphertext, iv, authTag, keyVersion, offerId, senderUserId } = {}) {
      if (!Buffer.isBuffer(ciphertext) || ciphertext.length === 0) {
        throw new OfferMessageCryptoError()
      }
      if (!Buffer.isBuffer(iv) || iv.length !== GCM_IV_BYTES) {
        throw new OfferMessageCryptoError()
      }
      if (!Buffer.isBuffer(authTag) || authTag.length !== GCM_AUTH_TAG_BYTES) {
        throw new OfferMessageCryptoError()
      }

      const keys = keyringSecrets.get(keyring)
      const key = keys?.get(keyVersion)
      if (!Buffer.isBuffer(key) || key.length !== AES_256_BYTES) {
        throw new OfferMessageCryptoError()
      }

      const aad = buildAad(offerId, senderUserId)
      try {
        const decipher = createDecipheriv('aes-256-gcm', key, iv)
        decipher.setAAD(aad)
        decipher.setAuthTag(authTag)
        const plainBuf = Buffer.concat([decipher.update(ciphertext), decipher.final()])
        return plainBuf.toString('utf8')
      } catch {
        throw new OfferMessageCryptoError()
      }
    },
  })
}
