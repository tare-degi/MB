import test from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import createApp from '../src/app.js'
import { createAuthMiddleware } from '../src/auth/authMiddleware.js'
import { createDoctorDataRepository } from '../src/auth/doctorDataRepository.js'
import {
  createDoctorDataService,
  DoctorProfessionalProfileInputError,
} from '../src/auth/doctorDataService.js'
import { createDoctorDataRateLimiters } from '../src/middleware/requestRateLimiter.js'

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

function makeProfileRow(approvalStatus = 'pending') {
  return {
    user_id: '77',
    email: 'doctor@example.test',
    first_name: 'Ada',
    last_name: 'Lovelace',
    email_verified: true,
    profile_id: '501',
    title: 'Dr.',
    bio: 'Cardiology care',
    years_of_experience: 8,
    consultation_fee: '850.00',
    practice_location: 'Wolayita Sodo',
    clinic_name: 'Care Clinic',
    photo_url: null,
    languages: ['English', 'Amharic'],
    directory_status: 'unavailable',
    approval_status: approvalStatus,
    approved_at: approvalStatus === 'approved' ? new Date('2032-01-02T03:04:05.000Z') : null,
    qualifications: 'MD',
    education_history: 'MD, Addis Ababa University',
    submitted_at: new Date('2031-05-06T07:08:09.000Z'),
    approval_notes: 'internal review note must not be exposed',
    specialties: [
      { id: '12', name: 'Cardiology', isPrimary: true },
      { id: '14', name: 'Internal Medicine', isPrimary: false },
    ],
    password_hash: 'secret-password-hash',
    invitation_token_hash: 'secret-invitation-hash',
  }
}

function validSubmission(overrides = {}) {
  return {
    bio: 'Updated cardiology care',
    consultationFee: '950.00',
    practiceLocation: 'Addis Ababa',
    clinicName: 'Care Clinic North',
    languages: ['English', 'Amharic', 'Oromo'],
    ...overrides,
  }
}

function createHarness({
  role = 'doctor',
  profile = makeProfileRow(),
  userId = '77',
  status = 'active',
  emailVerified = true,
  csrfValid = true,
  updateResult = undefined,
  updateError = null,
  rateLimiters = createDoctorDataRateLimiters(),
} = {}) {
  const calls = []
  const updates = []
  const authMiddleware = createAuthMiddleware({
    sessionService: {
      async getSession(token) {
        if (token !== 'valid-session') return null
        return {
          id: 'session-1',
          userId,
          role,
          status,
          emailVerifiedAt: emailVerified && (role === 'patient' || role === 'doctor') ? new Date() : null,
          twoFactorAt: role === 'admin' || role === 'super_admin' ? new Date() : null,
        }
      },
      async validateCsrfToken(_token, csrfToken) {
        return csrfValid && csrfToken === 'valid-csrf'
      },
    },
  })
  const doctorDataService = createDoctorDataService({
    repository: {
      async findDoctorProfile(id) {
        calls.push(id)
        return profile
      },
      async updateOrdinaryProfile(id, payload) {
        updates.push({ id, payload })
        if (updateError) throw updateError
        if (updateResult !== undefined) return updateResult
        return {
          profile_id: '501',
          bio: payload.bio,
          consultation_fee: payload.consultationFee,
          practice_location: payload.practiceLocation,
          clinic_name: payload.clinicName,
          languages: payload.languages,
        }
      },
    },
  })
  const app = createApp({
    pool: { async query() { throw new Error('unrelated route must not query the database') } },
    doctorDataService,
    authMiddleware,
    doctorDataRateLimiters: rateLimiters,
  })
  return { app, calls, updates }
}

