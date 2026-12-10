// Unit tests for frontend/src/api/doctorOffers.js
// Tests cover client-side validation, HTTP method/URL/CSRF conventions,
// response shape validation, and ApiRequestError propagation.
// Runs under Node.js built-in test runner (node --test).

import { describe, it, before, beforeEach } from 'node:test'
import assert from 'node:assert/strict'

// ── Minimal fetch mock infrastructure ───────────────────────────────────────

class MockResponse {
  constructor(body, { status = 200, headers = {} } = {}) {
    this._body = body
    this.status = status
    this.ok = status >= 200 && status < 300
    this._headers = new Map(Object.entries(headers))
  }
  async json() { return this._body }
  headers = { get: () => null }
}

let capturedRequests = []
let mockResponses = []

function pushMockResponse(body, options = {}) {
  mockResponses.push(new MockResponse(body, options))
}

function lastRequest() { return capturedRequests[capturedRequests.length - 1] }

function installFetchMock() {
  globalThis.fetch = async (url, options) => {
    capturedRequests.push({ url, options })
    const response = mockResponses.shift()
    if (!response) throw new Error(`No mock response queued for ${url}`)
    return response
  }
}

function installCsrfCookie(token = 'test-csrf-token') {
  Object.defineProperty(globalThis, 'document', {
    value: { cookie: `carepoint_session_csrf=${token}` },
    writable: true,
    configurable: true,
  })
}

before(() => {
  installFetchMock()
  installCsrfCookie()
})

beforeEach(() => {
  capturedRequests = []
  mockResponses = []
})

// ── Import the module under test ─────────────────────────────────────────────

const {
  searchActivePatients,
  fetchDoctorOffers,
  fetchDoctorOffer,
  createDoctorOffer,
  addDoctorOfferSlots,
  publishDoctorOffer,
  withdrawDoctorOffer,
  fetchOfferMessages,
  sendOfferMessage,
  validateOfferSlots,
  validateOfferExpiresAt,
  validateOfferMessageBody,
  isOfferExpired,
  OFFER_STATUSES,
  MAX_SLOTS_PER_REQUEST,
  MAX_MESSAGE_BODY_LENGTH,
} = await import('../src/api/doctorOffers.js')

// ── Helper to capture rejection ───────────────────────────────────────────────

async function rejectsWithError(fn) {
  try {
    await fn()
    throw new Error('Expected rejection but resolved.')
  } catch (err) {
    return err
  }
}

// ── Helper offer fixture ──────────────────────────────────────────────────────

function makeOffer(overrides = {}) {
  return {
    id: '42',
    doctorId: '1',
    patientId: '7',
    patientFirstName: 'Jane',
    patientLastName: 'Doe',
    status: 'draft',
    expiresAt: null,
    publishedAt: null,
    withdrawnAt: null,
    expiredAt: null,
    createdAt: new Date().toISOString(),
    updatedAt: new Date().toISOString(),
    slots: [],
    ...overrides,
  }
}

// ── Constants ────────────────────────────────────────────────────────────────

describe('OFFER_STATUSES and constants', () => {
  it('exports the four allowed statuses', () => {
    assert.deepEqual([...OFFER_STATUSES], ['draft', 'published', 'withdrawn', 'expired'])
  })

  it('MAX_SLOTS_PER_REQUEST is 50', () => {
    assert.equal(MAX_SLOTS_PER_REQUEST, 50)
  })

  it('MAX_MESSAGE_BODY_LENGTH is 2000', () => {
    assert.equal(MAX_MESSAGE_BODY_LENGTH, 2000)
  })
})

// ── validateOfferExpiresAt ───────────────────────────────────────────────────

