import test from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import createApp from '../src/app.js'
import { createAuthMiddleware } from '../src/auth/authMiddleware.js'
import {
  AdminInvitationConflictError,
  AdminInvitationDeliveryError,
  AdminInvitationInputError,
} from '../src/auth/adminInvitationService.js'
import { PasswordPolicyError } from '../src/auth/password.js'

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

function createRouteHarness({
  role = 'super_admin',
  status = 'active',
  twoFactorAt = new Date(),
  serviceOverrides = {},
  acceptanceServiceOverrides = {},
} = {}) {
  const calls = []
  const adminInvitationService = {
    async createInvitation(input) {
      calls.push(['createInvitation', input])
      return {
        status: 'sent',
        invitation: {
          id: '42',
          expiresAt: new Date('2032-05-13T07:08:09.000Z'),
          token: 'raw-invitation-token',
          tokenHash: 'a'.repeat(64),
        },
      }
    },
    async revokeInvitation(input) {
      calls.push(['revokeInvitation', input])
      return { status: 'revoked' }
    },
    ...serviceOverrides,
  }
  const adminInvitationAcceptanceService = {
    async validateInvitation(input) {
      calls.push(['validateInvitation', input])
      return {
        status: 'valid',
        invitation: {
          firstName: 'Ada',
          lastName: 'Admin',
          maskedEmail: 'a***@example.test',
          expiresAt: new Date('2032-05-13T07:08:09.000Z'),
        },
      }
    },
    async acceptInvitation(input) {
      calls.push(['acceptInvitation', input])
      return {
        status: 'accepted',
        user: {
          id: '88',
          email: 'ada@example.test',
          name: 'Ada Admin',
          role: 'ADMIN',
          emailVerifiedAt: new Date(),
          token: 'raw-invitation-token',
          tokenHash: 'a'.repeat(64),
        },
      }
    },
    ...acceptanceServiceOverrides,
  }
  const authMiddleware = createAuthMiddleware({
    sessionService: {
      async getSession(token) {
        if (token !== 'valid-session') return null
        return {
          id: 'session-1',
          userId: '77',
          role,
          status,
          twoFactorAt,
        }
      },
      async validateCsrfToken(token, csrfToken) {
        return token === 'valid-session' && csrfToken === 'valid-csrf'
      },
    },
  })
  const app = createApp({
    pool: { async query() { throw new Error('route must not query the database') } },
    adminInvitationService,
    adminInvitationAcceptanceService,
    authMiddleware,
  })
  return { app, calls }
}

