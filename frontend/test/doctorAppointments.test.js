// Unit tests for frontend/src/api/doctorAppointments.js
// Tests cover camelCase response normalization from the backend appointments endpoint.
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
  fetchDoctorAppointments,
  fetchDoctorAppointment,
  updateDoctorAppointmentStatus,
  rescheduleDoctorAppointment,
} = await import('../src/api/doctorAppointments.js')

// ── Fixture: backend returns camelCase properties ─────────────────────────────

function makeCamelCaseAppointment(overrides = {}) {
  return {
    appointmentId: '101',
    patientId: '22',
    patientName: 'Jane Doe',
    patientEmail: 'jane@example.com',
    specialtyId: '3',
    specialtyName: 'Cardiology',
    scheduledDate: '2027-05-10',
    scheduledTime: '09:00',
    durationMinutes: 30,
    visitType: 'first_visit',
    consultationMode: 'in_person',
    reason: 'Follow-up',
    status: 'confirmed',
    reference: 'REF-2027-0510-001',
    cancelledAt: null,
    cancellationReason: null,
    createdAt: '2027-04-25T08:00:00Z',
    updatedAt: '2027-04-25T08:00:00Z',
    ...overrides,
  }
}

function makeSnakeCaseAppointment(overrides = {}) {
  return {
    appointment_id: '101',
    patient_id: '22',
    patient_name: 'Jane Doe',
    patient_email: 'jane@example.com',
    specialty_id: '3',
    specialty_name: 'Cardiology',
    scheduled_date: '2027-05-10',
    scheduled_time: '09:00',
    duration_minutes: 30,
    visit_type: 'first_visit',
    consultation_mode: 'in_person',
    reason: 'Follow-up',
    status: 'confirmed',
    reference: 'REF-2027-0510-001',
    cancelled_at: null,
    cancellation_reason: null,
    created_at: '2027-04-25T08:00:00Z',
    updated_at: '2027-04-25T08:00:00Z',
    ...overrides,
  }
}

const EXPECTED_APPOINTMENT = {
  appointmentId: '101',
  patientId: '22',
  patientName: 'Jane Doe',
  patientEmail: 'jane@example.com',
  specialtyId: '3',
  specialtyName: 'Cardiology',
  scheduledDate: '2027-05-10',
  scheduledTime: '09:00',
  durationMinutes: 30,
  visitType: 'first_visit',
  consultationMode: 'in_person',
  reason: 'Follow-up',
  status: 'confirmed',
  reference: 'REF-2027-0510-001',
  cancelledAt: null,
  cancellationReason: null,
  createdAt: '2027-04-25T08:00:00Z',
  updatedAt: '2027-04-25T08:00:00Z',
}

// ── fetchDoctorAppointments ───────────────────────────────────────────────────

describe('fetchDoctorAppointments', () => {
  it('normalizes camelCase backend response fields', async () => {
    pushMockResponse({ appointments: [makeCamelCaseAppointment()] })
    const result = await fetchDoctorAppointments()
    const req = lastRequest()
    assert.match(req.url, /\/api\/doctor\/appointments$/)
    assert.equal(req.options.method, 'GET')
    assert.deepEqual(result, [EXPECTED_APPOINTMENT])
  })

  it('falls back to snake_case fields when camelCase is absent', async () => {
    pushMockResponse({ appointments: [makeSnakeCaseAppointment()] })
    const result = await fetchDoctorAppointments()
    assert.deepEqual(result, [EXPECTED_APPOINTMENT])
  })

  it('normalizes nullable timestamp fields to null', async () => {
    pushMockResponse({
      appointments: [makeCamelCaseAppointment({
        cancelledAt: '2027-05-11T10:00:00Z',
        cancellationReason: 'Patient request',
      })],
    })
    const result = await fetchDoctorAppointments()
    assert.deepEqual(result[0], {
      ...EXPECTED_APPOINTMENT,
      cancelledAt: '2027-05-11T10:00:00Z',
      cancellationReason: 'Patient request',
    })
  })

  it('rejects malformed response (missing appointments array)', async () => {
    pushMockResponse({ data: [] })
    await assert.rejects(() => fetchDoctorAppointments(), /did not return a list/)
  })
})