describe('validateOfferExpiresAt', () => {
  it('returns null for null, undefined, or empty string', () => {
    assert.equal(validateOfferExpiresAt(null), null)
    assert.equal(validateOfferExpiresAt(undefined), null)
    assert.equal(validateOfferExpiresAt(''), null)
  })

  it('returns an ISO string for a future timestamp', () => {
    const future = new Date(Date.now() + 86400_000).toISOString()
    const result = validateOfferExpiresAt(future)
    assert.match(result, /^\d{4}-\d{2}-\d{2}T/)
  })

  it('throws for a past timestamp', () => {
    const past = new Date(Date.now() - 1000).toISOString()
    assert.throws(() => validateOfferExpiresAt(past), /must be in the future/)
  })

  it('throws for a non-string value', () => {
    assert.throws(() => validateOfferExpiresAt(12345), /must be a valid/)
  })

  it('throws for an invalid date string', () => {
    assert.throws(() => validateOfferExpiresAt('not-a-date'), /invalid/)
  })
})

// ── validateOfferSlots ───────────────────────────────────────────────────────

describe('validateOfferSlots', () => {
  it('returns empty array for null/undefined when not required', () => {
    assert.deepEqual(validateOfferSlots(null), [])
    assert.deepEqual(validateOfferSlots(undefined), [])
  })

  it('throws when required and no slots provided', () => {
    assert.throws(() => validateOfferSlots([], { required: true }), /at least one/)
    assert.throws(() => validateOfferSlots(null, { required: true }), /at least one/)
  })

  it('normalizes valid slots', () => {
    const result = validateOfferSlots([{ scheduledDate: '2027-03-15', scheduledTime: '09:30' }])
    assert.deepEqual(result, [{ scheduledDate: '2027-03-15', scheduledTime: '09:30' }])
  })

  it('rejects invalid date format', () => {
    assert.throws(() => validateOfferSlots([{ scheduledDate: '15-03-2027', scheduledTime: '09:30' }]), /date/)
  })

  it('rejects invalid time format', () => {
    assert.throws(() => validateOfferSlots([{ scheduledDate: '2027-03-15', scheduledTime: '9:30' }]), /time/)
  })

  it('rejects duplicate slots', () => {
    assert.throws(
      () => validateOfferSlots([
        { scheduledDate: '2027-03-15', scheduledTime: '09:30' },
        { scheduledDate: '2027-03-15', scheduledTime: '09:30' },
      ]),
      /uplicate/,
    )
  })

  it('rejects more than MAX_SLOTS_PER_REQUEST slots', () => {
    const slots = Array.from({ length: MAX_SLOTS_PER_REQUEST + 1 }, (_, i) => ({
      scheduledDate: '2027-03-15',
      scheduledTime: `${String(Math.floor(i / 2)).padStart(2, '0')}:${i % 2 === 0 ? '00' : '30'}`,
    }))
    assert.throws(() => validateOfferSlots(slots), /most 50/)
  })

  it('accepts up to MAX_SLOTS_PER_REQUEST slots', () => {
    const slots = Array.from({ length: MAX_SLOTS_PER_REQUEST }, (_, i) => ({
      scheduledDate: `2027-${String(Math.floor(i / 20) + 1).padStart(2, '0')}-${String((i % 20) + 1).padStart(2, '0')}`,
      scheduledTime: '09:00',
    }))
    assert.equal(validateOfferSlots(slots).length, MAX_SLOTS_PER_REQUEST)
  })
})

// ── validateOfferMessageBody ─────────────────────────────────────────────────

describe('validateOfferMessageBody', () => {
  it('returns trimmed body for valid input', () => {
    assert.equal(validateOfferMessageBody('  Hello  '), 'Hello')
  })

  it('throws for empty string', () => {
    assert.throws(() => validateOfferMessageBody(''), /not be empty/)
    assert.throws(() => validateOfferMessageBody('   '), /not be empty/)
  })

  it('throws for non-string', () => {
    assert.throws(() => validateOfferMessageBody(42), /must be a string/)
  })

  it('throws for body exceeding 2000 chars', () => {
    assert.throws(() => validateOfferMessageBody('x'.repeat(2001)), /2000/)
  })

  it('accepts body of exactly 2000 chars', () => {
    assert.equal(validateOfferMessageBody('x'.repeat(2000)).length, 2000)
  })
})

