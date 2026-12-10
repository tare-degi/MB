import test from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import createApp from '../src/app.js'
import { createAuthMiddleware } from '../src/auth/authMiddleware.js'
import { DoctorInvitationConflictError, DoctorInvitationDeliveryError } from '../src/auth/doctorInvitationService.js'

async function withApp(app, callback) {
  const server = createServer(app)
  await new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', resolve)
  })
  try {
    await callback(`http://127.0.0.1:${server.address().port}`)
  } finally {
    await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()))
  }
}

function createRouteHarness({ role = 'admin', status = 'active', authenticated = true, createFailure = null, listResult = null, revokeResult = null, resendResult = null, resendFailure = null } = {}) {
  const calls = []
  const listCalls = []
  const revokeCalls = []
  const resendCalls = []
  const validationCalls = []
  const acceptanceCalls = []
  const authMiddleware = createAuthMiddleware({
    sessionService: {
      async getSession(token) {
        if (!authenticated || token !== 'valid-session') return null
        return {
          id: 'session-1',
          userId: '77',
          role,
          status,
          emailVerifiedAt: role === 'patient' || role === 'doctor' ? new Date() : null,
          twoFactorAt: role === 'admin' || role === 'super_admin' ? new Date() : null,
        }
      },
      async validateCsrfToken(token, csrfToken) {
        return token === 'valid-session' && csrfToken === 'valid-csrf'
      },
    },
  })
  const app = createApp({
    doctorInvitationService: {
      async validateInvitation(input) {
        validationCalls.push(input)
        if (input.token !== 'A'.repeat(43)) return { status: 'invalid' }
        return {
          status: 'valid',
          invitation: {
            firstName: 'Ada',
            lastName: 'Okafor',
            maskedEmail: 'a***@example.test',
            expiresAt: new Date('2032-05-13T07:08:09.000Z'),
          },
        }
      },
      async acceptInvitation(input) {
        const { response: _response, ...recorded } = input
        acceptanceCalls.push(recorded)
        if (input.token === `${'B'.repeat(42)}A`) return { status: 'account_exists' }
        if (input.token !== 'A'.repeat(43)) return { status: 'invalid' }
        return {
          status: 'accepted',
          user: {
            id: '88',
            email: 'ada@example.test',
            name: 'Ada Okafor',
            role: 'DOCTOR',
          },
          profile: { approvalStatus: 'pending' },
        }
      },
      async createInvitation(input) {
        calls.push(input)
        if (createFailure) throw createFailure
        return {
          status: 'sent',
          invitation: { id: '42', expiresAt: new Date('2032-05-13T07:08:09.000Z') },
        }
      },
      async listInvitations() {
        listCalls.push(true)
        return listResult ?? {
          status: 'listed',
          invitations: [{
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
          }],
        }
      },
      async revokeInvitation(input) {
        revokeCalls.push(input)
        return revokeResult ?? { status: 'revoked' }
      },
      async resendInvitation(input) {
        resendCalls.push(input)
        if (resendFailure) throw resendFailure
        return resendResult ?? {
          status: 'sent',
          invitation: { id: '43', expiresAt: new Date('2032-05-13T07:08:09.000Z') },
        }
      },
    },
    authMiddleware,
  })
  return { app, calls, listCalls, revokeCalls, resendCalls, validationCalls, acceptanceCalls }
}

function requestOptions(body, authenticated = true) {
  return {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      ...(authenticated ? {
        cookie: 'carepoint_session=valid-session',
        'x-csrf-token': 'valid-csrf',
      } : {}),
    },
    body: JSON.stringify(body),
  }
}

test('create conflicts keep the 409 contract and log which duplicate matched', async () => {
  const logs = []
  const originalLog = console.log
  console.log = (...parts) => logs.push(parts)
  try {
    const { app } = createRouteHarness({
      createFailure: new DoctorInvitationConflictError('pending_invitation'),
    })
    await withApp(app, async baseUrl => {
      const response = await fetch(`${baseUrl}/api/admin/doctor-invitations`, requestOptions({
        firstName: 'Ada',
        lastName: 'Okafor',
        email: 'ada@example.test',
        phone: '+251 911 234 567',
      }))
      assert.equal(response.status, 409)
      assert.deepEqual(await response.json(), {
        error: 'An account or pending Doctor invitation already exists for this email.',
      })
    })
  } finally {
    console.log = originalLog
  }
  assert.deepEqual(logs, [
    ['doctor_invitation_conflict_pending_invitation', { event: 'doctor_invitation_conflict_pending_invitation' }],
  ])
})