function requestOptions({ method, body, authenticated = true } = {}) {
  return {
    method,
    headers: {
      ...(body === undefined ? {} : { 'content-type': 'application/json' }),
      ...(authenticated ? {
        cookie: 'carepoint_session=valid-session',
        'x-csrf-token': 'valid-csrf',
      } : {}),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
  }
}

test('Super Admin creates an invitation with a safe response and no caller-selected role', async () => {
  const { app, calls } = createRouteHarness()
  await withApp(app, async baseUrl => {
    const response = await fetch(`${baseUrl}/api/admin/invitations`, requestOptions({
      method: 'POST',
      body: { fullName: 'Ada Admin', email: 'ada@example.test' },
    }))
    assert.equal(response.status, 201)
    assert.deepEqual(await response.json(), {
      message: 'Admin invitation email sent.',
      invitation: {
        id: '42',
        expiresAt: '2032-05-13T07:08:09.000Z',
      },
    })
  })
  assert.deepEqual(calls, [[
    'createInvitation',
    {
      fullName: 'Ada Admin',
      email: 'ada@example.test',
      actorUserId: '77',
      ip: '127.0.0.1',
    },
  ]])
})

test('Super Admin revokes an invitation and receives a safe confirmation', async () => {
  const { app, calls } = createRouteHarness()
  await withApp(app, async baseUrl => {
    const response = await fetch(`${baseUrl}/api/admin/invitations/42`, requestOptions({
      method: 'DELETE',
    }))
    assert.equal(response.status, 200)
    assert.deepEqual(await response.json(), { message: 'Admin invitation revoked.' })
  })
  assert.deepEqual(calls, [[
    'revokeInvitation',
    { invitationId: '42', actorUserId: '77', ip: '127.0.0.1' },
  ]])
})

test('unauthenticated requests are rejected before reaching the service', async () => {
  const { app, calls } = createRouteHarness()
  await withApp(app, async baseUrl => {
    const response = await fetch(`${baseUrl}/api/admin/invitations`, requestOptions({
      method: 'POST',
      body: { fullName: 'Ada Admin', email: 'ada@example.test' },
      authenticated: false,
    }))
    assert.equal(response.status, 401)
    assert.deepEqual(await response.json(), { error: 'Authentication required.' })
  })
  assert.deepEqual(calls, [])
})

test('ordinary Admin accounts are forbidden by backend role authorization', async () => {
  const { app, calls } = createRouteHarness({ role: 'admin' })
  await withApp(app, async baseUrl => {
    const response = await fetch(`${baseUrl}/api/admin/invitations`, requestOptions({
      method: 'POST',
      body: { fullName: 'Ada Admin', email: 'ada@example.test' },
    }))
    assert.equal(response.status, 403)
    assert.deepEqual(await response.json(), { error: 'Access denied.' })
  })
  assert.deepEqual(calls, [])
})

test('invalid request bodies and caller-supplied roles are rejected', async () => {
  const { app, calls } = createRouteHarness()
  await withApp(app, async baseUrl => {
    for (const body of [
      {},
      { fullName: 'Ada Admin', email: 'bad email' },
      { fullName: 'Ada', email: 'ada@example.test' },
      { fullName: 'Ada Admin', email: 'ada@example.test', role: 'super_admin' },
    ]) {
      const response = await fetch(`${baseUrl}/api/admin/invitations`, requestOptions({
        method: 'POST',
        body,
      }))
      assert.equal(response.status, 400)
      assert.deepEqual(await response.json(), { error: 'Provide a valid full name and email address.' })
    }
  })
  assert.deepEqual(calls, [])
})

test('missing or malformed invitation identifiers are rejected', async () => {
  const { app, calls } = createRouteHarness()
  await withApp(app, async baseUrl => {
    const missing = await fetch(`${baseUrl}/api/admin/invitations`, requestOptions({ method: 'DELETE' }))
    assert.equal(missing.status, 400)
    const malformed = await fetch(`${baseUrl}/api/admin/invitations/0`, requestOptions({ method: 'DELETE' }))
    assert.equal(malformed.status, 400)
    const outOfRange = await fetch(`${baseUrl}/api/admin/invitations/9223372036854775808`, requestOptions({ method: 'DELETE' }))
    assert.equal(outOfRange.status, 400)
  })
  assert.deepEqual(calls, [])
})

test('missing or no-longer-revocable invitations return a generic not-found response', async () => {
  const { app, calls } = createRouteHarness({
    serviceOverrides: {
      async revokeInvitation(input) {
        calls.push(['revokeInvitation', input])
        return { status: 'not_revocable' }
      },
    },
  })
  await withApp(app, async baseUrl => {
    const response = await fetch(`${baseUrl}/api/admin/invitations/42`, requestOptions({
      method: 'DELETE',
    }))
    assert.equal(response.status, 404)
    assert.deepEqual(await response.json(), {
      error: 'Invitation was not found or is no longer revocable.',
    })
  })
})

test('known service errors map to safe client responses', async () => {
  const scenarios = [
    { error: new AdminInvitationInputError('Enter a valid email address.'), status: 400 },
    { error: new AdminInvitationConflictError(), status: 409 },
    { error: new AdminInvitationDeliveryError(), status: 503 },
  ]
  for (const scenario of scenarios) {
    const { app } = createRouteHarness({
      serviceOverrides: {
        async createInvitation() { throw scenario.error },
      },
    })
    await withApp(app, async baseUrl => {
      const response = await fetch(`${baseUrl}/api/admin/invitations`, requestOptions({
        method: 'POST',
        body: { fullName: 'Ada Admin', email: 'ada@example.test' },
      }))
      assert.equal(response.status, scenario.status)
      assert.doesNotMatch(JSON.stringify(await response.json()), /tokenHash|raw-invitation-token|smtp/i)
    })
  }
})

test('unexpected service errors return a generic response without leaking details', async () => {
  const { app } = createRouteHarness({
    serviceOverrides: {
      async createInvitation() {
        throw new Error('private SMTP password and raw token')
      },
    },
  })
  const originalError = console.error
  console.error = () => {}
  try {
    await withApp(app, async baseUrl => {
      const response = await fetch(`${baseUrl}/api/admin/invitations`, requestOptions({
        method: 'POST',
        body: { fullName: 'Ada Admin', email: 'ada@example.test' },
      }))
      assert.equal(response.status, 500)
      assert.deepEqual(await response.json(), {
        error: 'Admin invitation request could not be completed.',
      })
    })
  } finally {
    console.error = originalError
  }
})

test('accepted or already revoked invitations are not described as successfully revoked', async () => {
  const { app } = createRouteHarness({
    serviceOverrides: {
      async revokeInvitation() { return { status: 'not_revocable' } },
    },
  })
  await withApp(app, async baseUrl => {
    const response = await fetch(`${baseUrl}/api/admin/invitations/42`, requestOptions({
      method: 'DELETE',
    }))
    assert.equal(response.status, 404)
    assert.doesNotMatch(JSON.stringify(await response.json()), /accepted|token/i)
  })
})

test('invitation validation endpoint returns only masked invitee information', async () => {
  const { app, calls } = createRouteHarness()
  await withApp(app, async baseUrl => {
    const response = await fetch(`${baseUrl}/api/admin/invitations/validate`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ token: 'secure-invitation-token-value' }),
    })
    assert.equal(response.status, 200)
    assert.deepEqual(await response.json(), {
      valid: true,
      invitee: {
        firstName: 'Ada',
        lastName: 'Admin',
        email: 'a***@example.test',
      },
      expiresAt: '2032-05-13T07:08:09.000Z',
    })
  })
  assert.deepEqual(calls, [[
    'validateInvitation',
    { token: 'secure-invitation-token-value' },
  ]])
})