// ── isOfferExpired ───────────────────────────────────────────────────────────

describe('isOfferExpired', () => {
  it('returns true when status is expired', () => {
    assert.equal(isOfferExpired(makeOffer({ status: 'expired' })), true)
  })

  it('returns false when status is draft and no expiresAt', () => {
    assert.equal(isOfferExpired(makeOffer({ status: 'draft', expiresAt: null })), false)
  })

  it('returns true when draft offer expiresAt is in the past', () => {
    const past = new Date(Date.now() - 1000).toISOString()
    assert.equal(isOfferExpired(makeOffer({ status: 'draft', expiresAt: past })), true)
  })

  it('returns false when draft offer expiresAt is in the future', () => {
    const future = new Date(Date.now() + 86400_000).toISOString()
    assert.equal(isOfferExpired(makeOffer({ status: 'draft', expiresAt: future })), false)
  })

  it('returns false for null input', () => {
    assert.equal(isOfferExpired(null), false)
  })
})

// ── searchActivePatients ─────────────────────────────────────────────────────

describe('searchActivePatients', () => {
  it('uses GET to /api/doctor/patients with encoded search and limit', async () => {
    pushMockResponse({ patients: [{ id: '7', firstName: 'Jane', lastName: 'Doe' }] })
    const result = await searchActivePatients({ search: 'Jane', limit: 10 })
    const req = lastRequest()
    assert.match(req.url, /\/api\/doctor\/patients/)
    assert.match(req.url, /search=Jane/)
    assert.match(req.url, /limit=10/)
    assert.equal(req.options.method, 'GET')
    assert.deepEqual(result, [{ id: '7', firstName: 'Jane', lastName: 'Doe' }])
  })

  it('rejects before fetching when search is too short', async () => {
    await assert.rejects(
      () => searchActivePatients({ search: 'a' }),
      /at least 2/,
    )
    assert.equal(capturedRequests.length, 0)
  })

  it('rejects before fetching when search exceeds 100 chars', async () => {
    await assert.rejects(
      () => searchActivePatients({ search: 'a'.repeat(101) }),
      /100/,
    )
    assert.equal(capturedRequests.length, 0)
  })

  it('rejects before fetching when search is not a string', async () => {
    await assert.rejects(() => searchActivePatients({ search: 42 }), /must be a string/)
    assert.equal(capturedRequests.length, 0)
  })

  it('rejects invalid limit values', async () => {
    await assert.rejects(() => searchActivePatients({ search: 'Jane', limit: 51 }), /between 1 and 50/)
    await assert.rejects(() => searchActivePatients({ search: 'Jane', limit: 0 }), /between 1 and 50/)
  })

  it('rejects malformed response (missing patients array)', async () => {
    pushMockResponse({ data: [] })
    await assert.rejects(() => searchActivePatients({ search: 'Jane' }), /did not return a list/)
  })

  it('rejects response with invalid patient entries', async () => {
    pushMockResponse({ patients: [{ id: '1' }] })
    await assert.rejects(() => searchActivePatients({ search: 'Jane' }), /invalid patient entry/)
  })

  it('propagates ApiRequestError for 403', async () => {
    pushMockResponse({ error: 'Only active, approved doctors can search patients.', code: 'doctor_ineligible' }, { status: 403 })
    const err = await rejectsWithError(() => searchActivePatients({ search: 'Jane' }))
    assert.equal(err.status, 403)
  })
})

// ── fetchDoctorOffers ────────────────────────────────────────────────────────

