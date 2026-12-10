import test from 'node:test'
import assert from 'node:assert/strict'
import { createOtpKeyring } from '../src/auth/otp.js'
import {
  createPatientRegistrationService,
  VerificationEmailDeliveryError,
} from '../src/auth/patientRegistrationService.js'

const fixedNow = new Date('2031-04-05T10:20:30.000Z')
const genericResponse = {
  message: 'If this address can be registered, Carepoint will send verification instructions.',
}

function createHarness({ existingUser = null, failProfile = false, failCodeInsert = false, emailError = null, maxAttempts = 2, emailResult = null } = {}) {
  const state = {
    trace: [], users: [], profiles: [], codes: [], audits: [], messages: [],
    existingUser, failProfile, failCodeInsert, emailError, emailResult, client: null, now: new Date(fixedNow),
  }
  const client = {
    async query(sql) {
      state.trace.push(sql)
      if (sql === 'BEGIN') {
        state.inTransaction = true
        state.snapshot = {
          users: state.users.map((item) => ({ ...item })),
          profiles: state.profiles.map((item) => ({ ...item })),
          codes: state.codes.map((item) => ({ ...item })),
          audits: state.audits.map((item) => ({ ...item })),
        }
      }
      if (sql === 'COMMIT') state.inTransaction = false
      if (sql === 'ROLLBACK') {
        state.inTransaction = false
        state.users.splice(0, state.users.length, ...state.snapshot.users)
        state.profiles.splice(0, state.profiles.length, ...state.snapshot.profiles)
        state.codes.splice(0, state.codes.length, ...state.snapshot.codes)
        state.audits.splice(0, state.audits.length, ...state.snapshot.audits)
      }
      return { rows: [] }
    },
    release() { state.trace.push('RELEASE') },
  }
  state.client = client
  const pool = { async connect() { state.trace.push('CONNECT'); return client } }
  const repository = {
    async findUserByEmail(email, { queryable } = {}) {
      assert.equal(queryable, client)
      return state.users.find((user) => user.email === email) ?? state.existingUser
    },
    async insertUser(user, { queryable } = {}) {
      assert.equal(queryable, client)
      const inserted = { id: String(state.users.length + 100), ...user, email_verified_at: null }
      state.users.push(inserted)
      return inserted
    },
    async insertPatientProfile(profile, { queryable } = {}) {
      assert.equal(queryable, client)
      if (state.failProfile) throw new Error('profile insert failed')
      state.profiles.push(profile)
      return { id: '900', user_id: profile.userId }
    },
    async insertVerificationCode(record, { queryable } = {}) {
      assert.equal(queryable, client)
      if (state.failCodeInsert) throw new Error('verification code insert failed')
      const inserted = {
        id: String(state.codes.length + 500),
        user_id: String(record.userId),
        ...record,
        code_hmac: record.codeHmac,
        hmac_key_version: record.hmacKeyVersion,
        expires_at: record.expiresAt,
        attempts: 0,
        consumed_at: null,
        challenge_hash: null,
        created_at: new Date(state.now),
      }
      state.codes.push(inserted)
      return inserted
    },
    async findVerificationCodes({ userId, purpose, destination }, { queryable, forUpdate } = {}) {
      assert.equal(queryable, client)
      assert.equal(forUpdate, true)
      return state.codes.filter((record) => record.user_id === String(userId)
        && record.purpose === purpose && record.destination === destination)
        .sort((left, right) => right.created_at.getTime() - left.created_at.getTime() || Number(right.id) - Number(left.id))
    },
    async incrementVerificationCodeAttempts(codeId, { queryable } = {}) {
      assert.equal(queryable, client)
      const record = state.codes.find((entry) => entry.id === String(codeId))
      if (!record || record.consumed_at) return null
      record.attempts += 1
      return { id: record.id, attempts: record.attempts }
    },
    async consumeVerificationCode(codeId, consumedAt, { queryable } = {}) {
      assert.equal(queryable, client)
      const record = state.codes.find((entry) => entry.id === String(codeId))
      if (!record || record.consumed_at) return null
      record.consumed_at = consumedAt
      return { id: record.id, consumed_at: consumedAt }
    },
    async setEmailVerifiedAt(userId, verifiedAt, { queryable } = {}) {
      assert.equal(queryable, client)
      const user = state.users.find((entry) => entry.id === String(userId)) ?? state.existingUser
      if (!user) return null
      user.email_verified_at = verifiedAt
      return { id: String(userId), email_verified_at: verifiedAt }
    },
  }
  const emailSender = {
    async sendEmail(message) {
      state.trace.push('SEND_EMAIL')
      assert.equal(state.inTransaction, false, 'email must be sent only after commit')
      state.messages.push(message)
      if (state.emailError) throw state.emailError
      return state.emailResult ?? { accepted: true }
    },
  }
  const auditService = {
    async record(event, { queryable } = {}) {
      assert.equal(queryable, client)
      state.audits.push(event)
      return event
    },
  }
  const service = createPatientRegistrationService({
    pool,
    repository,
    emailSender,
    auditService,
    otpKeyring: createOtpKeyring({ currentVersion: 3, currentSecret: Buffer.alloc(32, 7) }),
    otpLength: 6,
    verificationTtlMs: 10 * 60 * 1000,
    maxVerificationAttempts: maxAttempts,
    passwordHasher: async (password) => {
      state.hashedPassword = password
      return '$argon2id$' + 'h'.repeat(64)
    },
    now: () => new Date(state.now),
  })
  return { service, state }
}