test('Doctor data repository uses a parameterized own-profile query with every specialty', async () => {
  const calls = []
  const repository = createDoctorDataRepository({
    pool: {
      async query(sql, values) {
        calls.push({ sql, values })
        return { rows: [makeProfileRow()] }
      },
      async connect() { throw new Error('read path must not open a transaction') },
    },
  })

  await repository.findDoctorProfile('9223372036854775807')

  assert.deepEqual(calls[0].values, ['9223372036854775807'])
  assert.match(calls[0].sql, /u\.id = \$1/)
  assert.match(calls[0].sql, /u\.role = 'doctor'/)
  assert.match(calls[0].sql, /u\.status = 'active'/)
  assert.match(calls[0].sql, /u\.email_verified_at IS NOT NULL/)
  assert.match(calls[0].sql, /doctor_specialties AS ds/)
  assert.match(calls[0].sql, /specialties AS s ON s\.id = ds\.specialty_id/)
  assert.match(calls[0].sql, /LEFT JOIN LATERAL/)
  assert.match(calls[0].sql, /dp\.approval_notes/)
  assert.doesNotMatch(calls[0].sql, /\b(UPDATE|INSERT|DELETE)\b/i)
  await assert.rejects(repository.findDoctorProfile('9223372036854775808'), /PostgreSQL BIGINT/)
  assert.equal(calls.length, 1)
})

test('Doctor profile service returns safe account, profile, approval, and all specialty fields', async () => {
  const requested = []
  const repository = {
    async findDoctorProfile(userId) {
      requested.push(userId)
      return makeProfileRow()
    },
  }
  const service = createDoctorDataService({ repository })
  const result = await service.getOwnProfile('9007199254740993')

  assert.deepEqual(requested, ['9007199254740993'])
  assert.deepEqual(result, {
    user: {
      id: '77',
      name: 'Ada Lovelace',
      email: 'doctor@example.test',
      emailVerified: true,
    },
    profile: {
      id: '501',
      title: 'Dr.',
      bio: 'Cardiology care',
      yearsOfExperience: 8,
      consultationFee: '850.00',
      practiceLocation: 'Wolayita Sodo',
      clinicName: 'Care Clinic',
      photoUrl: null,
      languages: ['English', 'Amharic'],
      approvalStatus: 'pending',
      approvedAt: null,
      directoryStatus: 'unavailable',
      qualifications: 'MD',
      educationHistory: 'MD, Addis Ababa University',
      submittedAt: new Date('2031-05-06T07:08:09.000Z'),
      approvalNotes: 'internal review note must not be exposed',
    },
    specialties: [
      { id: '12', name: 'Cardiology', isPrimary: true },
      { id: '14', name: 'Internal Medicine', isPrimary: false },
    ],
  })
  assert.equal(JSON.stringify(result).includes('secret'), false)
  assert.equal(JSON.stringify(result).includes('password_hash'), false)
})

test('pending, approved, and rejected Doctor profiles remain readable without changing status', async () => {
  const statuses = ['pending', 'approved', 'rejected']
  for (const approvalStatus of statuses) {
    const repository = {
      async findDoctorProfile() { return makeProfileRow(approvalStatus) },
    }
    const service = createDoctorDataService({ repository })
    const result = await service.getOwnProfile('77')
    assert.equal(result.profile.approvalStatus, approvalStatus)
    assert.equal(result.profile.directoryStatus, 'unavailable')
    assert.equal(result.profile.approvedAt?.toISOString() ?? null, approvalStatus === 'approved'
      ? '2032-01-02T03:04:05.000Z'
      : null)
  }
})

test('rejected Doctor profiles expose administrator feedback as approvalNotes', async () => {
  const service = createDoctorDataService({
    repository: {
      async findDoctorProfile() {
        return {
          ...makeProfileRow('rejected'),
          approval_notes: 'Credentials could not be verified.\nPlease resubmit clearer education details.',
        }
      },
    },
  })

  const result = await service.getOwnProfile('77')
  assert.equal(result.profile.approvalStatus, 'rejected')
  assert.equal(
    result.profile.approvalNotes,
    'Credentials could not be verified.\nPlease resubmit clearer education details.',
  )
})

