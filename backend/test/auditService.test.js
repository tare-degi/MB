import test from 'node:test'
import assert from 'node:assert/strict'
import { createAuditService } from '../src/auth/auditService.js'

function fakeRepository({ error } = {}) {
  const events = []
  return {
    events,
    repository: {
      async insertAuditEvent(event) {
        events.push(event)
        if (error) throw error
        return { id: '1', ...event }
      },
    },
  }
}

test('records successful and unsuccessful allowlisted security events', async () => {
  const fake = fakeRepository()
  const audit = createAuditService({ repository: fake.repository })
  await audit.record({
    eventType: 'login_succeeded', userId: '12', success: true,
    metadata: { role: 'patient', authMethod: 'password' },
  })
  await audit.record({
    eventType: 'login_failed', userId: null, success: false,
    metadata: { reason: 'invalid_credentials', requestId: 'a0eebc99-9c0b-4ef8-bb6d-6bb9bd380a11' },
  })
  await audit.record({
    eventType: 'email_verification_resent', userId: '12', success: true,
    metadata: { role: 'patient', channel: 'email' },
  })
  await audit.record({
    eventType: 'initial_super_admin_created', userId: '12', success: true,
    metadata: { role: 'super_admin' },
  })
  assert.equal(fake.events.length, 4)
  assert.equal(fake.events[0].success, true)
  assert.equal(fake.events[1].success, false)
  assert.deepEqual(fake.events[0].metadata, { role: 'patient', authMethod: 'password' })
})

test('rejects event types outside the explicit allowlist before repository access', async () => {
  const fake = fakeRepository()
  const audit = createAuditService({ repository: fake.repository })
  await assert.rejects(audit.record({ eventType: 'made_up_event', success: true }), /event type is invalid/)
  assert.equal(fake.events.length, 0)
})

test('rejects unsafe or unapproved metadata keys and values', async () => {
  const fake = fakeRepository()
  const audit = createAuditService({ repository: fake.repository })
  for (const metadata of [
    { password: 'plain-secret' },
    { passwordHash: '$argon2id$secret' },
    { otp: '123456' },
    { otpHmac: 'digest' },
    { token: 'raw-token' },
    { tokenHash: 'digest' },
    { sessionId: '44' },
    { authorization: 'Bearer abc' },
    { role: 'unexpected-sensitive-value' },
  ]) {
    await assert.rejects(audit.record({ eventType: 'login_failed', success: false, metadata }))
  }
  assert.equal(fake.events.length, 0)
})

test('propagates repository failures', async () => {
  const failure = new Error('repository unavailable')
  const fake = fakeRepository({ error: failure })
  const audit = createAuditService({ repository: fake.repository })
  await assert.rejects(audit.record({ eventType: 'logout', success: true }), failure)
})

test('forwards an injected transaction queryable to the repository', async () => {
  let receivedQueryable
  const repository = {
    async insertAuditEvent(_event, { queryable } = {}) {
      receivedQueryable = queryable
      return { id: '2' }
    },
  }
  const transactionClient = { query() {} }
  const audit = createAuditService({ repository })
  await audit.record({ eventType: 'registration_succeeded', success: true }, { queryable: transactionClient })
  assert.equal(receivedQueryable, transactionClient)
})

test('passes only sanitized non-secret metadata to the repository', async () => {
  const fake = fakeRepository()
  const audit = createAuditService({ repository: fake.repository })
  await audit.record({
    eventType: 'account_access_denied', success: false, ip: '192.0.2.5',
    metadata: { accountStatus: 'suspended', reason: 'account_suspended', channel: 'email' },
  })
  assert.deepEqual(fake.events[0].metadata, {
    accountStatus: 'suspended', reason: 'account_suspended', channel: 'email',
  })
  assert.equal(JSON.stringify(fake.events[0]).includes('password'), false)
})

test('records actor and target separately for an approved account status transition', async () => {
  const fake = fakeRepository()
  const audit = createAuditService({ repository: fake.repository })

  await audit.record({
    eventType: 'account_status_changed',
    userId: '77',
    success: true,
    ip: '192.0.2.7',
    metadata: {
      targetUserId: '9223372036854775807',
      action: 'deactivated',
      previousStatus: 'active',
      newStatus: 'inactive',
    },
  })

  assert.equal(fake.events[0].userId, '77')
  assert.deepEqual(fake.events[0].metadata, {
    targetUserId: '9223372036854775807',
    action: 'deactivated',
    previousStatus: 'active',
    newStatus: 'inactive',
  })
})

test('accepts the corresponding activated status transition', async () => {
  const fake = fakeRepository()
  const audit = createAuditService({ repository: fake.repository })
  await audit.record({
    eventType: 'account_status_changed',
    userId: '77',
    success: true,
    metadata: {
      targetUserId: 42,
      action: 'activated',
      previousStatus: 'inactive',
      newStatus: 'active',
    },
  })
  assert.equal(fake.events[0].metadata.targetUserId, '42')
  assert.equal(fake.events[0].metadata.action, 'activated')
})