describe('fetchDoctorOffers', () => {
  it('fetches all offers without status filter', async () => {
    pushMockResponse({ offers: [makeOffer()] })
    await fetchDoctorOffers()
    const req = lastRequest()
    assert.match(req.url, /\/api\/doctor\/offers$/)
    assert.equal(req.options.method, 'GET')
  })

  it('appends status query parameter when provided', async () => {
    pushMockResponse({ offers: [makeOffer({ status: 'published' })] })
    await fetchDoctorOffers({ status: 'published' })
    assert.match(lastRequest().url, /status=published/)
  })

  it('rejects invalid status filter before fetching', async () => {
    await assert.rejects(() => fetchDoctorOffers({ status: 'unknown' }), /Invalid offer status/)
    assert.equal(capturedRequests.length, 0)
  })

  it('rejects malformed response (missing offers array)', async () => {
    pushMockResponse({ data: [] })
    await assert.rejects(() => fetchDoctorOffers(), /did not return a list/)
  })

  it('rejects offers that lack an id or slots', async () => {
    pushMockResponse({ offers: [{ id: '1' }] })
    await assert.rejects(() => fetchDoctorOffers(), /without slots/)
  })

  it('propagates ApiRequestError for 400', async () => {
    pushMockResponse({ error: 'Invalid offer status filter.', code: 'invalid_status' }, { status: 400 })
    const err = await rejectsWithError(() => fetchDoctorOffers({ status: null }))
    assert.equal(err.status, 400)
  })
})

// ── fetchDoctorOffer ─────────────────────────────────────────────────────────

describe('fetchDoctorOffer', () => {
  it('fetches a single offer by id', async () => {
    pushMockResponse({ offer: makeOffer({ id: '42' }) })
    const offer = await fetchDoctorOffer('42')
    assert.equal(offer.id, '42')
    assert.match(lastRequest().url, /\/api\/doctor\/offers\/42$/)
  })

  it('rejects invalid offerId before fetching', async () => {
    await assert.rejects(() => fetchDoctorOffer(''), /Offer ID is invalid/)
    await assert.rejects(() => fetchDoctorOffer(0), /Offer ID is invalid/)
    assert.equal(capturedRequests.length, 0)
  })

  it('rejects malformed response', async () => {
    pushMockResponse({ offer: { status: 'draft' } })
    await assert.rejects(() => fetchDoctorOffer('1'), /valid offer/)
  })

  it('propagates ApiRequestError for 404', async () => {
    pushMockResponse({ error: 'Offer not found.', code: 'offer_not_found' }, { status: 404 })
    const err = await rejectsWithError(() => fetchDoctorOffer('999'))
    assert.equal(err.status, 404)
  })
})

// ── createDoctorOffer ────────────────────────────────────────────────────────