test('rejected Doctor profiles without stored feedback expose null approvalNotes', async () => {
  const service = createDoctorDataService({
    repository: {
      async findDoctorProfile() {
        return { ...makeProfileRow('rejected'), approval_notes: null }
      },
    },
  })

  const result = await service.getOwnProfile('77')
  assert.equal(result.profile.approvalStatus, 'rejected')
  assert.equal(result.profile.approvalNotes, null)
})

test('missing Doctor profile is returned as null by the service', async () => {
  const service = createDoctorDataService({
    repository: { async findDoctorProfile() { return null } },
  })
  assert.equal(await service.getOwnProfile('77'), null)
})

test('GET /api/doctor/me returns the authenticated Doctor profile and ignores supplied IDs', async () => {
  const { app, calls } = createHarness()
  await withApp(app, async baseUrl => {
    const response = await fetch(`${baseUrl}/api/doctor/me?userId=88&doctorId=99`, {
      headers: { cookie: 'carepoint_session=valid-session' },
    })
    assert.equal(response.status, 200)
    const body = await response.json()
    assert.equal(body.user.id, '77')
    assert.equal(body.profile.approvalStatus, 'pending')
    assert.equal(body.profile.educationHistory, 'MD, Addis Ababa University')
    assert.equal(body.profile.submittedAt, '2031-05-06T07:08:09.000Z')
    assert.equal(body.profile.approvalNotes, 'internal review note must not be exposed')
    assert.deepEqual(body.specialties.map(item => item.name), ['Cardiology', 'Internal Medicine'])
  })
  assert.deepEqual(calls, ['77'])
})

test('GET /api/doctor/me rejects unauthenticated requests and non-Doctor roles', async () => {
  for (const role of ['patient', 'admin', 'super_admin']) {
    const { app, calls } = createHarness({ role })
    await withApp(app, async baseUrl => {
      const noSession = await fetch(`${baseUrl}/api/doctor/me`)
      assert.equal(noSession.status, 401)
      const forbidden = await fetch(`${baseUrl}/api/doctor/me`, {
        headers: { cookie: 'carepoint_session=valid-session' },
      })
      assert.equal(forbidden.status, 403)
    })
    assert.deepEqual(calls, [])
  }
})

test('GET /api/doctor/me rejects unverified or inactive Doctor sessions', async () => {
  for (const options of [{ emailVerified: false }, { status: 'inactive' }]) {
    const { app, calls } = createHarness(options)
    await withApp(app, async baseUrl => {
      const response = await fetch(`${baseUrl}/api/doctor/me`, {
        headers: { cookie: 'carepoint_session=valid-session' },
      })
      assert.equal(response.status, 401)
    })
    assert.deepEqual(calls, [])
  }
})

test('GET /api/doctor/me returns a safe 404 when the authenticated Doctor has no profile', async () => {
  const { app, calls } = createHarness({ profile: null })
  await withApp(app, async baseUrl => {
    const response = await fetch(`${baseUrl}/api/doctor/me`, {
      headers: { cookie: 'carepoint_session=valid-session' },
    })
    assert.equal(response.status, 404)
    assert.deepEqual(await response.json(), { error: 'Doctor profile not found.' })
  })
  assert.deepEqual(calls, ['77'])
})

