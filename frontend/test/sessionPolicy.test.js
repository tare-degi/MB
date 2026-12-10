import test from 'node:test'
import assert from 'node:assert/strict'
import {
  isAdminRole,
  isSessionUser,
  isVerifiedAdminSession,
  isVerifiedDoctorSession,
  isVerifiedPatientSession,
} from '../src/auth/sessionPolicy.js'

test('dashboard session policy accepts only verified patient identities from the API', () => {
  assert.equal(isVerifiedPatientSession({ role: 'PATIENT', emailVerifiedAt: '2031-04-05T10:00:00Z' }), true)
  assert.equal(isVerifiedPatientSession({ role: 'PATIENT', emailVerifiedAt: null }), false)
  assert.equal(isVerifiedPatientSession({ role: 'DOCTOR', emailVerifiedAt: '2031-04-05T10:00:00Z' }), false)
  assert.equal(isVerifiedPatientSession({ role: 'ADMIN', emailVerifiedAt: '2031-04-05T10:00:00Z' }), false)
  assert.equal(isVerifiedPatientSession(null), false)
})

test('admin session policy requires both an admin role and API-confirmed 2FA completion', () => {
  for (const role of ['ADMIN', 'SUPER_ADMIN']) {
    assert.equal(isVerifiedAdminSession({ role, twoFactorVerified: true }), true)
    assert.equal(isVerifiedAdminSession({ role, twoFactorVerified: false }), false)
    assert.equal(isVerifiedAdminSession({ role }), false)
    assert.equal(isVerifiedAdminSession({ role, twoFactorVerified: 'true' }), false)
    assert.equal(isVerifiedAdminSession({ role, emailVerifiedAt: '2031-04-05T10:00:00Z' }), false)
  }
  assert.equal(isVerifiedAdminSession({ role: 'PATIENT', twoFactorVerified: true }), false)
  assert.equal(isVerifiedAdminSession({ role: 'DOCTOR', twoFactorVerified: true }), false)
  assert.equal(isVerifiedAdminSession(null), false)
})

test('Doctor session policy requires its exact role, a valid identity, and verified email', () => {
  const pendingDoctor = {
    id: '42',
    email: 'doctor@example.test',
    role: 'DOCTOR',
    emailVerifiedAt: '2031-04-05T10:00:00Z',
    approvalStatus: 'pending',
  }
  assert.equal(isVerifiedDoctorSession(pendingDoctor), true)
  assert.equal(isVerifiedDoctorSession({ ...pendingDoctor, id: undefined }), false)
  assert.equal(isVerifiedDoctorSession({ ...pendingDoctor, id: '0' }), false)
  assert.equal(isVerifiedDoctorSession({ ...pendingDoctor, id: '9223372036854775808' }), false)
  assert.equal(isVerifiedDoctorSession({ ...pendingDoctor, email: '' }), false)
  assert.equal(isVerifiedDoctorSession({ ...pendingDoctor, email: 'not-an-email' }), false)
  assert.equal(isVerifiedDoctorSession({ ...pendingDoctor, emailVerifiedAt: null }), false)
  assert.equal(isVerifiedDoctorSession({ ...pendingDoctor, emailVerifiedAt: 'not-a-date' }), false)
  assert.equal(isVerifiedDoctorSession({ ...pendingDoctor, role: 'doctor' }), false)
})

test('the signed-in shell hydrates verified Patient, Doctor, Admin, and Super Admin identities', () => {
  assert.equal(isSessionUser({ role: 'PATIENT', emailVerifiedAt: '2031-04-05T10:00:00Z' }), true)
  assert.equal(isSessionUser({
    id: '42',
    email: 'doctor@example.test',
    role: 'DOCTOR',
    emailVerifiedAt: '2031-04-05T10:00:00Z',
    approvalStatus: 'pending',
  }), true)
  assert.equal(isSessionUser({ role: 'ADMIN', twoFactorVerified: true }), true)
  assert.equal(isSessionUser({ role: 'SUPER_ADMIN', twoFactorVerified: true }), true)
  assert.equal(isSessionUser({ role: 'ADMIN' }), false)
  assert.equal(isSessionUser({ role: 'SUPER_ADMIN', twoFactorVerified: false }), false)
  assert.equal(isSessionUser({
    id: '42', email: 'doctor@example.test', role: 'DOCTOR', emailVerifiedAt: null,
  }), false)
  assert.equal(isSessionUser({ id: 'invalid', email: 'doctor@example.test', role: 'DOCTOR', emailVerifiedAt: '2031-04-05T10:00:00Z' }), false)
  assert.equal(isSessionUser(null), false)
})

test('admin role checks keep Admin and Super Admin distinct from other roles', () => {
  assert.equal(isAdminRole('ADMIN'), true)
  assert.equal(isAdminRole('SUPER_ADMIN'), true)
  assert.equal(isAdminRole('PATIENT'), false)
  assert.equal(isAdminRole('DOCTOR'), false)
  assert.equal(isAdminRole(undefined), false)
})

test('Doctor session identity does not satisfy Patient, Admin, or Super Admin policy', () => {
  const doctor = {
    id: '42',
    email: 'doctor@example.test',
    role: 'DOCTOR',
    emailVerifiedAt: '2031-04-05T10:00:00Z',
    twoFactorVerified: true,
  }
  assert.equal(isVerifiedPatientSession(doctor), false)
  assert.equal(isVerifiedAdminSession(doctor), false)
  assert.equal(isAdminRole(doctor.role), false)
  assert.equal(isVerifiedDoctorSession(doctor), true)
})