const validRegistration = {
  fullName: 'Ada Lovelace Byron',
  email: '  ADA@example.test ',
  password: 'StrongPass9!',
  role: 'super_admin',
  gender: 'female',
  dateOfBirth: '1815-12-10',
  address: '1 Analytical Engine Way',
}

function codeFrom(message) {
  return message.text.match(/(?:code is|\n\n)(\d{6})/)[1]
}

test('registers a patient atomically, ignores client role, and sends email after commit', async () => {
  const { service, state } = createHarness()
  const result = await service.registerPatient(validRegistration)
  assert.deepEqual(result, genericResponse)
  assert.equal(state.users.length, 1)
  assert.equal(state.users[0].role, 'patient')
  assert.equal(state.users[0].email, 'ada@example.test')
  assert.equal(state.users[0].passwordHash.length >= 60, true)
  assert.equal('password' in state.users[0], false)
  assert.equal(state.profiles.length, 1)
  assert.deepEqual(state.profiles[0], {
    userId: '100', dateOfBirth: '1815-12-10', gender: 'female', address: '1 Analytical Engine Way',
  })
  assert.equal(state.codes.length, 1)
  assert.equal(state.codes[0].purpose, 'email_verification')
  assert.equal(state.codes[0].channel, 'email')
  assert.equal(state.codes[0].destination, 'ada@example.test')
  assert.equal(state.codes[0].code_hmac.length, 32)
  assert.equal('code' in state.codes[0], false)
  assert.ok(state.trace.indexOf('COMMIT') < state.trace.indexOf('SEND_EMAIL'))
  assert.equal(state.audits[0].eventType, 'registration_succeeded')
  assert.deepEqual(state.audits[0].metadata, { role: 'patient', channel: 'email' })
  assert.equal(state.messages[0].to, 'ada@example.test')
  assert.match(state.messages[0].text, /\d{6}/)
})

test('rejects invalid email, name, password, and profile values before persistence', async (t) => {
  const badInputs = [
    { ...validRegistration, email: 'not-an-email' },
    { ...validRegistration, fullName: 'Ada' },
    { ...validRegistration, password: 'weak' },
    { ...validRegistration, gender: 'other' },
    { ...validRegistration, dateOfBirth: '2032-01-01' },
  ]
  for (const [index, input] of badInputs.entries()) {
    await t.test(`invalid input ${index + 1}`, async () => {
      const { service, state } = createHarness()
      await assert.rejects(service.registerPatient(input))
      assert.equal(state.users.length, 0)
      assert.equal(state.messages.length, 0)
      assert.equal(state.trace.includes('CONNECT'), false)
    })
  }
})

test('duplicate email returns the same generic response without creating or sending', async () => {
  const existingUser = { id: '77', email: 'ada@example.test', email_verified_at: null }
  const { service, state } = createHarness({ existingUser })
  const result = await service.registerPatient(validRegistration)
  assert.deepEqual(result, genericResponse)
  assert.equal(state.users.length, 0)
  assert.equal(state.profiles.length, 0)
  assert.equal(state.codes.length, 0)
  assert.equal(state.messages.length, 0)
  assert.equal(state.audits[0].eventType, 'registration_failed')
})

