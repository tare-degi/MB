import assert from 'node:assert/strict'
import test from 'node:test'
import {
  ARGON2_OPTIONS,
  PasswordPolicyError,
  hashPassword,
  validatePassword,
  verifyPassword,
} from '../src/auth/password.js'

test('password policy accepts a strong, non-common password', () => {
  assert.deepEqual(validatePassword('Mango!River72'), [])
})

test('password policy reports each missing requirement', () => {
  assert.deepEqual(validatePassword('short'), [
    'Use at least 8 characters.',
    'Include at least one uppercase letter.',
    'Include at least one number.',
    'Include at least one special character.',
  ])
})

test('password policy requires each character class and minimum length', () => {
  const errors = validatePassword('alllowercase')
  assert.ok(errors.includes('Include at least one uppercase letter.'))
  assert.ok(errors.includes('Include at least one number.'))
  assert.ok(errors.includes('Include at least one special character.'))

  assert.ok(validatePassword('Aa1!abc').includes('Use at least 8 characters.'))
  assert.ok(validatePassword('Aa!bcdef').includes('Include at least one number.'))
  assert.ok(validatePassword('Aa1bcdef').includes('Include at least one special character.'))
})

test('password policy accepts exactly 128 characters', () => {
  const password = `Aa1!${'x'.repeat(124)}`
  assert.equal(Array.from(password).length, 128)
  assert.deepEqual(validatePassword(password), [])
})

test('password policy rejects passwords longer than 128 characters', () => {
  const password = `Aa1!${'x'.repeat(125)}`
  assert.equal(Array.from(password).length, 129)
  assert.ok(validatePassword(password).includes('Use no more than 128 characters.'))
})

test('password policy rejects common values and predictable decorated variants', () => {
  for (const password of ['Password123!', 'P@ssw0rd2024', 'Carepoint2026!']) {
    assert.ok(validatePassword(password).includes('Choose a less common password.'), password)
  }
})

test('password policy rejects non-string values', () => {
  assert.deepEqual(validatePassword(null), ['Password must be a string.'])
})

test('hashPassword emits an Argon2id hash with the configured secure profile', async () => {
  const password = 'Mango!River72'
  const hash = await hashPassword(password)

  assert.match(hash, /^\$argon2id\$/)
  assert.match(hash, /m=19456,t=2,p=1/)
  assert.equal(await verifyPassword(password, hash), true)
  assert.deepEqual(ARGON2_OPTIONS, {
    type: 2,
    memoryCost: 19_456,
    timeCost: 2,
    parallelism: 1,
    hashLength: 32,
  })
})

test('hashPassword generates distinct hashes and rejects passwords outside policy', async () => {
  const password = 'Mango!River72'
  const [first, second] = await Promise.all([hashPassword(password), hashPassword(password)])
  assert.notEqual(first, second)
  await assert.rejects(hashPassword('weak'), error => {
    assert.ok(error instanceof PasswordPolicyError)
    assert.equal(error.message, 'Password does not meet the required policy.')
    assert.ok(Array.isArray(error.validationErrors))
    assert.equal(error.message.includes('weak'), false)
    return true
  })
})

test('verifyPassword rejects incorrect passwords and malformed hashes safely', async () => {
  const hash = await hashPassword('Mango!River72')
  assert.equal(await verifyPassword('Other!River72', hash), false)
  assert.equal(await verifyPassword('Mango!River72', 'not-a-valid-hash'), false)
  assert.equal(await verifyPassword('Mango!River72', ''), false)
  assert.equal(await verifyPassword(null, hash), false)
})
