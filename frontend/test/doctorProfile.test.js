import test from 'node:test'
import assert from 'node:assert/strict'
import { getDoctorProfile, updateDoctorOrdinaryProfile, validateDoctorProfileResponse } from '../src/api/doctorProfile.js'
import { ApiRequestError } from '../src/api/client.js'
import {
  approvalStatusPresentation,
  directoryStatusLabel,
  doctorProfileReducer,
  initialDoctorProfileState,
} from '../src/components/doctor/doctorWorkspaceModel.js'

const profileResponse = {
  user: {
    id: '77',
    name: 'Ada Lovelace',
    email: 'ada@example.test',
    emailVerified: true,
  },
  profile: {
    id: '501',
    title: 'Dr.',
    bio: 'Professional biography',
    yearsOfExperience: 8,
    consultationFee: '850.00',
    practiceLocation: 'Wolayita Sodo',
    clinicName: 'Care Clinic',
    photoUrl: null,
    languages: ['English'],
    approvalStatus: 'pending',
    approvedAt: null,
    directoryStatus: 'unavailable',
    qualifications: null,
    educationHistory: null,
    approvalNotes: null,
  },
  specialties: [
    { id: '12', name: 'Cardiology', isPrimary: true },
    { id: '14', name: 'Internal Medicine', isPrimary: false },
  ],
}

test('Doctor profile API retrieves the authenticated self-profile endpoint', async t => {
  let request
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    request = { url, options }
    return new Response(JSON.stringify(profileResponse), { status: 200 })
  })

  assert.deepEqual(await getDoctorProfile(), profileResponse)
  assert.equal(request.url, '/api/doctor/me')
  assert.equal(request.options.method, 'GET')
  assert.equal(request.options.credentials, 'same-origin')
  assert.equal(request.options.body, undefined)
})

test('concurrent Doctor profile hydration shares the in-flight request', async t => {
  let requests = 0
  t.mock.method(globalThis, 'fetch', async () => {
    requests += 1
    await new Promise(resolve => setTimeout(resolve, 10))
    return new Response(JSON.stringify(profileResponse), { status: 200 })
  })

  const [first, second] = await Promise.all([getDoctorProfile(), getDoctorProfile()])
  assert.deepEqual(first, profileResponse)
  assert.deepEqual(second, profileResponse)
  assert.equal(requests, 1)
})

test('Doctor ordinary profile update sends only ordinary fields to the existing endpoint', async t => {
  let request
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    request = { url, options }
    return new Response(JSON.stringify({ status: 'saved', profile: { bio: 'Updated' } }), { status: 200 })
  })

  const payload = {
    bio: 'Updated biography',
    consultationFee: '950.00',
    practiceLocation: 'Addis Ababa',
    clinicName: 'Care Clinic North',
    languages: ['English', 'Amharic'],
  }
  await updateDoctorOrdinaryProfile(payload)

  assert.equal(request.url, '/api/doctor/professional-profile')
  assert.equal(request.options.method, 'PUT')
  assert.equal(request.options.credentials, 'same-origin')
  const body = JSON.parse(request.options.body)
  assert.deepEqual(Object.keys(body).sort(), ['bio', 'clinicName', 'consultationFee', 'languages', 'practiceLocation'])
  assert.equal('title' in body, false)
  assert.equal('yearsOfExperience' in body, false)
  assert.equal('qualifications' in body, false)
  assert.equal('educationHistory' in body, false)
  assert.equal('specialties' in body, false)
  assert.equal('approvalStatus' in body, false)
})

test('Doctor profile API rejects unsafe or incomplete identity and specialty responses', () => {
  assert.throws(() => validateDoctorProfileResponse({
    ...profileResponse,
    user: { ...profileResponse.user, emailVerified: false },
  }), /invalid Doctor profile/)
  assert.throws(() => validateDoctorProfileResponse({
    ...profileResponse,
    profile: { ...profileResponse.profile, approvalStatus: 'unknown' },
  }), /invalid Doctor profile/)
  assert.throws(() => validateDoctorProfileResponse({
    ...profileResponse,
    specialties: [{ id: '12', name: 'Cardiology', isPrimary: 'yes' }],
  }), /invalid Doctor profile/)
  assert.deepEqual(validateDoctorProfileResponse({ ...profileResponse, specialties: [] }).specialties, [])
})

test('rejected profile responses preserve administrator approval feedback', () => {
  const rejectedWithFeedback = {
    ...profileResponse,
    profile: {
      ...profileResponse.profile,
      approvalStatus: 'rejected',
      approvalNotes: 'Please correct your education history.\nThen resubmit your profile.',
    },
  }
  const validated = validateDoctorProfileResponse(rejectedWithFeedback)
  assert.equal(validated.profile.approvalStatus, 'rejected')
  assert.equal(
    validated.profile.approvalNotes,
    'Please correct your education history.\nThen resubmit your profile.',
  )

  const rejectedWithoutFeedback = validateDoctorProfileResponse({
    ...profileResponse,
    profile: { ...profileResponse.profile, approvalStatus: 'rejected', approvalNotes: null },
  })
  assert.equal(rejectedWithoutFeedback.profile.approvalNotes, null)
})

test('pending, approved, and rejected approval states are displayed distinctly', () => {
  assert.deepEqual(approvalStatusPresentation('pending'), { label: 'Pending approval', className: 'pending' })
  assert.deepEqual(approvalStatusPresentation('approved'), { label: 'Approved', className: 'approved' })
  assert.deepEqual(approvalStatusPresentation('rejected'), { label: 'Rejected', className: 'rejected' })
  assert.deepEqual(approvalStatusPresentation('unexpected'), { label: 'Status unavailable', className: 'unknown' })
  assert.equal(directoryStatusLabel('on_leave'), 'On leave')
})

test('workspace loading, error, retry, missing, and success states do not substitute demo data', () => {
  assert.deepEqual(initialDoctorProfileState, { status: 'loading', profile: null })
  const failed = doctorProfileReducer(initialDoctorProfileState, { type: 'failed' })
  assert.deepEqual(failed, { status: 'error', profile: null })
  const retrying = doctorProfileReducer(failed, { type: 'loading' })
  assert.deepEqual(retrying, { status: 'loading', profile: null })
  const missing = doctorProfileReducer(retrying, { type: 'missing' })
  assert.deepEqual(missing, { status: 'missing', profile: null })
  const loaded = doctorProfileReducer(retrying, { type: 'loaded', profile: profileResponse })
  assert.equal(loaded.status, 'loaded')
  assert.equal(loaded.profile.user.name, 'Ada Lovelace')
  assert.equal(doctorProfileReducer(loaded, { type: 'unknown' }), loaded)
})

test('Doctor profile API preserves HTTP errors for the workspace missing-profile state', async t => {
  t.mock.method(globalThis, 'fetch', async () => new Response(
    JSON.stringify({ error: 'Doctor profile not found.' }),
    { status: 404 },
  ))
  await assert.rejects(getDoctorProfile(), error => {
    assert.ok(error instanceof ApiRequestError)
    assert.equal(error.status, 404)
    return true
  })
})