describe('createDoctorOffer', () => {
  it('POSTs to /api/doctor/offers with patientId, expiresAt, and slots', async () => {
    pushMockResponse({ offer: makeOffer({ id: '10', patientId: '7' }) }, { status: 201 })
    await createDoctorOffer({ patientId: '7', expiresAt: null, slots: [] })
    const req = lastRequest()
    assert.equal(req.options.method, 'POST')
    assert.match(req.url, /\/api\/doctor\/offers$/)
    const body = JSON.parse(req.options.body)
    assert.equal(body.patientId, '7')
    assert.equal(body.expiresAt, null)
    assert.deepEqual(body.slots, [])
  })

  it('includes CSRF token in POST header', async () => {
    pushMockResponse({ offer: makeOffer() }, { status: 201 })
    await createDoctorOffer({ patientId: '7' })
    assert.equal(lastRequest().options.headers['X-CSRF-Token'], 'test-csrf-token')
  })

  it('rejects invalid patientId before fetching', async () => {
    await assert.rejects(() => createDoctorOffer({ patientId: 'abc' }), /Patient ID is invalid/)
    assert.equal(capturedRequests.length, 0)
  })

  it('rejects past expiresAt before fetching', async () => {
    const past = new Date(Date.now() - 1000).toISOString()
    await assert.rejects(() => createDoctorOffer({ patientId: '7', expiresAt: past }), /must be in the future/)
    assert.equal(capturedRequests.length, 0)
  })

  it('rejects duplicate slots before fetching', async () => {
    const slot = { scheduledDate: '2027-05-01', scheduledTime: '10:00' }
    await assert.rejects(
      () => createDoctorOffer({ patientId: '7', slots: [slot, slot] }),
      /uplicate/,
    )
    assert.equal(capturedRequests.length, 0)
  })

  it('propagates ApiRequestError for 409 active_offer_exists', async () => {
    pushMockResponse(
      { error: 'An active offer already exists for this doctor and patient.', code: 'active_offer_exists' },
      { status: 409 },
    )
    const err = await rejectsWithError(() => createDoctorOffer({ patientId: '7' }))
    assert.equal(err.status, 409)
  })

  it('propagates ApiRequestError for 404 patient_not_found', async () => {
    pushMockResponse({ error: 'Selected patient is not an active registered patient.', code: 'patient_not_found' }, { status: 404 })
    const err = await rejectsWithError(() => createDoctorOffer({ patientId: '7' }))
    assert.equal(err.status, 404)
  })

  it('propagates ApiRequestError for 403 doctor_ineligible', async () => {
    pushMockResponse({ error: 'Only active, approved doctors can create offers.', code: 'doctor_ineligible' }, { status: 403 })
    const err = await rejectsWithError(() => createDoctorOffer({ patientId: '7' }))
    assert.equal(err.status, 403)
  })

  it('rejects malformed response', async () => {
    pushMockResponse({ offer: null }, { status: 201 })
    await assert.rejects(() => createDoctorOffer({ patientId: '7' }), /valid offer/)
  })
})

// ── addDoctorOfferSlots ──────────────────────────────────────────────────────

describe('addDoctorOfferSlots', () => {
  it('POSTs slots to /api/doctor/offers/:offerId/slots', async () => {
    pushMockResponse({ offer: makeOffer({ id: '42', slots: [{ id: '1', scheduledDate: '2027-05-01', scheduledTime: '09:00', status: 'available', durationMinutes: 30 }] }) })
    await addDoctorOfferSlots('42', { slots: [{ scheduledDate: '2027-05-01', scheduledTime: '09:00' }] })
    const req = lastRequest()
    assert.equal(req.options.method, 'POST')
    assert.match(req.url, /\/api\/doctor\/offers\/42\/slots$/)
    assert.equal(req.options.headers['X-CSRF-Token'], 'test-csrf-token')
    const body = JSON.parse(req.options.body)
    assert.deepEqual(body.slots, [{ scheduledDate: '2027-05-01', scheduledTime: '09:00' }])
  })

  it('rejects invalid offerId before fetching', async () => {
    await assert.rejects(
      () => addDoctorOfferSlots('', { slots: [{ scheduledDate: '2027-05-01', scheduledTime: '09:00' }] }),
      /Offer ID is invalid/,
    )
    assert.equal(capturedRequests.length, 0)
  })

  it('rejects empty slots array (required=true)', async () => {
    await assert.rejects(
      () => addDoctorOfferSlots('42', { slots: [] }),
      /at least one/,
    )
    assert.equal(capturedRequests.length, 0)
  })

  it('propagates ApiRequestError for 409 offer_not_draft', async () => {
    pushMockResponse({ error: 'Slots can only be added to a draft offer.', code: 'offer_not_draft' }, { status: 409 })
    const err = await rejectsWithError(
      () => addDoctorOfferSlots('42', { slots: [{ scheduledDate: '2027-05-01', scheduledTime: '09:00' }] }),
    )
    assert.equal(err.status, 409)
  })
})

// ── publishDoctorOffer ───────────────────────────────────────────────────────