test('active verified Admin and Super Admin create a Doctor invitation with a safe response', async t => {
  for (const role of ['admin', 'super_admin']) {
    await t.test(role, async () => {
      const { app, calls } = createRouteHarness({ role })
      await withApp(app, async baseUrl => {
        const response = await fetch(`${baseUrl}/api/admin/doctor-invitations`, requestOptions({
          firstName: 'Ada',
          lastName: 'Okafor',
          email: 'ada@example.test',
          phone: '+251 911 234 567',
        }))
        assert.equal(response.status, 201)
        assert.deepEqual(await response.json(), {
          message: 'Doctor invitation email sent.',
          invitation: { id: '42', expiresAt: '2032-05-13T07:08:09.000Z' },
        })
      })
      assert.deepEqual(calls, [{
        firstName: 'Ada',
        lastName: 'Okafor',
        email: 'ada@example.test',
        phone: '+251 911 234 567',
        actorUserId: '77',
        ip: '127.0.0.1',
      }])
    })
  }
})

test('rejects unauthenticated, Patient, Doctor, and inactive administrators before service', async t => {
  const scenarios = [
    { name: 'unauthenticated', options: { authenticated: false }, expectedStatus: 401 },
    { name: 'patient', options: { role: 'patient' }, expectedStatus: 403 },
    { name: 'doctor', options: { role: 'doctor' }, expectedStatus: 403 },
    { name: 'inactive Admin', options: { status: 'inactive' }, expectedStatus: 401 },
    { name: 'inactive Super Admin', options: { role: 'super_admin', status: 'inactive' }, expectedStatus: 401 },
  ]
  for (const scenario of scenarios) {
    await t.test(scenario.name, async () => {
      const { app, calls } = createRouteHarness(scenario.options)
      await withApp(app, async baseUrl => {
        const response = await fetch(`${baseUrl}/api/admin/doctor-invitations`, requestOptions({
          firstName: 'Ada',
          lastName: 'Okafor',
          email: 'ada@example.test',
        }, scenario.options.authenticated !== false))
        assert.equal(response.status, scenario.expectedStatus)
      })
      assert.deepEqual(calls, [])
    })
  }
})

test('rejects unexpected request fields and invalid required fields', async () => {
  const { app, calls } = createRouteHarness()
  await withApp(app, async baseUrl => {
    for (const body of [
      { firstName: 'Ada', lastName: 'Okafor', email: 'ada@example.test', role: 'doctor' },
      { firstName: 'Ada', email: 'ada@example.test' },
      { firstName: 'Ada', lastName: 'Okafor', email: 'bad email' },
    ]) {
      const response = await fetch(`${baseUrl}/api/admin/doctor-invitations`, requestOptions(body))
      assert.equal(response.status, 400)
    }
  })
  assert.deepEqual(calls, [])
})

test('public validation returns only safe invitee details and does not require authentication', async () => {
  const { app, validationCalls } = createRouteHarness({ authenticated: false })
  const token = 'A'.repeat(43)
  await withApp(app, async baseUrl => {
    const response = await fetch(
      `${baseUrl}/api/admin/doctor-invitations/validate`,
      requestOptions({ token }, false),
    )
    assert.equal(response.status, 200)
    const payload = await response.json()
    assert.deepEqual(payload, {
      valid: true,
      invitee: {
        firstName: 'Ada',
        lastName: 'Okafor',
        email: 'a***@example.test',
      },
      expiresAt: '2032-05-13T07:08:09.000Z',
    })
    assert.equal(JSON.stringify(payload).includes(token), false)
    assert.doesNotMatch(JSON.stringify(payload), /tokenHash|token_hash|invitedBy|doctor@example\.test/)
  })
  assert.deepEqual(validationCalls, [{ token }])
})

test('invalid tokens and invalid request bodies receive safe generic responses', async () => {
  const { app, validationCalls } = createRouteHarness()
  const unknownToken = `${'A'.repeat(42)}Q`
  await withApp(app, async baseUrl => {
    for (const body of [
      { token: unknownToken },
      {},
      { token: '' },
      { token: 'bad token' },
      { token: 'A'.repeat(21) },
      { token: 'A'.repeat(173) },
      { token: 'A'.repeat(43), email: 'doctor@example.test' },
    ]) {
      const response = await fetch(
        `${baseUrl}/api/admin/doctor-invitations/validate`,
        requestOptions(body, false),
      )
      if (body.token === unknownToken) {
        assert.equal(response.status, 200)
        assert.deepEqual(await response.json(), { valid: false, status: 'invalid' })
      } else {
        assert.equal(response.status, 400)
      }
    }
    const malformed = await fetch(`${baseUrl}/api/admin/doctor-invitations/validate`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{"token":',
    })
    assert.equal(malformed.status, 400)
  })
  assert.deepEqual(validationCalls, [{ token: unknownToken }])
})

