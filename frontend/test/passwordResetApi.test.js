import test from 'node:test'
import assert from 'node:assert/strict'
import { readResetToken, requestPasswordReset, submitPasswordReset } from '../src/auth/passwordResetApi.js'

test('forgot-password uses the backend endpoint and sends only the normalized email', async () => {
  let call
  const fakeApiPost = async (...args) => { call = args; return { message: 'generic' } }
  assert.deepEqual(await requestPasswordReset(fakeApiPost, ' person@example.test '), { message: 'generic' })
  assert.deepEqual(call, ['/api/auth/forgot-password', { email: 'person@example.test' }])
})

test('reset submission sends token and new password only to the backend reset endpoint', async () => {
  let call
  const fakeApiPost = async (...args) => { call = args; return { message: 'updated' } }
  await submitPasswordReset(fakeApiPost, 'opaque-token', 'StrongPass9!')
  assert.deepEqual(call, ['/api/auth/reset-password', { token: 'opaque-token', password: 'StrongPass9!' }])
})

test('forgot/reset helpers reject malformed input before making requests', async () => {
  let calls = 0
  const fakeApiPost = async () => { calls += 1 }
  await assert.rejects(requestPasswordReset(fakeApiPost, 'bad-address'), /valid email/)
  await assert.rejects(submitPasswordReset(fakeApiPost, '', 'StrongPass9!'), /invalid or has expired/)
  assert.equal(calls, 0)
})

test('reset tokens are read from a URL fragment and tolerate encoding', () => {
  assert.equal(readResetToken('#token=abc_def-123'), 'abc_def-123')
  assert.equal(readResetToken('#token=abc%2Fdef'), 'abc/def')
  assert.equal(readResetToken(''), '')
})