test('ordinary profile payloads are normalized and unknown/Qualifications-owned/privileged keys are rejected', async () => {
  let called = false
  const service = createDoctorDataService({
    repository: {
      async findDoctorProfile() { return null },
      async updateOrdinaryProfile() {
        called = true
        return {
          profile_id: '501',
          bio: 'Updated',
          consultation_fee: null,
          practice_location: 'Addis Ababa',
          clinic_name: null,
          languages: [],
        }
      },
    },
  })

  for (const payload of [
    validSubmission({ approvalStatus: 'approved' }),
    validSubmission({ approvalNotes: 'x' }),
    validSubmission({ approvedAt: '2032-01-01T00:00:00Z' }),
    validSubmission({ approvedByUserId: '1' }),
    validSubmission({ directoryStatus: 'available' }),
    validSubmission({ title: 'Dr.' }),
    validSubmission({ yearsOfExperience: 8 }),
    validSubmission({ qualifications: 'MD' }),
    validSubmission({ educationHistory: 'School' }),
    validSubmission({ specialties: [{ id: 12, isPrimary: true }] }),
    validSubmission({ userId: '88' }),
    validSubmission({ submittedAt: '2033-01-01T00:00:00Z' }),
    [],
    null,
    'x',
  ]) {
    await assert.rejects(service.updateOrdinaryProfile('77', payload), DoctorProfessionalProfileInputError)
  }

  await assert.rejects(service.updateOrdinaryProfile('77', validSubmission({ bio: '' })), DoctorProfessionalProfileInputError)
  await assert.rejects(service.updateOrdinaryProfile('77', validSubmission({ bio: 'line\r\nbreak' })), DoctorProfessionalProfileInputError)
  await assert.rejects(service.updateOrdinaryProfile('77', validSubmission({ practiceLocation: '' })), DoctorProfessionalProfileInputError)
  await assert.rejects(service.updateOrdinaryProfile('77', validSubmission({ consultationFee: '12.345' })), DoctorProfessionalProfileInputError)
  await assert.rejects(service.updateOrdinaryProfile('77', validSubmission({ languages: Array(21).fill('English') })), DoctorProfessionalProfileInputError)

  assert.equal(called, false)
})

test('approved Doctor can save ordinary profile fields without qualification workflow state changes', async () => {
  let captured = null
  const service = createDoctorDataService({
    repository: {
      async findDoctorProfile() { return null },
      async updateOrdinaryProfile(userId, payload) {
        captured = { userId, payload }
        return {
          profile_id: '501',
          bio: payload.bio,
          consultation_fee: payload.consultationFee,
          practice_location: payload.practiceLocation,
          clinic_name: payload.clinicName,
          languages: payload.languages,
        }
      },
    },
  })

  const result = await service.updateOrdinaryProfile('77', validSubmission())
  assert.equal(result.status, 'saved')
  assert.deepEqual(captured, {
    userId: '77',
    payload: Object.freeze({
      bio: 'Updated cardiology care',
      consultationFee: '950.00',
      practiceLocation: 'Addis Ababa',
      clinicName: 'Care Clinic North',
      languages: Object.freeze(['English', 'Amharic', 'Oromo']),
    }),
  })
  assert.equal('approvalStatus' in result, false)
  assert.equal('submittedAt' in result, false)
})

