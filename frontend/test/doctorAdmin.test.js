import test from 'node:test'
import assert from 'node:assert/strict'
import {
  fetchDoctorAdmin,
  fetchDoctorProfile,
  updateDoctorStatus,
  reviewDoctorApproval,
  updateDoctorDirectoryStatus,
} from '../src/api/doctorAdmin.js'
import { ApiRequestError } from '../src/api/client.js'

const doctorsResponse = {
  doctors: [
    {
      id: '77',
      email: 'alice@example.test',
      firstName: 'Alice',
      lastName: 'Smith',
      name: 'Alice Smith',
      phone: '555-0101',
      status: 'active',
      emailVerified: true,
      createdAt: '2026-01-01T00:00:00Z',
      profile: {
        id: 'p1',
        title: 'Dr.',
        bio: 'Experienced doctor',
        yearsOfExperience: 8,
        consultationFee: '850.00',
        practiceLocation: 'Wolayita Sodo',
        clinicName: 'Care Clinic',
        photoUrl: null,
        languages: ['English'],
        directoryStatus: 'available',
        approvalStatus: 'approved',
        approvedAt: '2025-06-01T00:00:00Z',
        qualifications: null,
        educationHistory: null,
        submittedAt: null,
        approvalNotes: null,
      },
      specialties: [
        { id: 'd1', name: 'Cardiology', isPrimary: true },
        { id: 'd2', name: 'Internal Medicine', isPrimary: false },
      ],
      invitation: null,
    },
    {
      id: '78',
      email: 'bob@example.test',
      firstName: 'Bob',
      lastName: 'Jones',
      name: 'Bob Jones',
      phone: '555-0102',
      status: 'suspended',
      emailVerified: false,
      createdAt: '2026-01-02T00:00:00Z',
      profile: null,
      specialties: [],
      invitation: null,
    },
  ],
  pagination: { page: 1, limit: 20, total: 2, totalPages: 1 },
}

const doctorProfile = {
  id: '77',
  email: 'alice@example.test',
  firstName: 'Alice',
  lastName: 'Smith',
  name: 'Alice Smith',
  phone: '555-0101',
  status: 'active',
  emailVerified: true,
  createdAt: '2026-01-01T00:00:00Z',
  profile: {
    id: 'p1',
    title: 'Dr.',
    bio: 'Experienced doctor',
    yearsOfExperience: 8,
    consultationFee: '850.00',
    practiceLocation: 'Wolayita Sodo',
    clinicName: 'Care Clinic',
    photoUrl: null,
    languages: ['English'],
    directoryStatus: 'available',
    approvalStatus: 'approved',
    approvedAt: '2025-06-01T00:00:00Z',
    qualifications: null,
    educationHistory: null,
    submittedAt: null,
    approvalNotes: null,
  },
  specialties: [
    { id: 'd1', name: 'Cardiology', isPrimary: true },
    { id: 'd2', name: 'Internal Medicine', isPrimary: false },
  ],
  invitation: null,
}

test('fetchDoctorAdmin retrieves doctors from the admin endpoint', async t => {
  let request
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    request = { url, options }
    return new Response(JSON.stringify(doctorsResponse), { status: 200 })
  })

  const result = await fetchDoctorAdmin({ page: 1, limit: 20 })
  assert.equal(request.url, '/api/admin/doctors?page=1&limit=20')
  assert.equal(request.options.method, 'GET')
  assert.equal(request.options.credentials, 'same-origin')
  assert.deepEqual(result.doctors, [
    {
      id: '77',
      email: 'alice@example.test',
      firstName: 'Alice',
      lastName: 'Smith',
      name: 'Alice Smith',
      phone: '555-0101',
      status: 'active',
      emailVerified: true,
      createdAt: '2026-01-01T00:00:00Z',
      profile: {
        id: 'p1',
        title: 'Dr.',
        bio: 'Experienced doctor',
        yearsOfExperience: 8,
        consultationFee: '850.00',
        practiceLocation: 'Wolayita Sodo',
        clinicName: 'Care Clinic',
        photoUrl: null,
        languages: ['English'],
        directoryStatus: 'available',
        approvalStatus: 'approved',
        approvedAt: '2025-06-01T00:00:00Z',
        approvedByUserId: null,
        qualifications: null,
        educationHistory: null,
        submittedAt: null,
        approvalNotes: null,
      },
      specialties: [
        { id: 'd1', name: 'Cardiology', isPrimary: true },
        { id: 'd2', name: 'Internal Medicine', isPrimary: false },
      ],
      invitation: null,
    },
    {
      id: '78',
      email: 'bob@example.test',
      firstName: 'Bob',
      lastName: 'Jones',
      name: 'Bob Jones',
      phone: '555-0102',
      status: 'suspended',
      emailVerified: false,
      createdAt: '2026-01-02T00:00:00Z',
      profile: null,
      specialties: [],
      invitation: null,
    },
  ])
  assert.deepEqual(result.pagination, { page: 1, limit: 20, total: 2, totalPages: 1 })
})

