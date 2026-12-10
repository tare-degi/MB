import test from 'node:test'
import assert from 'node:assert/strict'
import {
  acceptDoctorInvitation,
  createDoctorInvitation,
  listDoctorInvitations,
  parseCreatedDoctorInvitation,
  parseDoctorInvitationList,
  readDoctorInvitationToken,
  resendDoctorInvitation,
  revokeDoctorInvitation,
  validateDoctorInvitation,
  validateDoctorInvitationRegistration,
} from '../src/api/doctorInvitations.js'
import { ApiRequestError } from '../src/api/client.js'

test('Doctor invitation token is captured and removed from the URL', () => {
  assert.deepEqual(readDoctorInvitationToken({
    pathname: '/doctor/invite',
    search: '?token=query-secret&source=email',
    hash: '',
  }), {
    token: 'query-secret',
    cleanUrl: '/doctor/invite?source=email',
  })
  assert.deepEqual(readDoctorInvitationToken({
    pathname: '/doctor/invite',
    search: '',
    hash: '#token=fragment-secret&source=email',
  }), {
    token: 'fragment-secret',
    cleanUrl: '/doctor/invite#source=email',
  })
  assert.deepEqual(readDoctorInvitationToken({
    pathname: '/doctor/invite',
    search: '',
    hash: '',
  }), {
    token: '',
    cleanUrl: '/doctor/invite',
  })
})

test('Doctor invitation password validation follows the existing registration policy', () => {
  assert.equal(validateDoctorInvitationRegistration({
    password: 'StrongPass9!',
    confirmPassword: 'StrongPass9!',
  }), '')
  assert.equal(validateDoctorInvitationRegistration({
    password: 'short',
    confirmPassword: 'short',
  }), 'Use at least 8 characters.')
  assert.equal(validateDoctorInvitationRegistration({
    password: 'weakpass1',
    confirmPassword: 'weakpass1',
  }), 'Include uppercase and lowercase letters, a number, and a special character.')
  assert.equal(validateDoctorInvitationRegistration({
    password: 'StrongPass9!',
    confirmPassword: 'OtherPass9!',
  }), 'Passwords must match.')
  const tooLong = 'A'.repeat(127) + 'a1!'
  assert.equal(validateDoctorInvitationRegistration({
    password: tooLong,
    confirmPassword: tooLong,
  }), 'Use no more than 128 characters.')
})

test('Doctor invitation APIs send tokens only in POST bodies', async t => {
  const requests = []
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    requests.push({ url, options })
    const accepting = url.endsWith('/accept')
    return new Response(JSON.stringify(accepting
      ? {
        message: 'Doctor account created.',
        user: { id: '88', email: 'ada@example.test', name: 'Ada Okafor', role: 'DOCTOR' },
        profile: { approvalStatus: 'pending' },
      }
      : {
        valid: true,
        invitee: { firstName: 'Ada', lastName: 'Okafor', email: 'a***@example.test' },
        expiresAt: '2032-05-13T07:08:09.000Z',
      }), { status: accepting ? 201 : 200 })
  })

  const token = 'raw-doctor-invitation-token'
  const validation = await validateDoctorInvitation(token)
  const acceptance = await acceptDoctorInvitation({ token, password: 'StrongPass9!' })

  assert.equal(validation.valid, true)
  assert.equal(acceptance.user.role, 'DOCTOR')
  assert.equal(acceptance.profile.approvalStatus, 'pending')
  assert.deepEqual(requests.map(({ url, options }) => [url, options.method]), [
    ['/api/admin/doctor-invitations/validate', 'POST'],
    ['/api/admin/doctor-invitations/accept', 'POST'],
  ])
  assert.equal(requests.some(({ url }) => url.includes(token)), false)
  assert.deepEqual(JSON.parse(requests[0].options.body), { token })
  assert.deepEqual(JSON.parse(requests[1].options.body), { token, password: 'StrongPass9!' })
})

test('Doctor invitation acceptance errors do not echo the token or password', async t => {
  const token = 'one-time-doctor-token'
  const password = 'StrongPass9!'
  t.mock.method(globalThis, 'fetch', async (url) => {
    assert.equal(url, '/api/admin/doctor-invitations/accept')
    return new Response(JSON.stringify({
      valid: false,
      status: 'invalid',
    }), { status: 400 })
  })

  await assert.rejects(acceptDoctorInvitation({ token, password }), error => {
    assert.ok(error instanceof ApiRequestError)
    assert.equal(error.status, 400)
    assert.equal(error.message.includes(token), false)
    assert.equal(error.message.includes(password), false)
    return true
  })
})

