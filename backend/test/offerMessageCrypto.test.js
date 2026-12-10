import test from 'node:test'
import assert from 'node:assert/strict'
import {
  createOfferMessageCrypto,
  loadOfferMessageKeyring,
  OfferMessageCryptoError,
  OfferMessageKeyConfigurationError,
} from '../src/auth/offerMessageCrypto.js'

const KEY_1 = '11'.repeat(32)
const KEY_2 = '22'.repeat(32)

test('offerMessageCrypto encrypts and decrypts with unique 12-byte IVs and 16-byte auth tags', () => {
  const keyring = loadOfferMessageKeyring({
    OFFER_MSG_CURRENT_KEY_VERSION: '1',
    OFFER_MSG_KEY_1: KEY_1,
  })
  assert.equal(JSON.stringify(keyring).includes(KEY_1), false)

  const crypto = createOfferMessageCrypto({ keyring })
  const e1 = crypto.encrypt('Hello Doctor', { offerId: '101', senderUserId: '20' })
  const e2 = crypto.encrypt('Hello Doctor', { offerId: '101', senderUserId: '20' })

  assert.equal(e1.iv.length, 12)
  assert.equal(e1.authTag.length, 16)
  assert.equal(e1.keyVersion, 1)
  assert.notEqual(e1.iv.toString('hex'), e2.iv.toString('hex'))

  assert.equal(crypto.decrypt({ ...e1, offerId: '101', senderUserId: '20' }), 'Hello Doctor')
  assert.equal(crypto.decrypt({ ...e2, offerId: '101', senderUserId: '20' }), 'Hello Doctor')
})

test('offerMessageCrypto rejects tampered ciphertext, IV, authTag, and mismatched AAD', () => {
  const keyring = loadOfferMessageKeyring({
    OFFER_MSG_CURRENT_KEY_VERSION: '1',
    OFFER_MSG_KEY_1: KEY_1,
  })
  const crypto = createOfferMessageCrypto({ keyring })
  const encrypted = crypto.encrypt('Sensitive note', { offerId: '101', senderUserId: '20' })

  const badCipher = Buffer.from(encrypted.ciphertext)
  badCipher[0] ^= 0xff
  assert.throws(
    () => crypto.decrypt({ ...encrypted, ciphertext: badCipher, offerId: '101', senderUserId: '20' }),
    OfferMessageCryptoError
  )

  const badIv = Buffer.from(encrypted.iv)
  badIv[0] ^= 0xff
  assert.throws(
    () => crypto.decrypt({ ...encrypted, iv: badIv, offerId: '101', senderUserId: '20' }),
    OfferMessageCryptoError
  )

  const badTag = Buffer.from(encrypted.authTag)
  badTag[0] ^= 0xff
  assert.throws(
    () => crypto.decrypt({ ...encrypted, authTag: badTag, offerId: '101', senderUserId: '20' }),
    OfferMessageCryptoError
  )

  assert.throws(
    () => crypto.decrypt({ ...encrypted, offerId: '102', senderUserId: '20' }),
    OfferMessageCryptoError
  )
  assert.throws(
    () => crypto.decrypt({ ...encrypted, offerId: '101', senderUserId: '21' }),
    OfferMessageCryptoError
  )
})

test('offerMessageCrypto supports key rotation while decrypting historical messages', () => {
  const v1Keyring = loadOfferMessageKeyring({
    OFFER_MSG_CURRENT_KEY_VERSION: '1',
    OFFER_MSG_KEY_1: KEY_1,
  })
  const v1Crypto = createOfferMessageCrypto({ keyring: v1Keyring })
  const oldMsg = v1Crypto.encrypt('Message from v1', { offerId: '50', senderUserId: '10' })

  const rotatedKeyring = loadOfferMessageKeyring({
    OFFER_MSG_CURRENT_KEY_VERSION: '2',
    OFFER_MSG_KEY_1: KEY_1,
    OFFER_MSG_KEY_2: KEY_2,
  })
  const rotatedCrypto = createOfferMessageCrypto({ keyring: rotatedKeyring })
  const newMsg = rotatedCrypto.encrypt('Message from v2', { offerId: '50', senderUserId: '10' })

  assert.equal(newMsg.keyVersion, 2)
  assert.equal(rotatedCrypto.decrypt({ ...oldMsg, offerId: '50', senderUserId: '10' }), 'Message from v1')
  assert.equal(rotatedCrypto.decrypt({ ...newMsg, offerId: '50', senderUserId: '10' }), 'Message from v2')
})

test('loadOfferMessageKeyring fails closed on missing or malformed key configuration', () => {
  for (const badEnv of [
    {},
    { OFFER_MSG_CURRENT_KEY_VERSION: '0', OFFER_MSG_KEY_1: KEY_1 },
    { OFFER_MSG_CURRENT_KEY_VERSION: '2', OFFER_MSG_KEY_1: KEY_1 },
    { OFFER_MSG_CURRENT_KEY_VERSION: '1', OFFER_MSG_KEY_1: 'too-short' },
    { OFFER_MSG_CURRENT_KEY_VERSION: '1', OFFER_MSG_KEY_1: 'zz'.repeat(32) },
  ]) {
    assert.throws(() => loadOfferMessageKeyring(badEnv), OfferMessageKeyConfigurationError)
  }
})