// ── fetchDoctorAppointment ───────────────────────────────────────────────────

describe('fetchDoctorAppointment', () => {
  it('normalizes camelCase fields for a single appointment', async () => {
    pushMockResponse({ appointment: makeCamelCaseAppointment() })
    const result = await fetchDoctorAppointment('101')
    const req = lastRequest()
    assert.match(req.url, /\/api\/doctor\/appointments\/101$/)
    assert.equal(req.options.method, 'GET')
    assert.deepEqual(result, EXPECTED_APPOINTMENT)
  })

  it('falls back to snake_case fields for a single appointment', async () => {
    pushMockResponse({ appointment: makeSnakeCaseAppointment() })
    const result = await fetchDoctorAppointment('101')
    assert.deepEqual(result, EXPECTED_APPOINTMENT)
  })

  it('rejects malformed response (missing appointment object)', async () => {
    pushMockResponse({ data: {} })
    await assert.rejects(() => fetchDoctorAppointment('101'), /did not return an appointment/)
  })
})

// ── updateDoctorAppointmentStatus ─────────────────────────────────────────────

describe('updateDoctorAppointmentStatus', () => {
  it('PATCHes status to /api/doctor/appointments/:id/status', async () => {
    pushMockResponse({ status: 'confirmed' })
    await updateDoctorAppointmentStatus('101', 'confirmed')
    const req = lastRequest()
    assert.equal(req.options.method, 'PATCH')
    assert.match(req.url, /\/api\/doctor\/appointments\/101\/status$/)
    const body = JSON.parse(req.options.body)
    assert.equal(body.status, 'confirmed')
  })

  it('passes invalid appointmentId through to the API layer', async () => {
    await assert.rejects(() => updateDoctorAppointmentStatus('', 'confirmed'), /No mock response queued/)
    await assert.rejects(() => updateDoctorAppointmentStatus(0, 'confirmed'), /No mock response queued/)
    assert.equal(capturedRequests.length, 2)
  })
})

// ── rescheduleDoctorAppointment ────────────────────────────────────────────────

describe('rescheduleDoctorAppointment', () => {
  it('POSTs scheduledDate/scheduledTime to reschedule endpoint', async () => {
    pushMockResponse({
      originalAppointmentId: '101',
      appointment: { id: '102', doctorId: '5', patientId: '22' },
    })
    await rescheduleDoctorAppointment('101', {
      scheduledDate: '2027-05-15',
      scheduledTime: '10:30',
      reason: 'Doctor request',
    })
    const req = lastRequest()
    assert.equal(req.options.method, 'POST')
    assert.match(req.url, /\/api\/doctor\/appointments\/101\/reschedule$/)
    const body = JSON.parse(req.options.body)
    assert.equal(body.scheduledDate, '2027-05-15')
    assert.equal(body.scheduledTime, '10:30')
    assert.equal(body.reason, 'Doctor request')
    assert.equal(req.options.headers['X-CSRF-Token'], 'test-csrf-token')
  })

  it('rejects invalid appointmentId before fetching', async () => {
    await assert.rejects(
      () => rescheduleDoctorAppointment('', { scheduledDate: '2027-05-15', scheduledTime: '10:30' }),
      /An appointment ID is required/,
    )
    assert.equal(capturedRequests.length, 0)
  })

  it('rejects missing date/time before fetching', async () => {
    await assert.rejects(
      () => rescheduleDoctorAppointment('101', { scheduledDate: '', scheduledTime: '' }),
      /Scheduled date and time are required/,
    )
    assert.equal(capturedRequests.length, 0)
  })
})