test('resend invalidates the previous code and sends a fresh code after commit', async () => {
  const { service, state } = createHarness()
  await service.registerPatient(validRegistration)
  state.now = new Date(state.now.getTime() + 60_001)

  assert.deepEqual(await service.resendVerification({ email: 'ADA@example.test' }), genericResponse)
  assert.equal(state.codes.length, 2)
  assert.ok(state.codes[0].consumed_at instanceof Date)
  assert.equal(state.codes[1].consumed_at, null)
  const newCode = codeFrom(state.messages[1])
  assert.match(newCode, /^\d{6}$/)
  assert.equal(state.codes[1].code_hmac.length, 32)
  assert.equal('code' in state.codes[1], false)
  assert.ok(state.trace.lastIndexOf('COMMIT') < state.trace.lastIndexOf('SEND_EMAIL'))
  assert.equal(state.audits.at(-1).eventType, 'email_verification_resent')
})

test('resend returns the same generic response for verified and unknown emails', async () => {
  const existingHarness = createHarness()
  await existingHarness.service.registerPatient(validRegistration)
  const originalCode = codeFrom(existingHarness.state.messages[0])
  assert.equal(await existingHarness.service.verifyEmail({ email: 'ada@example.test', code: originalCode }), true)
  const existingResult = await existingHarness.service.resendVerification({ email: 'ada@example.test' })
  assert.deepEqual(existingResult, genericResponse)
  assert.equal(existingHarness.state.messages.length, 1)
  assert.equal(existingHarness.state.codes.length, 1)

  const unknownHarness = createHarness()
  const unknownResult = await unknownHarness.service.resendVerification({ email: 'missing@example.test' })
  assert.deepEqual(unknownResult, genericResponse)
  assert.equal(unknownHarness.state.messages.length, 0)
})

test('ineligible resend logs one static event without creating an OTP or email', async () => {
  const { service, state } = createHarness()
  const logs = []
  const originalError = console.error
  console.error = (...parts) => logs.push(parts)
  try {
    const result = await service.resendVerification({ email: 'missing@example.test' })
    assert.deepEqual(result, genericResponse)
  } finally {
    console.error = originalError
  }

  assert.equal(state.messages.length, 0)
  assert.equal(state.codes.length, 0)
  assert.deepEqual(logs, [[
    'patient_verification_resend_not_eligible',
    { event: 'patient_verification_resend_not_eligible' },
  ]])
  assert.equal(JSON.stringify(logs).includes('missing@example.test'), false)
})

test('resending after expiry supersedes the expired code and the replacement verifies', async () => {
  const { service, state } = createHarness()
  await service.registerPatient(validRegistration)
  const expiredCode = codeFrom(state.messages[0])
  state.codes[0].expires_at = new Date(state.now.getTime() - 1)
  state.now = new Date(state.now.getTime() + 60_001)

  await service.resendVerification({ email: 'ada@example.test' })
  assert.ok(state.codes[0].consumed_at instanceof Date)
  assert.equal(await service.verifyEmail({ email: 'ada@example.test', code: expiredCode }), false)
  assert.equal(await service.verifyEmail({ email: 'ada@example.test', code: codeFrom(state.messages[1]) }), true)
})

test('resend delivery failure is generic after commit and leaves the old code invalidated', async () => {
  const { service, state } = createHarness()
  await service.registerPatient(validRegistration)
  state.now = new Date(state.now.getTime() + 60_001)
  state.emailError = new Error('SMTP response contains sensitive details')
  const errorCalls = []
  const originalError = console.error
  console.error = (...parts) => errorCalls.push(parts)
  try {
    await assert.rejects(service.resendVerification({ email: 'ada@example.test' }), (error) => {
      assert.ok(error instanceof VerificationEmailDeliveryError)
      assert.doesNotMatch(error.message, /SMTP response|sensitive details/)
      return true
    })
  } finally {
    console.error = originalError
  }
  assert.equal(errorCalls.length, 1)
  assert.equal(errorCalls[0][0], 'patient_verification_email_delivery_failed')
  assert.deepEqual(errorCalls[0][1], { event: 'patient_verification_email_delivery_failed' })
  const signature = JSON.stringify(errorCalls)
  assert.equal(signature.includes('ada@example.test'), false)
  assert.equal(signature.includes('sensitive'), false)
  assert.equal(state.codes.length, 2)
  assert.ok(state.codes[0].consumed_at instanceof Date)
  assert.equal(state.codes[1].consumed_at, null)
  assert.ok(state.trace.lastIndexOf('COMMIT') < state.trace.lastIndexOf('SEND_EMAIL'))
})