test('Doctor data repository ordinary update uses a parameterized query and never touches approval/specialty/Qualifications fields', async () => {
  const calls = []
  const repository = createDoctorDataRepository({
    pool: {
      async query(sql, values) {
        calls.push({ sql, values })
        return {
          rows: [{
            profile_id: '501',
            bio: 'Updated',
            consultation_fee: '950.00',
            practice_location: 'Addis Ababa',
            clinic_name: 'Care Clinic North',
            languages: ['English'],
          }],
        }
      },
      async connect() { throw new Error('ordinary update must not open a transaction') },
    },
  })

  const result = await repository.updateOrdinaryProfile('9223372036854775807', {
    bio: 'Updated',
    consultationFee: '950.00',
    practiceLocation: 'Addis Ababa',
    clinicName: 'Care Clinic North',
    languages: ['English'],
  })

  assert.equal(result.profile_id, '501')
  assert.deepEqual(calls[0].values, ['9223372036854775807', 'Updated', '950.00', 'Addis Ababa', 'Care Clinic North', ['English']])
  assert.match(calls[0].sql, /UPDATE doctor_profiles AS dp/)
  assert.match(calls[0].sql, /SET bio = \$2,/)
  assert.match(calls[0].sql, /consultation_fee = \$3,/)
  assert.match(calls[0].sql, /practice_location = \$4,/)
  assert.match(calls[0].sql, /clinic_name = \$5,/)
  assert.match(calls[0].sql, /languages = \$6::text\[\],/)
  assert.match(calls[0].sql, /updated_at = now\(\)/)
  assert.match(calls[0].sql, /u\.role = 'doctor'/)
  assert.match(calls[0].sql, /u\.status = 'active'/)
  assert.match(calls[0].sql, /u\.email_verified_at IS NOT NULL/)
  assert.doesNotMatch(calls[0].sql, /approval_status/)
  assert.doesNotMatch(calls[0].sql, /approval_notes/)
  assert.doesNotMatch(calls[0].sql, /approved_at/)
  assert.doesNotMatch(calls[0].sql, /approved_by_user_id/)
  assert.doesNotMatch(calls[0].sql, /submitted_at/)
  assert.doesNotMatch(calls[0].sql, /directory_status/)
  assert.doesNotMatch(calls[0].sql, /doctor_specialties/)
  assert.doesNotMatch(calls[0].sql, /\btitle\b/)
  assert.doesNotMatch(calls[0].sql, /years_of_experience/)
  assert.doesNotMatch(calls[0].sql, /\bqualifications\b/)
  assert.doesNotMatch(calls[0].sql, /education_history/)
  assert.doesNotMatch(calls[0].sql, /FOR UPDATE/)
  assert.doesNotMatch(calls[0].sql, /\b(INSERT|DELETE)\b/i)
})

test('PUT /api/doctor/professional-profile requires session, role, and a valid CSRF token', async () => {
  for (const role of ['patient', 'admin', 'super_admin']) {
    const { app, updates } = createHarness({ role })
    await withApp(app, async baseUrl => {
      const noSession = await fetch(`${baseUrl}/api/doctor/professional-profile`, {
        method: 'PUT',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(validSubmission()),
      })
      assert.equal(noSession.status, 401)

      const forbidden = await fetch(`${baseUrl}/api/doctor/professional-profile`, {
        method: 'PUT',
        headers: {
          cookie: 'carepoint_session=valid-session',
          'x-csrf-token': 'valid-csrf',
          'content-type': 'application/json',
        },
        body: JSON.stringify(validSubmission()),
      })
      assert.equal(forbidden.status, 403)
    })
    assert.deepEqual(updates, [])
  }

  const { app, updates } = createHarness({ csrfValid: false })
  await withApp(app, async baseUrl => {
    const noCsrf = await fetch(`${baseUrl}/api/doctor/professional-profile`, {
      method: 'PUT',
      headers: {
        cookie: 'carepoint_session=valid-session',
        'content-type': 'application/json',
      },
      body: JSON.stringify(validSubmission()),
    })
    assert.equal(noCsrf.status, 403)
  })
  assert.deepEqual(updates, [])
})

test('PUT /api/doctor/professional-profile saves ordinary fields only and returns a non-approval-changing result', async () => {
  const { app, updates } = createHarness()
  await withApp(app, async baseUrl => {
    const response = await fetch(`${baseUrl}/api/doctor/professional-profile`, {
      method: 'PUT',
      headers: {
        cookie: 'carepoint_session=valid-session',
        'x-csrf-token': 'valid-csrf',
        'content-type': 'application/json',
      },
      body: JSON.stringify(validSubmission()),
    })
    assert.equal(response.status, 200)
    const body = await response.json()
    assert.equal(body.status, 'saved')
    assert.deepEqual(body.profile, {
      bio: 'Updated cardiology care',
      consultationFee: '950.00',
      practiceLocation: 'Addis Ababa',
      clinicName: 'Care Clinic North',
      languages: ['English', 'Amharic', 'Oromo'],
    })
    assert.equal('approvalStatus' in body, false)
    assert.equal('submittedAt' in body, false)
  })

  assert.deepEqual(updates, [{
    id: '77',
    payload: {
      bio: 'Updated cardiology care',
      consultationFee: '950.00',
      practiceLocation: 'Addis Ababa',
      clinicName: 'Care Clinic North',
      languages: ['English', 'Amharic', 'Oromo'],
    },
  }])
})

