import test from 'node:test'
import assert from 'node:assert/strict'
import {
  acceptAdminInvitation,
  createAdminInvitation,
  readInvitationToken,
  revokeAdminInvitation,
  validateAdminInvitation,
  validateAdminInvitationFields,
  validateInvitationRegistration,
} from '../src/api/adminInvitations.js'
import { ApiRequestError } from '../src/api/client.js'
import { isSuperAdminSession } from '../src/auth/sessionPolicy.js'

test('only a verified Super Admin session qualifies for invitation management', () => {
  assert.equal(isSuperAdminSession({ role: 'SUPER_ADMIN', twoFactorVerified: true }), true)
  assert.equal(isSuperAdminSession({ role: 'SUPER_ADMIN', twoFactorVerified: false }), false)
  assert.equal(isSuperAdminSession({ role: 'ADMIN', twoFactorVerified: true }), false)
  assert.equal(isSuperAdminSession({ role: 'PATIENT', twoFactorVerified: true }), false)
})

test('invitation form validation enforces name, email, password policy, and confirmation', () => {
  assert.equal(validateAdminInvitationFields({ fullName: 'Ada Admin', email: 'ada@example.test' }), '')
  assert.equal(validateAdminInvitationFields({ fullName: 'Ada', email: 'ada@example.test' }), "Enter the invitee's first and last name.")
  assert.equal(validateAdminInvitationFields({ fullName: 'Ada Admin', email: 'not-an-email' }), 'Enter a valid email address.')
  assert.equal(validateAdminInvitationFields({ fullName: 'Ada Admin', email: 'ada@example.test\r\nBcc:x' }), 'Enter a valid email address.')
  assert.equal(validateInvitationRegistration({ password: 'StrongPass9!', confirmPassword: 'StrongPass9!' }), '')
  assert.equal(validateInvitationRegistration({ password: 'short', confirmPassword: 'short' }), 'Use at least 8 characters.')
  assert.equal(validateInvitationRegistration({ password: 'StrongPass9!', confirmPassword: 'OtherPass9!' }), 'Passwords must match.')
  assert.equal(validateInvitationRegistration({ password: 'weakpass1', confirmPassword: 'weakpass1' }), 'Include uppercase and lowercase letters, a number, and a special character.')
  assert.equal(validateInvitationRegistration({ password: `${'A'.repeat(127)}a1!`, confirmPassword: `${'A'.repeat(127)}a1!` }), 'Use no more than 128 characters.')
})

test('invitation token reader supports the registration URL and strips tokens from the address', () => {
  const query = readInvitationToken({
    pathname: '/admin/invite',
    search: '?token=query-secret&source=email',
    hash: '',
  })
  assert.deepEqual(query, {
    token: 'query-secret',
    cleanUrl: '/admin/invite?source=email',
  })

  const fragment = readInvitationToken({
    pathname: '/admin/invite',
    search: '',
    hash: '#token=fragment-secret',
  })
  assert.deepEqual(fragment, {
    token: 'fragment-secret',
    cleanUrl: '/admin/invite',
  })
})

test('invitation APIs use only the existing request contracts and never put tokens in request URLs', async t => {
  const requests = []
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    requests.push({ url, options })
    const payload = options.method === 'DELETE'
      ? { message: 'Admin invitation revoked.' }
      : url.endsWith('/validate')
        ? { valid: true, invitee: { firstName: 'Ada', lastName: 'Admin', email: 'a***@example.test' }, expiresAt: '2032-05-13T07:08:09.000Z' }
        : url.endsWith('/accept')
          ? { message: 'Admin account created.', user: { id: '88', email: 'ada@example.test', name: 'Ada Admin', role: 'ADMIN' } }
          : { message: 'Admin invitation email sent.', invitation: { id: '42', expiresAt: '2032-05-13T07:08:09.000Z' } }
    return new Response(JSON.stringify(payload), { status: options.method === 'DELETE' ? 200 : url.endsWith('/accept') ? 201 : url.endsWith('/validate') ? 200 : 201 })
  })

  const created = await createAdminInvitation({ fullName: 'Ada Admin', email: 'ada@example.test' })
  const revoked = await revokeAdminInvitation(created.invitation.id)
  const token = 'raw-token-that-must-not-be-in-the-url'
  const validation = await validateAdminInvitation(token)
  const accepted = await acceptAdminInvitation({ token, password: 'StrongPass9!' })

  assert.equal(created.invitation.id, '42')
  assert.equal(revoked.message, 'Admin invitation revoked.')
  assert.equal(validation.valid, true)
  assert.equal(accepted.user.role, 'ADMIN')
  assert.deepEqual(requests.map(({ url, options }) => [url, options.method]), [
    ['/api/admin/invitations', 'POST'],
    ['/api/admin/invitations/42', 'DELETE'],
    ['/api/admin/invitations/validate', 'POST'],
    ['/api/admin/invitations/accept', 'POST'],
  ])
  assert.equal(requests.some(({ url }) => url.includes(token)), false)
  assert.deepEqual(JSON.parse(requests[0].options.body), {
    fullName: 'Ada Admin',
    email: 'ada@example.test',
  })
  assert.deepEqual(JSON.parse(requests[2].options.body), { token })
  assert.deepEqual(JSON.parse(requests[3].options.body), { token, password: 'StrongPass9!' })
})

test('invitation acceptance client surfaces API errors without echoing the raw token', async t => {
  const token = 'one-time-token-not-for-storage'
  const originalDocument = globalThis.document
  globalThis.document = { cookie: '' }
  t.after(() => {
    if (originalDocument === undefined) delete globalThis.document
    else globalThis.document = originalDocument
  })
  t.mock.method(globalThis, 'fetch', async url => {
    assert.equal(url, '/api/admin/invitations/accept')
    return new Response(JSON.stringify({
      code: 'admin_invitation_invalid',
      error: 'This invitation is invalid, expired, or no longer usable.',
    }), { status: 400 })
  })

  await assert.rejects(acceptAdminInvitation({ token, password: 'StrongPass9!' }), error => {
    assert.ok(error instanceof ApiRequestError)
    assert.equal(error.status, 400)
    assert.equal(error.payload.code, 'admin_invitation_invalid')
    assert.equal(error.message.includes(token), false)
    return true
  })
})