test('successful verification email send logs only a static ok event', async () => {
  const { service } = createHarness()
  const logCalls = []
  const originalLog = console.log
  console.log = (...parts) => logCalls.push(parts)
  try {
    const result = await service.registerPatient(validRegistration)
    assert.deepEqual(result, genericResponse)
  } finally {
    console.log = originalLog
  }
  assert.equal(logCalls.length, 1)
  assert.equal(logCalls[0][0], 'patient_verification_email_delivery_ok')
  assert.deepEqual(logCalls[0][1], { event: 'patient_verification_email_delivery_ok' })
})

test('failed resend transaction rolls back prior-code invalidation', async () => {
  const { service, state } = createHarness()
  await service.registerPatient(validRegistration)
  const originalExpiry = state.codes[0].expires_at
  state.now = new Date(state.now.getTime() + 60_001)
  state.failCodeInsert = true
  await assert.rejects(service.resendVerification({ email: 'ada@example.test' }), /verification code insert failed/)
  assert.equal(state.codes.length, 1)
  assert.equal(state.codes[0].consumed_at, null)
  assert.equal(state.codes[0].expires_at, originalExpiry)
  assert.equal(state.messages.length, 1)
})

test('profile failure rolls back all registration writes and does not send email', async () => {
  const { service, state } = createHarness({ failProfile: true })
  await assert.rejects(service.registerPatient(validRegistration), /profile insert failed/)
  assert.equal(state.trace.at(-2), 'ROLLBACK')
  assert.equal(state.messages.length, 0)
  assert.equal(state.codes.length, 0)
  assert.equal(state.audits.length, 0)
})

test('email delivery failure is visible internally after commit without exposing provider details', async () => {
  const { service, state } = createHarness({ emailError: new Error('secret provider payload with OTP') })
  const errorCalls = []
  const originalError = console.error
  console.error = (...parts) => errorCalls.push(parts)
  try {
    await assert.rejects(service.registerPatient(validRegistration), (error) => {
      assert.ok(error instanceof VerificationEmailDeliveryError)
      assert.doesNotMatch(error.message, /secret provider payload|OTP/)
      return true
    })
  } finally {
    console.error = originalError
  }
  assert.equal(errorCalls.length, 1)
  assert.equal(errorCalls[0][0], 'patient_verification_email_delivery_failed')
  assert.deepEqual(errorCalls[0][1], { event: 'patient_verification_email_delivery_failed' })
  const signature = JSON.stringify(errorCalls)
  assert.equal(signature.includes('ada@example.test'), false)
  assert.equal(signature.includes('secret'), false)
  assert.equal(state.users.length, 1)
  assert.ok(state.trace.indexOf('COMMIT') < state.trace.indexOf('SEND_EMAIL'))
  assert.equal(state.users[0].email_verified_at, null)
})

test('valid email code is consumed and verification is marked atomically without creating a session', async () => {
  const { service, state } = createHarness()
  await service.registerPatient(validRegistration)
  const code = codeFrom(state.messages[0])
  assert.equal(await service.verifyEmail({ email: 'ADA@example.test', code }), true)
  assert.ok(state.codes[0].consumed_at instanceof Date)
  assert.ok(state.users[0].email_verified_at instanceof Date)
  assert.equal(state.trace.filter((entry) => entry === 'BEGIN').length, 2)
  assert.equal(state.audits.at(-1).eventType, 'email_verification_succeeded')
  assert.equal(state.users.some((user) => Object.hasOwn(user, 'session')), false)
})

test('invalid code increments attempts and is rejected after the configured maximum', async () => {
  const { service, state } = createHarness({ maxAttempts: 2 })
  await service.registerPatient(validRegistration)
  assert.equal(await service.verifyEmail({ email: 'ada@example.test', code: '000000' }), false)
  assert.equal(state.codes[0].attempts, 1)
  assert.equal(await service.verifyEmail({ email: 'ada@example.test', code: '111111' }), false)
  assert.equal(state.codes[0].attempts, 2)
  assert.equal(await service.verifyEmail({ email: 'ada@example.test', code: codeFrom(state.messages[0]) }), false)
  assert.equal(state.codes[0].attempts, 2)
  assert.equal(state.users[0].email_verified_at, null)
})