describe('publishDoctorOffer', () => {
  it('POSTs to /api/doctor/offers/:offerId/publish', async () => {
    pushMockResponse({ offer: makeOffer({ id: '42', status: 'published' }) })
    const offer = await publishDoctorOffer('42')
    const req = lastRequest()
    assert.equal(req.options.method, 'POST')
    assert.match(req.url, /\/api\/doctor\/offers\/42\/publish$/)
    assert.equal(req.options.headers['X-CSRF-Token'], 'test-csrf-token')
    assert.equal(offer.status, 'published')
  })

  it('rejects invalid offerId before fetching', async () => {
    await assert.rejects(() => publishDoctorOffer(''), /Offer ID is invalid/)
    assert.equal(capturedRequests.length, 0)
  })

  it('propagates ApiRequestError for 422 no_available_slots', async () => {
    pushMockResponse({ error: 'An offer must have at least one available slot before publishing.', code: 'no_available_slots' }, { status: 422 })
    const err = await rejectsWithError(() => publishDoctorOffer('42'))
    assert.equal(err.status, 422)
  })

  it('propagates ApiRequestError for 409 offer_expired', async () => {
    pushMockResponse({ error: 'Cannot publish an offer whose expiration time has passed.', code: 'offer_expired' }, { status: 409 })
    const err = await rejectsWithError(() => publishDoctorOffer('42'))
    assert.equal(err.status, 409)
  })

  it('propagates ApiRequestError for 409 invalid_offer_status', async () => {
    pushMockResponse({ error: 'Only draft offers can be published.', code: 'invalid_offer_status' }, { status: 409 })
    const err = await rejectsWithError(() => publishDoctorOffer('42'))
    assert.equal(err.status, 409)
  })
})

// ── withdrawDoctorOffer ──────────────────────────────────────────────────────

describe('withdrawDoctorOffer', () => {
  it('POSTs to /api/doctor/offers/:offerId/withdraw', async () => {
    pushMockResponse({ offer: makeOffer({ id: '42', status: 'withdrawn' }) })
    const offer = await withdrawDoctorOffer('42')
    const req = lastRequest()
    assert.equal(req.options.method, 'POST')
    assert.match(req.url, /\/api\/doctor\/offers\/42\/withdraw$/)
    assert.equal(req.options.headers['X-CSRF-Token'], 'test-csrf-token')
    assert.equal(offer.status, 'withdrawn')
  })

  it('rejects invalid offerId before fetching', async () => {
    await assert.rejects(() => withdrawDoctorOffer(0), /Offer ID is invalid/)
    assert.equal(capturedRequests.length, 0)
  })

  it('propagates ApiRequestError for 409 invalid_offer_status', async () => {
    pushMockResponse({ error: 'Only draft or published offers can be withdrawn.', code: 'invalid_offer_status' }, { status: 409 })
    const err = await rejectsWithError(() => withdrawDoctorOffer('42'))
    assert.equal(err.status, 409)
  })

  it('propagates ApiRequestError for 404 offer_not_found', async () => {
    pushMockResponse({ error: 'Offer not found.', code: 'offer_not_found' }, { status: 404 })
    const err = await rejectsWithError(() => withdrawDoctorOffer('42'))
    assert.equal(err.status, 404)
  })
})

// ── fetchOfferMessages ───────────────────────────────────────────────────────