test('createDoctorInvitation sends the expected request body', async t => {
  const requests = []
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    requests.push({ url, options })
    return new Response(JSON.stringify({
      message: 'Doctor invitation email sent.',
      invitation: { id: '42', expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000) },
    }), { status: 201 })
  })

  const result = await createDoctorInvitation({
    firstName: 'Ada',
    lastName: 'Okafor',
    email: 'ada@example.test',
    phone: '+1 555 0100',
  })

  assert.equal(result.message, 'Doctor invitation email sent.')
  assert.equal(result.invitation.id, '42')
  assert.deepEqual(requests.map(({ url, options }) => [url, options.method]), [
    ['/api/admin/doctor-invitations', 'POST'],
  ])
  assert.deepEqual(JSON.parse(requests[0].options.body), {
    firstName: 'Ada',
    lastName: 'Okafor',
    email: 'ada@example.test',
    phone: '+1 555 0100',
  })
})

test('createDoctorInvitation omits phone when not provided', async t => {
  const requests = []
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    requests.push({ url, options })
    return new Response(JSON.stringify({
      message: 'Doctor invitation email sent.',
      invitation: { id: '43', expiresAt: new Date(Date.now() + 7 * 24 * 60 * 60 * 1000) },
    }), { status: 201 })
  })

  await createDoctorInvitation({
    firstName: 'Ada',
    lastName: 'Okafor',
    email: 'ada@example.test',
  })

  const body = JSON.parse(requests[0].options.body)
  assert.equal(body.firstName, 'Ada')
  assert.equal(body.lastName, 'Okafor')
  assert.equal(body.email, 'ada@example.test')
  assert.equal(Object.hasOwn(body, 'phone'), false)
})

test('createDoctorInvitation surfaces 400 input validation errors', async t => {
  t.mock.method(globalThis, 'fetch', async () => {
    return new Response(JSON.stringify({ error: 'Provide a first name, last name, and valid email address.' }), { status: 400 })
  })

  await assert.rejects(createDoctorInvitation({
    firstName: '',
    lastName: '',
    email: 'not-an-email',
  }), error => {
    assert.ok(error instanceof ApiRequestError)
    assert.equal(error.status, 400)
    return true
  })
})

test('createDoctorInvitation surfaces 403 authorization errors', async t => {
  t.mock.method(globalThis, 'fetch', async () => {
    return new Response(JSON.stringify({ error: 'Access denied.' }), { status: 403 })
  })

  await assert.rejects(createDoctorInvitation({
    firstName: 'Ada',
    lastName: 'Okafor',
    email: 'ada@example.test',
  }), error => {
    assert.ok(error instanceof ApiRequestError)
    assert.equal(error.status, 403)
    return true
  })
})

test('createDoctorInvitation surfaces 409 conflict errors', async t => {
  t.mock.method(globalThis, 'fetch', async () => {
    return new Response(JSON.stringify({ error: 'An account or pending Doctor invitation already exists for this email.' }), { status: 409 })
  })

  await assert.rejects(createDoctorInvitation({
    firstName: 'Ada',
    lastName: 'Okafor',
    email: 'ada@example.test',
  }), error => {
    assert.ok(error instanceof ApiRequestError)
    assert.equal(error.status, 409)
    return true
  })
})

test('createDoctorInvitation surfaces 503 email delivery failure', async t => {
  t.mock.method(globalThis, 'fetch', async () => {
    return new Response(JSON.stringify({ error: 'Invitation email could not be sent; the invitation was invalidated.' }), { status: 503 })
  })

  await assert.rejects(createDoctorInvitation({
    firstName: 'Ada',
    lastName: 'Okafor',
    email: 'ada@example.test',
  }), error => {
    assert.ok(error instanceof ApiRequestError)
    assert.equal(error.status, 503)
    return true
  })
})

function listedInvitation() {
  return {
    id: '42',
    email: 'ada@example.test',
    firstName: 'Ada',
    lastName: 'Okafor',
    status: 'pending',
    createdAt: '2032-05-06T07:08:09.000Z',
    expiresAt: '2032-05-13T07:08:09.000Z',
    acceptedAt: null,
    revokedAt: null,
    invitedByUserId: '77',
    invitedByEmail: 'admin@example.test',
  }
}

test('parses a well-formed management list response', () => {
  assert.deepEqual(parseDoctorInvitationList({
    invitations: [listedInvitation()],
  }), [listedInvitation()])
})