test('invitation acceptance creates only an Admin account and returns no token or session', async () => {
  const { app, calls } = createRouteHarness()
  await withApp(app, async baseUrl => {
    const response = await fetch(`${baseUrl}/api/admin/invitations/accept`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        token: 'secure-invitation-token-value',
        password: 'StrongPass9!',
      }),
    })
    assert.equal(response.status, 201)
    assert.equal(response.headers.get('set-cookie'), null)
    assert.deepEqual(await response.json(), {
      message: 'Admin account created. Sign in with your password and complete email OTP verification.',
      user: {
        id: '88',
        email: 'ada@example.test',
        name: 'Ada Admin',
        role: 'ADMIN',
      },
    })
  })
  assert.deepEqual(calls, [[
    'acceptInvitation',
    { token: 'secure-invitation-token-value', password: 'StrongPass9!' },
  ]])
})

test('invitation acceptance rejects caller-supplied email or role and invalid bodies', async () => {
  const { app, calls } = createRouteHarness()
  await withApp(app, async baseUrl => {
    for (const body of [
      {},
      { token: 'secure-invitation-token-value' },
      { token: 'secure-invitation-token-value', password: 'StrongPass9!', email: 'other@example.test' },
      { token: 'secure-invitation-token-value', password: 'StrongPass9!', role: 'super_admin' },
    ]) {
      const response = await fetch(`${baseUrl}/api/admin/invitations/accept`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(body),
      })
      assert.equal(response.status, 400)
      assert.doesNotMatch(JSON.stringify(await response.json()), /tokenHash|super_admin|other@example/)
    }
  })
  assert.deepEqual(calls, [])
})

test('invitation endpoints reject invalid tokens without leaking token details', async () => {
  const { app } = createRouteHarness({
    acceptanceServiceOverrides: {
      async validateInvitation() { return { status: 'invalid' } },
      async acceptInvitation() { return { status: 'expired' } },
    },
  })
  await withApp(app, async baseUrl => {
    const validate = await fetch(`${baseUrl}/api/admin/invitations/validate`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ token: 'secure-invitation-token-value' }),
    })
    assert.deepEqual(await validate.json(), { valid: false, status: 'invalid' })
    const accept = await fetch(`${baseUrl}/api/admin/invitations/accept`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ token: 'secure-invitation-token-value', password: 'StrongPass9!' }),
    })
    assert.equal(accept.status, 400)
    assert.deepEqual(await accept.json(), {
      code: 'admin_invitation_invalid',
      error: 'This invitation is invalid, expired, or no longer usable.',
    })
  })
})

test('password policy errors and account conflicts are handled without exposing internals', async () => {
  const policyError = new PasswordPolicyError(['Use at least 8 characters.'])
  const harness = createRouteHarness({
    acceptanceServiceOverrides: {
      async acceptInvitation() { throw policyError },
    },
  })
  await withApp(harness.app, async baseUrl => {
    const response = await fetch(`${baseUrl}/api/admin/invitations/accept`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ token: 'secure-invitation-token-value', password: 'weak' }),
    })
    assert.equal(response.status, 400)
    assert.deepEqual(await response.json(), {
      error: 'Password does not meet the required policy.',
      validationErrors: ['Use at least 8 characters.'],
    })
  })

  const conflictHarness = createRouteHarness({
    acceptanceServiceOverrides: {
      async acceptInvitation() { return { status: 'account_exists' } },
    },
  })
  await withApp(conflictHarness.app, async baseUrl => {
    const response = await fetch(`${baseUrl}/api/admin/invitations/accept`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ token: 'secure-invitation-token-value', password: 'StrongPass9!' }),
    })
    assert.equal(response.status, 409)
    assert.doesNotMatch(JSON.stringify(await response.json()), /token|hash|password/i)
  })
})