test('public Doctor invitation validation is rate limited', async () => {
  const { app } = createRouteHarness()
  await withApp(app, async baseUrl => {
    let response
    for (let index = 0; index < 61; index += 1) {
      response = await fetch(
        `${baseUrl}/api/admin/doctor-invitations/validate`,
        requestOptions({ token: 'A'.repeat(43) }, false),
      )
    }
    assert.equal(response.status, 429)
    assert.ok(Number(response.headers.get('retry-after')) > 0)
    assert.deepEqual(await response.json(), { error: 'Too many requests. Please try again later.' })
  })
})

test('public acceptance creates only the invited Doctor account and returns pending approval', async () => {
  const { app, acceptanceCalls } = createRouteHarness({ authenticated: false })
  const token = 'A'.repeat(43)
  await withApp(app, async baseUrl => {
    const response = await fetch(
      `${baseUrl}/api/admin/doctor-invitations/accept`,
      requestOptions({ token, password: 'StrongPass9!' }, false),
    )
    assert.equal(response.status, 201)
    const payload = await response.json()
    assert.deepEqual(payload, {
      message: 'Doctor account created. Your professional profile is pending approval.',
      user: {
        id: '88',
        email: 'ada@example.test',
        name: 'Ada Okafor',
        role: 'DOCTOR',
      },
      profile: { approvalStatus: 'pending' },
    })
    assert.equal(JSON.stringify(payload).includes(token), false)
    assert.doesNotMatch(JSON.stringify(payload), /tokenHash|token_hash|password|session/i)
  })
  assert.deepEqual(acceptanceCalls, [{ token, password: 'StrongPass9!' }])
})

test('acceptance rejects malformed, missing, and unexpected request fields', async () => {
  const { app, acceptanceCalls } = createRouteHarness()
  await withApp(app, async baseUrl => {
    for (const body of [
      {},
      { token: 'A'.repeat(43) },
      { token: 'bad token', password: 'StrongPass9!' },
      { token: 'A'.repeat(43), password: 'StrongPass9!', role: 'super_admin' },
    ]) {
      const response = await fetch(
        `${baseUrl}/api/admin/doctor-invitations/accept`,
        requestOptions(body, false),
      )
      assert.equal(response.status, 400)
      assert.deepEqual(await response.json(), { valid: false, status: 'invalid' })
    }

    const malformed = await fetch(`${baseUrl}/api/admin/doctor-invitations/accept`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: '{"token":',
    })
    assert.equal(malformed.status, 400)
  })
  assert.deepEqual(acceptanceCalls, [])
})

test('acceptance returns generic invalid and conflict responses without invitation details', async () => {
  const { app } = createRouteHarness()
  await withApp(app, async baseUrl => {
    const invalid = await fetch(
      `${baseUrl}/api/admin/doctor-invitations/accept`,
      requestOptions({ token: `${'A'.repeat(42)}Q`, password: 'StrongPass9!' }, false),
    )
    assert.equal(invalid.status, 400)
    assert.deepEqual(await invalid.json(), { valid: false, status: 'invalid' })

    const conflict = await fetch(
      `${baseUrl}/api/admin/doctor-invitations/accept`,
      requestOptions({ token: `${'B'.repeat(42)}A`, password: 'StrongPass9!' }, false),
    )
    assert.equal(conflict.status, 409)
    assert.deepEqual(await conflict.json(), {
      code: 'doctor_invitation_account_exists',
      error: 'An account already exists for this invitation.',
    })
  })
})

test('public Doctor invitation acceptance is rate limited', async () => {
  const { app } = createRouteHarness()
  await withApp(app, async baseUrl => {
    let response
    for (let index = 0; index < 11; index += 1) {
      response = await fetch(
        `${baseUrl}/api/admin/doctor-invitations/accept`,
        requestOptions({ token: 'A'.repeat(43), password: 'StrongPass9!' }, false),
      )
    }
    assert.equal(response.status, 429)
    assert.ok(Number(response.headers.get('retry-after')) > 0)
    assert.deepEqual(await response.json(), { error: 'Too many requests. Please try again later.' })
  })
})

const EXPECTED_LISTED_INVITATION = Object.freeze({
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
})

