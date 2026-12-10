import test from 'node:test'
import assert from 'node:assert/strict'
import { ApiRequestError } from '../src/api/client.js'
import {
  MAX_MESSAGE_BODY_LENGTH,
  assertPositiveId,
  bookPatientOfferSlot,
  fetchOfferMessages,
  fetchPatientOffer,
  fetchPatientOffers,
  isOfferExpired,
  sendOfferMessage,
  validateOfferMessageBody,
} from '../src/api/patientOffers.js'

test('patient offer listing and detail use patient-scoped endpoints', async t => {
  const calls = []
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    calls.push({ url, options })
    return new Response(JSON.stringify(url === '/api/patient/offers'
      ? { offers: [] }
      : { offer: { id: '42', status: 'published', slots: [] } }), { status: 200 })
  })

  assert.deepEqual(await fetchPatientOffers(), [])
  assert.equal((await fetchPatientOffer('42')).id, '42')
  assert.deepEqual(calls.map(call => call.url), ['/api/patient/offers', '/api/patient/offers/42'])
  assert.ok(calls.every(call => call.options.method === 'GET'))
})

test('booking posts only allowed payload fields and returns backend appointment', async t => {
  const originalDocument = globalThis.document
  globalThis.document = { cookie: 'carepoint_session_csrf=csrf-123' }
  t.after(() => { if (originalDocument === undefined) delete globalThis.document; else globalThis.document = originalDocument })
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    assert.equal(url, '/api/patient/offers/42/slots/7/book')
    assert.equal(options.method, 'POST')
    assert.equal(options.headers['X-CSRF-Token'], 'csrf-123')
    assert.deepEqual(JSON.parse(options.body), { visitType: 'follow_up', consultationMode: 'video', reason: 'Check in' })
    return new Response(JSON.stringify({ appointment: { id: '9001', reference: 'APT-9001' } }), { status: 201 })
  })
  assert.deepEqual(await bookPatientOfferSlot('42', '7', { visitType: 'follow_up', consultationMode: 'video', reason: 'Check in' }), { id: '9001', reference: 'APT-9001' })
})

test('booking propagates backend conflicts without claiming success', async t => {
  t.mock.method(globalThis, 'fetch', async () => new Response(JSON.stringify({ error: 'This slot is no longer available.' }), { status: 409 }))
  await assert.rejects(bookPatientOfferSlot('42', '7'), error => error instanceof ApiRequestError && error.status === 409)
})

test('message API supports cursor pagination and sending up to 2,000 characters', async t => {
  const calls = []
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    calls.push({ url, options })
    if (options.method === 'GET') return new Response(JSON.stringify({ offerId: '42', messages: [], hasMore: true, nextCursor: 'next token' }), { status: 200 })
    return new Response(JSON.stringify({ message: { id: '99', body: 'Hello' } }), { status: 201 })
  })
  const page = await fetchOfferMessages('42', { limit: 25, cursor: 'next token' })
  assert.equal(page.nextCursor, 'next token')
  assert.deepEqual(await sendOfferMessage('42', { body: ' Hello ' }), { id: '99', body: 'Hello' })
  assert.equal(calls[0].url, '/api/offers/42/messages?limit=25&cursor=next%20token')
  assert.deepEqual(JSON.parse(calls[1].options.body), { body: 'Hello' })
  assert.equal(validateOfferMessageBody('x'.repeat(MAX_MESSAGE_BODY_LENGTH)).length, MAX_MESSAGE_BODY_LENGTH)
  await assert.rejects(sendOfferMessage('42', { body: 'x'.repeat(MAX_MESSAGE_BODY_LENGTH + 1) }), /must not exceed/)
})

test('patient offer helpers reject invalid input and classify expiry without treating withdrawals as expired', async () => {
  assert.throws(() => assertPositiveId('0', 'Offer ID'), /invalid/)
  assert.throws(() => validateOfferMessageBody('   '), /must not be empty/)
  assert.equal(isOfferExpired({ status: 'withdrawn', expiresAt: '2000-01-01T00:00:00Z' }), false)
  assert.equal(isOfferExpired({ status: 'published', expiresAt: '2000-01-01T00:00:00Z' }), true)
})
