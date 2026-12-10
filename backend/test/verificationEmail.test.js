import test from 'node:test'
import assert from 'node:assert/strict'
import { buildVerificationEmail } from '../src/auth/verificationEmail.js'

test('verification email includes the code, expiry and text alternative without remote assets', () => {
  const message = buildVerificationEmail({ firstName: 'Ada', code: '123456', expiresInMinutes: 15 })

  assert.equal(message.subject, 'Verify your email address | Carepoint')
  assert.match(message.text, /123456/)
  assert.match(message.text, /15 minutes/)
  assert.match(message.html, /123456/)
  assert.match(message.html, /15 minutes/)
  assert.match(message.html, /Carepoint/)
  assert.doesNotMatch(message.html, /<script|<img|https?:\/\//i)
})

test('verification email escapes personal display text and rejects invalid codes and expiry', () => {
  const message = buildVerificationEmail({ firstName: '<Ada>', code: '123456' })
  assert.match(message.html, /&lt;Ada&gt;/)
  assert.throws(() => buildVerificationEmail({ firstName: 'Ada', code: '12345' }), /six digits/)
  assert.throws(() => buildVerificationEmail({ firstName: 'Ada', code: '123456', expiresInMinutes: 0 }), /expiry/)
})

test('verification email accepts valid OTP codes between 6 and 10 digits', () => {
  for (const length of [6, 7, 8, 9, 10]) {
    const code = '1234567890'.slice(0, length)
    const message = buildVerificationEmail({ firstName: 'Ada', code })
    assert.match(message.html, new RegExp(code))
    assert.match(message.text, new RegExp(code))
  }
  assert.throws(() => buildVerificationEmail({ firstName: 'Ada', code: '12345678901' }), /six digits/)
})