test('invitation listing returns only safe fields for Admin and Super Admin sessions', async t => {
  for (const role of ['admin', 'super_admin']) {
    await t.test(role, async () => {
      const { app, listCalls } = createRouteHarness({ role })
      await withApp(app, async baseUrl => {
        const response = await fetch(`${baseUrl}/api/admin/doctor-invitations`, {
          method: 'GET',
          headers: { cookie: 'carepoint_session=valid-session' },
        })
        assert.equal(response.status, 200)
        const payload = await response.json()
        assert.deepEqual(payload, { invitations: [EXPECTED_LISTED_INVITATION] })
        assert.equal(JSON.stringify(payload).includes('token'), false)
        assert.match(JSON.stringify(payload), /admin@example\.test/)
      })
      assert.deepEqual(listCalls, [true])
    })
  }
})

test('invitation listing requires an authenticated administrator session', async t => {
  for (const scenario of [
    { name: 'unauthenticated', options: { authenticated: false }, expectedStatus: 401 },
    { name: 'patient', options: { role: 'patient' }, expectedStatus: 403 },
    { name: 'doctor', options: { role: 'doctor' }, expectedStatus: 403 },
  ]) {
    await t.test(scenario.name, async () => {
      const { app, listCalls } = createRouteHarness(scenario.options)
      await withApp(app, async baseUrl => {
        const response = await fetch(
          `${baseUrl}/api/admin/doctor-invitations`,
          {
            method: 'GET',
            headers: scenario.options.authenticated === false
              ? {}
              : { cookie: 'carepoint_session=valid-session' },
          },
        )
        assert.equal(response.status, scenario.expectedStatus)
      })
      assert.deepEqual(listCalls, [])
    })
  }
})

test('invitation listing reports an unexpected service result as a generic failure', async () => {
  const { app, listCalls } = createRouteHarness({ listResult: { status: 'listed', invitations: [{ id: '42' }] } })
  await withApp(app, async baseUrl => {
    const response = await fetch(`${baseUrl}/api/admin/doctor-invitations`, {
      method: 'GET',
      headers: { cookie: 'carepoint_session=valid-session' },
    })
    assert.equal(response.status, 500)
    assert.deepEqual(await response.json(), { error: 'Doctor invitation request could not be completed.' })
  })
  assert.deepEqual(listCalls, [true])
})

test('revoke revokes a pending invitation and returns a safe confirmation', async () => {
  const { app, revokeCalls } = createRouteHarness()
  await withApp(app, async baseUrl => {
    const response = await fetch(`${baseUrl}/api/admin/doctor-invitations/42`, {
      method: 'DELETE',
      headers: requestOptions({}, true).headers,
    })
    assert.equal(response.status, 200)
    assert.deepEqual(await response.json(), { message: 'Doctor invitation revoked.' })
  })
  assert.deepEqual(revokeCalls, [{ invitationId: '42', actorUserId: '77', ip: '127.0.0.1' }])
})

test('revoke rejects missing, non-revocable, and unauthorized requests before service success', async t => {
  for (const scenario of [
    {
      name: 'invalid identifier',
      request: baseUrl => fetch(`${baseUrl}/api/admin/doctor-invitations/not-a-number`, {
        method: 'DELETE', headers: requestOptions({}, true).headers,
      }),
      expectedStatus: 400,
      expectedBody: { error: 'A valid invitation identifier is required.' },
      authorize: false,
    },
    {
      name: 'not revocable',
      request: baseUrl => fetch(`${baseUrl}/api/admin/doctor-invitations/42`, {
        method: 'DELETE', headers: requestOptions({}, true).headers,
      }),
      expectedStatus: 404,
      expectedBody: { error: 'Invitation was not found or is no longer revocable.' },
      revokeResult: { status: 'not_revocable' },
    },
    {
      name: 'unauthenticated',
      request: baseUrl => fetch(`${baseUrl}/api/admin/doctor-invitations/42`, { method: 'DELETE' }),
      expectedStatus: 401,
      authorize: false,
    },
    {
      name: 'patient',
      request: baseUrl => fetch(`${baseUrl}/api/admin/doctor-invitations/42`, {
        method: 'DELETE', headers: requestOptions({}, true).headers,
      }),
      expectedStatus: 403,
      options: { role: 'patient' },
      authorize: false,
    },
  ]) {
    await t.test(scenario.name, async () => {
      const { app, revokeCalls } = createRouteHarness({
        revokeResult: scenario.revokeResult,
        ...(scenario.options ?? {}),
      })
      await withApp(app, async baseUrl => {
        const response = await scenario.request(baseUrl)
        assert.equal(response.status, scenario.expectedStatus)
        if (scenario.expectedBody) {
          assert.deepEqual(await response.json(), scenario.expectedBody)
        }
      })
      assert.deepEqual(revokeCalls, scenario.authorize === false ? [] : [{ invitationId: '42', actorUserId: '77', ip: '127.0.0.1' }])
    })
  }
})