describe('fetchOfferMessages', () => {
  it('fetches messages from /api/offers/:offerId/messages', async () => {
    pushMockResponse({
      offerId: '42',
      conversationId: '5',
      messages: [],
      nextCursor: null,
      hasMore: false,
    })
    const page = await fetchOfferMessages('42', { limit: 50 })
    const req = lastRequest()
    assert.equal(req.options.method, 'GET')
    assert.match(req.url, /\/api\/offers\/42\/messages/)
    assert.match(req.url, /limit=50/)
    assert.equal(page.hasMore, false)
    assert.deepEqual(page.messages, [])
  })

  it('appends cursor parameter when provided', async () => {
    pushMockResponse({ offerId: '42', conversationId: '5', messages: [], nextCursor: null, hasMore: false })
    await fetchOfferMessages('42', { limit: 20, cursor: 'abc123' })
    assert.match(lastRequest().url, /cursor=abc123/)
  })

  it('rejects invalid offerId before fetching', async () => {
    await assert.rejects(() => fetchOfferMessages(''), /Offer ID is invalid/)
    assert.equal(capturedRequests.length, 0)
  })

  it('rejects limit outside 1–100 before fetching', async () => {
    await assert.rejects(() => fetchOfferMessages('42', { limit: 0 }), /between 1 and 100/)
    await assert.rejects(() => fetchOfferMessages('42', { limit: 101 }), /between 1 and 100/)
    assert.equal(capturedRequests.length, 0)
  })

  it('rejects malformed response', async () => {
    pushMockResponse({ messages: [] })
    await assert.rejects(() => fetchOfferMessages('42'), /did not return a valid message page/)
  })

  it('propagates ApiRequestError for 409 offer_draft', async () => {
    pushMockResponse({ error: 'Messaging is not available for draft offers.', code: 'offer_draft' }, { status: 409 })
    const err = await rejectsWithError(() => fetchOfferMessages('42'))
    assert.equal(err.status, 409)
  })

  it('propagates ApiRequestError for 404 offer_not_found', async () => {
    pushMockResponse({ error: 'Offer not found.', code: 'offer_not_found' }, { status: 404 })
    const err = await rejectsWithError(() => fetchOfferMessages('42'))
    assert.equal(err.status, 404)
  })
})

// ── sendOfferMessage ─────────────────────────────────────────────────────────

describe('sendOfferMessage', () => {
  it('POSTs body to /api/offers/:offerId/messages', async () => {
    pushMockResponse({ message: { id: '99', senderUserId: '1', senderRole: 'doctor', body: 'Hello', createdAt: new Date().toISOString(), conversationId: '5' } }, { status: 201 })
    const msg = await sendOfferMessage('42', { body: '  Hello  ' })
    const req = lastRequest()
    assert.equal(req.options.method, 'POST')
    assert.match(req.url, /\/api\/offers\/42\/messages$/)
    assert.equal(req.options.headers['X-CSRF-Token'], 'test-csrf-token')
    const body = JSON.parse(req.options.body)
    assert.equal(body.body, 'Hello')
    assert.equal(msg.id, '99')
  })

  it('rejects empty body before fetching', async () => {
    await assert.rejects(() => sendOfferMessage('42', { body: '   ' }), /not be empty/)
    assert.equal(capturedRequests.length, 0)
  })

  it('rejects body exceeding 2000 chars before fetching', async () => {
    await assert.rejects(() => sendOfferMessage('42', { body: 'x'.repeat(2001) }), /2000/)
    assert.equal(capturedRequests.length, 0)
  })

  it('rejects invalid offerId before fetching', async () => {
    await assert.rejects(() => sendOfferMessage(0, { body: 'Hello' }), /Offer ID is invalid/)
    assert.equal(capturedRequests.length, 0)
  })

  it('rejects malformed response', async () => {
    pushMockResponse({ message: null }, { status: 201 })
    await assert.rejects(() => sendOfferMessage('42', { body: 'Hello' }), /valid message/)
  })

  it('propagates ApiRequestError for 409 offer_draft', async () => {
    pushMockResponse({ error: 'Messaging is not available for draft offers.', code: 'offer_draft' }, { status: 409 })
    const err = await rejectsWithError(() => sendOfferMessage('42', { body: 'Hello' }))
    assert.equal(err.status, 409)
  })

  it('propagates ApiRequestError for 400 body_too_long', async () => {
    pushMockResponse({ error: 'Message body must not exceed 2000 characters.', code: 'body_too_long' }, { status: 400 })
    const err = await rejectsWithError(() => sendOfferMessage('42', { body: 'Hello' }))
    assert.equal(err.status, 400)
  })
})