test('rejects management list responses that do not match the contract', async t => {
  const cases = [
    null,
    undefined,
    {},
    { invitations: 'not-an-array' },
    { invitations: [null] },
    { invitations: [{ ...listedInvitation(), id: '' }] },
    { invitations: [{ ...listedInvitation(), email: 'not-an-email' }] },
    { invitations: [{ ...listedInvitation(), firstName: null }] },
    { invitations: [{ ...listedInvitation(), lastName: 7 }] },
    { invitations: [{ ...listedInvitation(), status: 'scheduled' }] },
    { invitations: [{ ...listedInvitation(), createdAt: 'not-a-date' }] },
    { invitations: [{ ...listedInvitation(), expiresAt: 123 }] },
    { invitations: [{ ...listedInvitation(), acceptedAt: 'not-a-date' }] },
    { invitations: [{ ...listedInvitation(), revokedAt: { deep: true } }] },
    { invitations: [{ ...listedInvitation(), invitedByUserId: 77 }] },
    { invitations: [{ ...listedInvitation(), invitedByEmail: '' }] },
  ]
  for (const [index, result] of cases.entries()) {
    await t.test(`case ${index + 1}`, () => {
      assert.equal(parseDoctorInvitationList(result), null)
    })
  }
})

test('listDoctorInvitation sends a GET without a body and sanitizes the list', async t => {
  const requests = []
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    requests.push({ url, options })
    return new Response(JSON.stringify({ invitations: [listedInvitation()] }), { status: 200 })
  })

  const result = await listDoctorInvitations()

  assert.deepEqual(result, { invitations: [listedInvitation()] })
  assert.deepEqual(requests.map(({ url, options }) => [url, options.method, options.body]), [
    ['/api/admin/doctor-invitations', 'GET', undefined],
  ])
})

test('listDoctorInvitation surfaces authorization and failure errors', async t => {
  for (const scenario of [
    { status: 401, body: { error: 'Authentication required.' } },
    { status: 403, body: { error: 'Access denied.' } },
    { status: 500, body: { error: 'Doctor invitation request could not be completed.' } },
  ]) {
    await t.test(`status ${scenario.status}`, async () => {
      t.mock.method(globalThis, 'fetch', async () => {
        return new Response(JSON.stringify(scenario.body), { status: scenario.status })
      })
      await assert.rejects(listDoctorInvitations(), error => {
        assert.ok(error instanceof ApiRequestError)
        assert.equal(error.status, scenario.status)
        return true
      })
    })
  }
})

test('revokeDoctorInvitation sends DELETE to the invitation path', async t => {
  const requests = []
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    requests.push({ url, options })
    return new Response(JSON.stringify({ message: 'Doctor invitation revoked.' }), { status: 200 })
  })

  const result = await revokeDoctorInvitation('42')

  assert.deepEqual(result, { message: 'Doctor invitation revoked.' })
  assert.deepEqual(requests.map(({ url, options }) => [url, options.method, options.body]), [
    ['/api/admin/doctor-invitations/42', 'DELETE', undefined],
  ])
})

test('revokeDoctorInvitation rejects unexpected revocation responses', async t => {
  t.mock.method(globalThis, 'fetch', async () => {
    return new Response(JSON.stringify({ message: 'Doctor invitation revoked.' }), { status: 404 })
  })

  // A non-2xx status must surface as an ApiRequestError even when the body
  // prints a success-looking message.
  await assert.rejects(revokeDoctorInvitation('42'), error => {
    assert.ok(error instanceof ApiRequestError)
    assert.equal(error.status, 404)
    return true
  })
})

test('resendDoctorInvitation posts the email and matches the created contract', async t => {
  const requests = []
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    requests.push({ url, options })
    return new Response(JSON.stringify({
      message: 'Doctor invitation email sent.',
      invitation: { id: '43', expiresAt: '2032-05-13T07:08:09.000Z' },
    }), { status: 200 })
  })

  const result = await resendDoctorInvitation({ email: 'ada@example.test' })

  assert.deepEqual(parseCreatedDoctorInvitation(result), {
    id: '43',
    expiresAt: '2032-05-13T07:08:09.000Z',
  })
  assert.deepEqual(requests.map(({ url, options }) => [url, options.method]), [
    ['/api/admin/doctor-invitations/resend', 'POST'],
  ])
  assert.deepEqual(JSON.parse(requests[0].options.body), { email: 'ada@example.test' })
})

test('resendDoctorInvitation surfaces missing-pending and delivery errors', async t => {
  for (const scenario of [
    { status: 404, body: { error: 'No pending Doctor invitation exists for this email.' } },
    { status: 503, body: { error: 'Invitation email could not be sent; the invitation was invalidated.' } },
  ]) {
    await t.test(`status ${scenario.status}`, async () => {
      t.mock.method(globalThis, 'fetch', async () => {
        return new Response(JSON.stringify(scenario.body), { status: scenario.status })
      })
      await assert.rejects(resendDoctorInvitation({ email: 'ada@example.test' }), error => {
        assert.ok(error instanceof ApiRequestError)
        assert.equal(error.status, scenario.status)
        return true
      })
    })
  }
})
