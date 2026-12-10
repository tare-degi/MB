import test from 'node:test'
import assert from 'node:assert/strict'
import { getAdminPatients, getPatientProfile, getPatientAppointments } from '../src/api/adminPatients.js'
import { ApiRequestError } from '../src/api/client.js'

const patientResponse = {
  patients: [
    {
      id: '77',
      email: 'alice@example.test',
      name: 'Alice Smith',
      firstName: 'Alice',
      lastName: 'Smith',
      phone: '555-0101',
      status: 'active',
      emailVerified: true,
      createdAt: '2026-01-01T00:00:00Z',
      dateOfBirth: '1990-05-15',
      gender: 'female',
      address: '123 Main St, Sodo Town',
    },
    {
      id: '78',
      email: 'bob@example.test',
      name: 'Bob Jones',
      firstName: 'Bob',
      lastName: 'Jones',
      phone: '555-0102',
      status: 'suspended',
      emailVerified: false,
      createdAt: '2026-01-02T00:00:00Z',
      dateOfBirth: null,
      gender: null,
      address: null,
    },
  ],
  pagination: { page: 1, limit: 12, total: 2, totalPages: 1 },
}

const patientDetail = {
  id: '77',
  email: 'alice@example.test',
  name: 'Alice Smith',
  firstName: 'Alice',
  lastName: 'Smith',
  phone: '555-0101',
  status: 'active',
  emailVerified: true,
  createdAt: '2026-01-01T00:00:00Z',
  dateOfBirth: '1990-05-15',
  gender: 'female',
  address: '123 Main St, Sodo Town',
}

const appointments = [
  {
    id: 'appt-1',
    scheduledDate: '2026-11-15',
    scheduledTime: '10:00:00',
    durationMinutes: 30,
    visitType: 'consultation',
    consultationMode: 'in-person',
    reason: 'General checkup',
    status: 'completed',
    reference: 'ET-MD-20418',
    createdAt: '2026-11-08T10:30:00Z',
    reviewed: true,
    doctor: {
      id: 'doctor-1',
      name: 'Dr. Olivia Bennett',
      specialty: 'Cardiology',
      practiceLocation: 'Sodo General Hospital',
    },
  },
  {
    id: 'appt-2',
    scheduledDate: '2026-11-20',
    scheduledTime: '14:00:00',
    durationMinutes: 45,
    visitType: 'follow-up',
    consultationMode: 'video',
    reason: 'Results review',
    status: 'scheduled',
    reference: 'ET-MD-20419',
    createdAt: '2026-11-08T11:00:00Z',
    reviewed: false,
    doctor: {
      id: 'doctor-2',
      name: 'Dr. James Wilson',
      specialty: 'Dermatology',
      practiceLocation: null,
    },
  },
]

test('getAdminPatients retrieves patients from the admin endpoint', async t => {
  let request
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    request = { url, options }
    return new Response(JSON.stringify(patientResponse), { status: 200 })
  })

  const result = await getAdminPatients({ page: 1, limit: 12 })
  assert.equal(request.url, '/api/admin/patients?page=1&limit=12')
  assert.equal(request.options.method, 'GET')
  assert.equal(request.options.credentials, 'same-origin')
  assert.deepEqual(result.patients, [
    {
      id: '77',
      email: 'alice@example.test',
      name: 'Alice Smith',
      firstName: 'Alice',
      lastName: 'Smith',
      phone: '555-0101',
      status: 'active',
      emailVerified: true,
      createdAt: '2026-01-01T00:00:00Z',
      dateOfBirth: '1990-05-15',
      gender: 'female',
      address: '123 Main St, Sodo Town',
    },
    {
      id: '78',
      email: 'bob@example.test',
      name: 'Bob Jones',
      firstName: 'Bob',
      lastName: 'Jones',
      phone: '555-0102',
      status: 'suspended',
      emailVerified: false,
      createdAt: '2026-01-02T00:00:00Z',
      dateOfBirth: null,
      gender: null,
      address: null,
    },
  ])
  assert.deepEqual(result.pagination, { page: 1, limit: 12, total: 2, totalPages: 1 })
})

test('getAdminPatients passes search and status parameters', async t => {
  let request
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    request = { url, options }
    return new Response(JSON.stringify(patientResponse), { status: 200 })
  })

  await getAdminPatients({ page: 2, limit: 5, search: 'Alice', status: 'active' })
  assert.equal(request.url, '/api/admin/patients?page=2&limit=5&search=Alice&status=active')
})

test('getPatientProfile retrieves a single patient', async t => {
  let request
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    request = { url, options }
    return new Response(JSON.stringify({ patient: patientDetail }), { status: 200 })
  })

  const result = await getPatientProfile('77')
  assert.equal(request.url, '/api/admin/patients/77')
  assert.equal(request.options.method, 'GET')
  assert.deepEqual(result, {
    id: '77',
    email: 'alice@example.test',
    name: 'Alice Smith',
    firstName: 'Alice',
    lastName: 'Smith',
    phone: '555-0101',
    status: 'active',
    emailVerified: true,
    createdAt: '2026-01-01T00:00:00Z',
    dateOfBirth: '1990-05-15',
    gender: 'female',
    address: '123 Main St, Sodo Town',
  })
})

test('getPatientAppointments retrieves patient appointment history', async t => {
  let request
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    request = { url, options }
    return new Response(JSON.stringify({ appointments }), { status: 200 })
  })

  const result = await getPatientAppointments('77')
  assert.equal(request.url, '/api/admin/patients/77/appointments')
  assert.equal(result.length, 2)
  assert.equal(result[0].id, 'appt-1')
  assert.equal(result[0].doctor.name, 'Dr. Olivia Bennett')
  assert.equal(result[0].doctor.specialty, 'Cardiology')
  assert.equal(result[0].reviewed, true)
  assert.equal(result[1].id, 'appt-2')
  assert.equal(result[1].doctor.name, 'Dr. James Wilson')
  assert.equal(result[1].reviewed, false)
})

test('getAdminPatients rejects invalid responses', async t => {
  t.mock.method(globalThis, 'fetch', async () => new Response(JSON.stringify({}), { status: 200 }))
  await assert.rejects(getAdminPatients(), /did not return a list/)
})

test('getPatientProfile rejects missing patient id', async () => {
  await assert.rejects(getPatientProfile(''), /valid patient identifier/)
  await assert.rejects(getPatientProfile(null), /valid patient identifier/)
  await assert.rejects(getPatientProfile('abc'), /valid patient identifier/)
})

test('getPatientProfile rejects invalid payload', async t => {
  t.mock.method(globalThis, 'fetch', async () => new Response(JSON.stringify({}), { status: 200 }))
  await assert.rejects(getPatientProfile('77'), /did not return a patient/)
})

test('getPatientAppointments rejects invalid patient id', async () => {
  await assert.rejects(getPatientAppointments(''), /valid patient identifier/)
})

test('getAdminPatients rejects HTTP errors', async t => {
  t.mock.method(globalThis, 'fetch', async () => new Response(JSON.stringify({ error: 'Not found' }), {
    status: 404,
    headers: { 'Content-Type': 'application/json' },
  }))
  await assert.rejects(getAdminPatients(), error => {
    assert.ok(error instanceof ApiRequestError)
    assert.equal(error.status, 404)
    return true
  })
})

test('getAdminPatients rejects network failures', async t => {
  t.mock.method(globalThis, 'fetch', async () => { throw new TypeError('Network unavailable') })
  await assert.rejects(getAdminPatients(), /Network unavailable/)
})