test('PUT /api/doctor/professional-profile rejects Qualifications-owned and privileged fields with safe 400 responses', async () => {
  const forbiddenPayloads = [
    { approvalStatus: 'approved' },
    { approvalNotes: 'note' },
    { approvedAt: '2032-01-01T00:00:00Z' },
    { approvedByUserId: '1' },
    { directoryStatus: 'available' },
    { title: 'Dr.' },
    { yearsOfExperience: 8 },
    { qualifications: 'MD' },
    { educationHistory: 'School' },
    { specialties: [{ id: 12, isPrimary: true }] },
    { submittedAt: '2033-01-01T00:00:00Z' },
  ]

  for (const extra of forbiddenPayloads) {
    const { app, updates } = createHarness()
    await withApp(app, async baseUrl => {
      const response = await fetch(`${baseUrl}/api/doctor/professional-profile`, {
        method: 'PUT',
        headers: {
          cookie: 'carepoint_session=valid-session',
          'x-csrf-token': 'valid-csrf',
          'content-type': 'application/json',
        },
        body: JSON.stringify({ ...validSubmission(), ...extra }),
      })
      assert.equal(response.status, 400, `expected 400 for ${Object.keys(extra).join(',')}`)
      assert.equal((await response.json()).error, 'Provide a valid professional profile.')
    })
    assert.deepEqual(updates, [], `repository must not be called for ${Object.keys(extra).join(',')}`)
  }
})

test('PUT /api/doctor/professional-profile maps service errors to safe statuses', async () => {
  const invalid = createHarness({ updateError: new DoctorProfessionalProfileInputError() })
  await withApp(invalid.app, async baseUrl => {
    const response = await fetch(`${baseUrl}/api/doctor/professional-profile`, {
      method: 'PUT',
      headers: {
        cookie: 'carepoint_session=valid-session',
        'x-csrf-token': 'valid-csrf',
        'content-type': 'application/json',
      },
      body: JSON.stringify(validSubmission()),
    })
    assert.equal(response.status, 400)
    assert.equal((await response.json()).error, 'Provide a valid professional profile.')
  })

  const missing = createHarness({ updateResult: null })
  await withApp(missing.app, async baseUrl => {
    const response = await fetch(`${baseUrl}/api/doctor/professional-profile`, {
      method: 'PUT',
      headers: {
        cookie: 'carepoint_session=valid-session',
        'x-csrf-token': 'valid-csrf',
        'content-type': 'application/json',
      },
      body: JSON.stringify(validSubmission()),
    })
    assert.equal(response.status, 404)
  })
})

test('PUT /api/doctor/professional-profile is rate limited per client', async () => {
  const rateLimiters = createDoctorDataRateLimiters({
    policies: { profileSubmission: { windowMs: 60_000, ipLimit: 2, emailLimit: null } },
  })
  const { app } = createHarness({ rateLimiters })

  await withApp(app, async baseUrl => {
    const send = () => fetch(`${baseUrl}/api/doctor/professional-profile`, {
      method: 'PUT',
      headers: {
        cookie: 'carepoint_session=valid-session',
        'x-csrf-token': 'valid-csrf',
        'content-type': 'application/json',
      },
      body: JSON.stringify(validSubmission()),
    })

    assert.equal((await send()).status, 200)
    assert.equal((await send()).status, 200)
    const limited = await send()
    assert.equal(limited.status, 429)
    assert.ok(Number(limited.headers.get('retry-after')) >= 1)
  })
})