test('fetchDoctorAdmin passes search and specialty parameters', async t => {
  let request
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    request = { url, options }
    return new Response(JSON.stringify(doctorsResponse), { status: 200 })
  })

  await fetchDoctorAdmin({ page: 2, limit: 5, search: 'Alice', specialty: 'd1' })
  assert.equal(request.url, '/api/admin/doctors?page=2&limit=5&search=Alice&specialty=d1')
})

test('fetchDoctorAdmin rejects invalid responses', async t => {
  t.mock.method(globalThis, 'fetch', async () => new Response(JSON.stringify({}), { status: 200 }))
  await assert.rejects(fetchDoctorAdmin(), /did not return a list/)
})

test('fetchDoctorAdmin rejects missing doctor id', async () => {
  await assert.rejects(fetchDoctorProfile(''), /valid doctor identifier/)
  await assert.rejects(fetchDoctorProfile(null), /valid doctor identifier/)
  await assert.rejects(fetchDoctorProfile('abc'), /valid doctor identifier/)
})

test('fetchDoctorProfile rejects invalid payload', async t => {
  t.mock.method(globalThis, 'fetch', async () => new Response(JSON.stringify({}), { status: 200 }))
  await assert.rejects(fetchDoctorProfile('77'), /did not return a profile/)
})

test('fetchDoctorAdmin rejects HTTP errors', async t => {
  t.mock.method(globalThis, 'fetch', async () => new Response(JSON.stringify({ error: 'Not found' }), {
    status: 404,
    headers: { 'Content-Type': 'application/json' },
  }))
  await assert.rejects(fetchDoctorAdmin(), error => {
    assert.ok(error instanceof ApiRequestError)
    assert.equal(error.status, 404)
    return true
  })
})

test('fetchDoctorAdmin rejects network failures', async t => {
  t.mock.method(globalThis, 'fetch', async () => { throw new TypeError('Network unavailable') })
  await assert.rejects(fetchDoctorAdmin(), /Network unavailable/)
})

test('updateDoctorStatus patches doctor account status', async t => {
  let request
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    request = { url, options }
    return new Response(JSON.stringify({ success: true, doctor: { ...doctorProfile, status: 'inactive' } }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    })
  })

  const updated = await updateDoctorStatus('77', 'inactive')
  assert.equal(request.url, '/api/admin/doctors/77/status')
  assert.equal(request.options.method, 'PATCH')
  assert.equal(JSON.parse(request.options.body).status, 'inactive')
  assert.equal(updated.status, 'inactive')
})

test('reviewDoctorApproval patches doctor approval status with notes', async t => {
  let request
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    request = { url, options }
    return new Response(JSON.stringify({
      success: true,
      doctor: {
        ...doctorProfile,
        profile: { ...doctorProfile.profile, approvalStatus: 'approved', approvalNotes: 'Verified' },
      },
    }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    })
  })

  const updated = await reviewDoctorApproval('77', { approvalStatus: 'approved', approvalNotes: 'Verified' })
  assert.equal(request.url, '/api/admin/doctors/77/approval')
  assert.equal(request.options.method, 'PATCH')
  assert.equal(JSON.parse(request.options.body).approvalStatus, 'approved')
  assert.equal(JSON.parse(request.options.body).approvalNotes, 'Verified')
  assert.equal(updated.profile.approvalStatus, 'approved')
})

test('updateDoctorDirectoryStatus patches doctor directory availability', async t => {
  let request
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    request = { url, options }
    return new Response(JSON.stringify({
      success: true,
      doctor: {
        ...doctorProfile,
        profile: { ...doctorProfile.profile, directoryStatus: 'on_leave' },
      },
    }), {
      status: 200,
      headers: { 'Content-Type': 'application/json' },
    })
  })

  const updated = await updateDoctorDirectoryStatus('77', 'on_leave')
  assert.equal(request.url, '/api/admin/doctors/77/directory-status')
  assert.equal(request.options.method, 'PATCH')
  assert.equal(JSON.parse(request.options.body).directoryStatus, 'on_leave')
  assert.equal(updated.profile.directoryStatus, 'on_leave')
})