test('expired and reused email codes are rejected without another attempt increment', async () => {
  const expiredHarness = createHarness()
  await expiredHarness.service.registerPatient(validRegistration)
  expiredHarness.state.codes[0].expires_at = new Date(fixedNow.getTime() - 1_000)
  assert.equal(await expiredHarness.service.verifyEmail({
    email: 'ada@example.test', code: codeFrom(expiredHarness.state.messages[0]),
  }), false)
  assert.equal(expiredHarness.state.codes[0].attempts, 0)
  assert.equal(expiredHarness.state.users[0].email_verified_at, null)

  const reusedHarness = createHarness()
  await reusedHarness.service.registerPatient(validRegistration)
  const code = codeFrom(reusedHarness.state.messages[0])
  assert.equal(await reusedHarness.service.verifyEmail({ email: 'ada@example.test', code }), true)
  assert.equal(await reusedHarness.service.verifyEmail({ email: 'ada@example.test', code }), false)
  assert.equal(reusedHarness.state.audits.at(-1).eventType, 'email_verification_failed')
})

test('unknown email and malformed code fail generically without revealing account state', async () => {
  const { service, state } = createHarness()
  assert.equal(await service.verifyEmail({ email: 'missing@example.test', code: '123456' }), false)
  await service.registerPatient(validRegistration)
  assert.equal(await service.verifyEmail({ email: 'ada@example.test', code: 'not-a-code' }), false)
  assert.equal(state.codes[0].attempts, 1)
})

test('detailed verification results distinguish expiration and exhausted attempts', async () => {
  const expiredHarness = createHarness()
  await expiredHarness.service.registerPatient(validRegistration)
  expiredHarness.state.codes[0].expires_at = new Date(fixedNow.getTime() - 1_000)
  const expired = await expiredHarness.service.verifyEmailResult({
    email: 'ada@example.test', code: codeFrom(expiredHarness.state.messages[0]),
  })
  assert.deepEqual(expired, { status: 'expired' })

  const attemptsHarness = createHarness({ maxAttempts: 1 })
  await attemptsHarness.service.registerPatient(validRegistration)
  const attempts = await attemptsHarness.service.verifyEmailResult({ email: 'ada@example.test', code: '000000' })
  assert.deepEqual(attempts, { status: 'attempt_limit' })
})

test('doctor verification recovery allows unverified doctor to receive and verify OTP', async () => {
  const doctorUser = { id: '42', email: 'doctor@example.test', role: 'doctor', status: 'active', email_verified_at: null }
  const { service, state } = createHarness({ existingUser: doctorUser })

  const resendResult = await service.resendVerification({ email: 'doctor@example.test' })
  assert.deepEqual(resendResult, genericResponse)
  assert.equal(state.codes.length, 1)
  assert.equal(state.codes[0].purpose, 'email_verification')
  assert.equal(state.codes[0].destination, 'doctor@example.test')
  assert.equal(state.messages.length, 1)
  assert.equal(state.users.length, 0, 'must not create a new user')

  const code = codeFrom(state.messages[0])
  const verifyResult = await service.verifyEmailResult({ email: 'doctor@example.test', code })
  assert.deepEqual(verifyResult, { status: 'verified' })
  assert.ok(state.codes[0].consumed_at instanceof Date)
  assert.ok(doctorUser.email_verified_at instanceof Date)
  assert.equal(state.audits.at(-1).eventType, 'email_verification_succeeded')
})

test('doctor verification recovery rejects invalid, expired, or consumed codes', async () => {
  const doctorUser = { id: '43', email: 'doctor2@example.test', role: 'doctor', status: 'active', email_verified_at: null }
  const { service, state } = createHarness({ existingUser: doctorUser, maxAttempts: 3 })

  await service.resendVerification({ email: 'doctor2@example.test' })
  const validCode = codeFrom(state.messages[0])

  // Wrong code
  const wrongResult = await service.verifyEmailResult({ email: 'doctor2@example.test', code: '000000' })
  assert.deepEqual(wrongResult, { status: 'invalid' })
  assert.equal(state.codes[0].attempts, 1)
  assert.equal(doctorUser.email_verified_at, null)

  // Expired code
  state.codes[0].expires_at = new Date(state.now.getTime() - 1000)
  const expiredResult = await service.verifyEmailResult({ email: 'doctor2@example.test', code: validCode })
  assert.deepEqual(expiredResult, { status: 'expired' })

  // Fresh resend
  state.now = new Date(state.now.getTime() + 60_001)
  await service.resendVerification({ email: 'doctor2@example.test' })
  const freshCode = codeFrom(state.messages[1])

  // Successful verification
  const successResult = await service.verifyEmailResult({ email: 'doctor2@example.test', code: freshCode })
  assert.deepEqual(successResult, { status: 'verified' })
  assert.ok(doctorUser.email_verified_at instanceof Date)

  // Replay consumed code on already-verified user
  const replayResult = await service.verifyEmailResult({ email: 'doctor2@example.test', code: freshCode })
  assert.deepEqual(replayResult, { status: 'already_verified' })
})