test('DELETE without an identifier is rejected with guidance', async () => {
  const { app, revokeCalls } = createRouteHarness()
  await withApp(app, async baseUrl => {
    const response = await fetch(`${baseUrl}/api/admin/doctor-invitations`, {
      method: 'DELETE',
      headers: requestOptions({}, true).headers,
    })
    assert.equal(response.status, 400)
    assert.deepEqual(await response.json(), { error: 'A valid invitation identifier is required.' })
  })
  assert.deepEqual(revokeCalls, [])
})

test('resend revokes the pending invitation and returns the fresh invitation contract', async () => {
  const { app, resendCalls } = createRouteHarness()
  await withApp(app, async baseUrl => {
    const response = await fetch(`${baseUrl}/api/admin/doctor-invitations/resend`, requestOptions({
      email: 'ada@example.test',
    }))
    assert.equal(response.status, 200)
    assert.deepEqual(await response.json(), {
      message: 'Doctor invitation email sent.',
      invitation: { id: '43', expiresAt: '2032-05-13T07:08:09.000Z' },
    })
  })
  assert.deepEqual(resendCalls, [{ email: 'ada@example.test', actorUserId: '77', ip: '127.0.0.1' }])
})

test('resend reports missing pending invitations, conflicts, delivery failures, and bad input safely', async t => {
  for (const scenario of [
    {
      name: 'no pending invitation',
      resendResult: { status: 'not_pending' },
      expectedStatus: 404,
      expectedBody: { error: 'No pending Doctor invitation exists for this email.' },
    },
    {
      name: 'account conflict',
      resendFailure: new DoctorInvitationConflictError('existing_account'),
      expectedStatus: 409,
      expectedBody: { error: 'An account or pending Doctor invitation already exists for this email.' },
      conflictLog: 'doctor_invitation_conflict_existing_account',
    },
    {
      name: 'delivery failure',
      resendFailure: new DoctorInvitationDeliveryError(),
      expectedStatus: 503,
      expectedBody: { error: 'Invitation email could not be sent; the invitation was invalidated.' },
    },
    {
      name: 'malformed body',
      body: { email: 'not-an-email' },
      expectedStatus: 400,
      expectedBody: { error: 'Enter a valid email address.' },
    },
    {
      name: 'unexpected body fields',
      body: { email: 'ada@example.test', role: 'super_admin' },
      expectedStatus: 400,
      expectedBody: { error: 'Enter a valid email address.' },
    },
  ]) {
    await t.test(scenario.name, async () => {
      const logs = []
      const originalLog = console.log
      if (scenario.conflictLog) console.log = (...parts) => logs.push(parts)
      try {
        const { app, resendCalls } = createRouteHarness({
          resendResult: scenario.resendResult,
          resendFailure: scenario.resendFailure,
        })
        await withApp(app, async baseUrl => {
          const response = await fetch(
            `${baseUrl}/api/admin/doctor-invitations/resend`,
            requestOptions(scenario.body ?? { email: 'ada@example.test' }),
          )
          assert.equal(response.status, scenario.expectedStatus)
          assert.deepEqual(await response.json(), scenario.expectedBody)
        })
        if (scenario.conflictLog) {
          assert.deepEqual(logs.map(event => event[0]), [scenario.conflictLog])
        } else {
          assert.deepEqual(logs, [])
        }
        // The service is invoked only for valid, typed bodies.
        assert.deepEqual(resendCalls, scenario.body ? [] : [{ email: 'ada@example.test', actorUserId: '77', ip: '127.0.0.1' }])
      } finally {
        console.log = originalLog
      }
    })
  }
})

test('resend requires an authenticated administrator session', async t => {
  for (const scenario of [
    { name: 'unauthenticated', options: { authenticated: false }, expectedStatus: 401 },
    { name: 'patient', options: { role: 'patient' }, expectedStatus: 403 },
    { name: 'doctor', options: { role: 'doctor' }, expectedStatus: 403 },
  ]) {
    await t.test(scenario.name, async () => {
      const { app, resendCalls } = createRouteHarness(scenario.options)
      await withApp(app, async baseUrl => {
        const response = await fetch(
          `${baseUrl}/api/admin/doctor-invitations/resend`,
          requestOptions({ email: 'ada@example.test' }, scenario.options.authenticated),
        )
        assert.equal(response.status, scenario.expectedStatus)
      })
      assert.deepEqual(resendCalls, [])
    })
  }
})