test('rejects missing or invalid account status transition data before persistence', async () => {
  const fake = fakeRepository()
  const audit = createAuditService({ repository: fake.repository })
  const valid = {
    targetUserId: '42',
    action: 'activated',
    previousStatus: 'inactive',
    newStatus: 'active',
  }
  const invalidCases = [
    { metadata: { ...valid, targetUserId: undefined } },
    { metadata: { action: valid.action, previousStatus: valid.previousStatus, newStatus: valid.newStatus } },
    { metadata: { targetUserId: valid.targetUserId, previousStatus: valid.previousStatus, newStatus: valid.newStatus } },
    { metadata: { ...valid, action: undefined } },
    { metadata: { ...valid, action: 'suspended' } },
    { metadata: { targetUserId: valid.targetUserId, action: valid.action, newStatus: valid.newStatus } },
    { metadata: { ...valid, previousStatus: undefined } },
    { metadata: { ...valid, previousStatus: 'unknown' } },
    { metadata: { targetUserId: valid.targetUserId, action: valid.action, previousStatus: valid.previousStatus } },
    { metadata: { ...valid, newStatus: undefined } },
    { metadata: { ...valid, newStatus: 'deleted' } },
    { metadata: { ...valid, previousStatus: 'active', newStatus: 'inactive' } },
    { metadata: { ...valid, targetUserId: '0' } },
    { metadata: { ...valid, targetUserId: '9223372036854775808' } },
    { userId: null, metadata: valid },
    { userId: '77', metadata: { ...valid, password: 'secret' } },
  ]

  for (const { userId = '77', metadata } of invalidCases) {
    await assert.rejects(audit.record({
      eventType: 'account_status_changed',
      userId,
      success: true,
      metadata,
    }))
  }
  assert.equal(fake.events.length, 0)
})

test('new account-status metadata is not accepted for unrelated audit events', async () => {
  const fake = fakeRepository()
  const audit = createAuditService({ repository: fake.repository })
  await assert.rejects(audit.record({
    eventType: 'login_succeeded',
    userId: '77',
    success: true,
    metadata: {
      targetUserId: '42',
      action: 'activated',
      previousStatus: 'inactive',
      newStatus: 'active',
    },
  }), /metadata key is not allowed/)
  assert.equal(fake.events.length, 0)
})

test('records all five approved appointment offer audit events with safe metadata and transaction client', async () => {
  const receivedQueryables = []
  const events = []
  const repository = {
    async insertAuditEvent(event, { queryable } = {}) {
      events.push(event)
      receivedQueryables.push(queryable)
      return { id: String(events.length), ...event }
    },
  }
  const txClient = { query() {} }
  const audit = createAuditService({ repository })

  await audit.record({
    eventType: 'offer_created',
    userId: '10',
    success: true,
    metadata: { offerId: '101', doctorId: '10', patientId: '20', slotCount: '2', newStatus: 'draft' },
  }, { queryable: txClient })
  await audit.record({
    eventType: 'offer_published',
    userId: '10',
    success: true,
    metadata: { offerId: '101', doctorId: '10', patientId: '20', previousStatus: 'draft', newStatus: 'published' },
  }, { queryable: txClient })
  await audit.record({
    eventType: 'offer_withdrawn',
    userId: '10',
    success: true,
    metadata: { offerId: '101', doctorId: '10', patientId: '20', previousStatus: 'published', newStatus: 'withdrawn' },
  }, { queryable: txClient })
  await audit.record({
    eventType: 'offer_booked',
    userId: '20',
    success: true,
    metadata: { offerId: '101', slotId: '501', appointmentId: '9001', doctorId: '10', patientId: '20' },
  }, { queryable: txClient })
  await audit.record({
    eventType: 'offer_expired',
    userId: null,
    success: true,
    metadata: { offerId: '101', doctorId: '10', patientId: '20', previousStatus: 'published', newStatus: 'expired' },
  }, { queryable: txClient })

  assert.equal(events.length, 5)
  assert.equal(events[4].userId, null)
  assert.ok(receivedQueryables.every(q => q === txClient))
})

test('rejects forbidden or unapproved metadata keys on offer audit events and offer keys on unrelated events', async () => {
  const fake = fakeRepository()
  const audit = createAuditService({ repository: fake.repository })

  for (const metadata of [
    { offerId: '101', password: 'secret' },
    { offerId: '101', token: 'secret' },
    { offerId: '101', message: 'private body' },
    { offerId: '101', ciphertext: 'hex' },
    { offerId: '101', requestId: 'not-a-uuid' },
    { offerId: '' },
    { offerId: 101 },
  ]) {
    await assert.rejects(audit.record({
      eventType: 'offer_created',
      userId: '10',
      success: true,
      metadata,
    }))
  }

  await assert.rejects(audit.record({
    eventType: 'login_succeeded',
    userId: '10',
    success: true,
    metadata: { offerId: '101' },
  }), /metadata key is not allowed/)

  assert.equal(fake.events.length, 0)
})