test('explicit SMTP recipient rejection throws VerificationEmailDeliveryError and logs failure', async () => {
  const { service, state } = createHarness({
    emailResult: { accepted: [], rejected: ['ada@example.test'], response: '550 5.1.1 User unknown' },
  })
  const errorCalls = []
  const originalError = console.error
  console.error = (...parts) => errorCalls.push(parts)
  try {
    await assert.rejects(service.registerPatient(validRegistration), (error) => {
      assert.ok(error instanceof VerificationEmailDeliveryError)
      assert.equal(error.reason, 'smtp_rejected_recipient')
      return true
    })
  } finally {
    console.error = originalError
  }
  assert.equal(errorCalls.length, 1)
  assert.equal(errorCalls[0][0], 'patient_verification_email_delivery_failed')
  assert.deepEqual(errorCalls[0][1], { event: 'patient_verification_email_delivery_failed' })
  assert.equal(state.users.length, 1)
  assert.equal(state.codes.length, 1)
})

test('explicit SMTP recipient non-acceptance throws VerificationEmailDeliveryError and logs failure', async () => {
  const { service, state } = createHarness({
    emailResult: { accepted: ['someoneelse@example.test'], rejected: [] },
  })
  const errorCalls = []
  const originalError = console.error
  console.error = (...parts) => errorCalls.push(parts)
  try {
    await assert.rejects(service.registerPatient(validRegistration), (error) => {
      assert.ok(error instanceof VerificationEmailDeliveryError)
      assert.equal(error.reason, 'smtp_not_accepted')
      return true
    })
  } finally {
    console.error = originalError
  }
  assert.equal(errorCalls.length, 1)
  assert.equal(errorCalls[0][0], 'patient_verification_email_delivery_failed')
  assert.deepEqual(errorCalls[0][1], { event: 'patient_verification_email_delivery_failed' })
})

test('explicit SMTP recipient rejection during resend throws VerificationEmailDeliveryError and logs failure', async () => {
  const { service, state } = createHarness()
  await service.registerPatient(validRegistration)
  state.now = new Date(state.now.getTime() + 60_001)
  state.emailResult = { accepted: [], rejected: ['ada@example.test'] }
  const errorCalls = []
  const originalError = console.error
  console.error = (...parts) => errorCalls.push(parts)
  try {
    await assert.rejects(service.resendVerification({ email: 'ada@example.test' }), (error) => {
      assert.ok(error instanceof VerificationEmailDeliveryError)
      assert.equal(error.reason, 'smtp_rejected_recipient')
      return true
    })
  } finally {
    console.error = originalError
  }
  assert.equal(errorCalls.length, 1)
  assert.equal(errorCalls[0][0], 'patient_verification_email_delivery_failed')
  assert.deepEqual(errorCalls[0][1], { event: 'patient_verification_email_delivery_failed' })
})

test('SMTP submission accepted with array recipient succeeds and logs ok', async () => {
  const { service } = createHarness({
    emailResult: { accepted: ['ada@example.test'], rejected: [], messageId: '<msg-123@example.test>' },
  })
  const logCalls = []
  const originalLog = console.log
  console.log = (...parts) => logCalls.push(parts)
  try {
    const result = await service.registerPatient(validRegistration)
    assert.deepEqual(result, genericResponse)
  } finally {
    console.log = originalLog
  }
  assert.equal(logCalls.length, 1)
  assert.equal(logCalls[0][0], 'patient_verification_email_delivery_ok')
  assert.deepEqual(logCalls[0][1], { event: 'patient_verification_email_delivery_ok' })
})
