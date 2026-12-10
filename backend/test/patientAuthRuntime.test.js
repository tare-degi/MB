import test from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import createApp from '../src/app.js'
import { createPatientAuthRuntime } from '../src/auth/patientAuthRuntime.js'

const env = {
  SMTP_HOST: 'smtp.gmail.com',
  SMTP_PORT: '465',
  SMTP_SECURE: 'true',
  SMTP_USER: 'carepoint@example.test',
  SMTP_APP_PASSWORD: 'test-only-password',
  AUTH_OTP_HMAC_SECRET: Buffer.alloc(32, 7).toString('base64'),
  AUTH_OTP_HMAC_KEY_VERSION: '1',
  OFFER_MSG_CURRENT_KEY_VERSION: '1',
  OFFER_MSG_KEY_1: 'aa'.repeat(32),
}

async function withApp(app, callback) {
  const server = createServer(app)
  await new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', resolve)
  })
  try {
    await callback(`http://127.0.0.1:${server.address().port}`)
  } finally {
    await new Promise((resolve, reject) => server.close((error) => error ? reject(error) : resolve()))
  }
}

test('composes the registration service and injects it into the app without real delivery', async () => {
  const pool = {
    async query() { throw new Error('database should not be queried in this route test') },
    async connect() { throw new Error('database should not be connected in this route test') },
  }
  let smtpOptions
  let sendCalls = 0
  const runtime = createPatientAuthRuntime({
    pool,
    env,
    transportFactory(options) {
      smtpOptions = options
      return { async sendMail() { sendCalls += 1 }, close() {} }
    },
  })
  const app = createApp({
    pool,
    patientRegistrationService: runtime.patientRegistrationService,
    patientAuthService: runtime.patientAuthService,
    passwordResetService: runtime.passwordResetService,
    patientDataService: runtime.patientDataService,
    authMiddleware: runtime.authMiddleware,
    adminInvitationService: runtime.adminInvitationService,
    adminInvitationAcceptanceService: runtime.adminInvitationAcceptanceService,
    doctorInvitationService: runtime.doctorInvitationService,
    adminAccountService: runtime.adminAccountService,
  })

  try {
    await withApp(app, async (baseUrl) => {
      const response = await fetch(`${baseUrl}/api/auth/register`, {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ email: 'invalid-address', fullName: 'Test Patient', password: 'StrongPass9!' }),
      })
      assert.equal(response.status, 400)
      const invitationResponse = await fetch(`${baseUrl}/api/admin/invitations/validate`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ token: '!!!!!!!!!!!!!!!!!!!!!!' }),
      })
      assert.equal(invitationResponse.status, 200)
      assert.deepEqual(await invitationResponse.json(), { valid: false, status: 'invalid' })
    })
    assert.equal(typeof runtime.patientRegistrationService.registerPatient, 'function')
    assert.equal(typeof runtime.patientRegistrationService.verifyEmail, 'function')
    assert.equal(typeof runtime.patientDataService.getProfile, 'function')
    assert.equal(typeof runtime.patientAdminService.listPatients, 'function')
    assert.equal(typeof runtime.passwordResetService.requestReset, 'function')
    assert.equal(typeof runtime.passwordResetService.resetPassword, 'function')
    assert.equal(typeof runtime.adminInvitationService.createInvitation, 'function')
    assert.equal(typeof runtime.adminInvitationAcceptanceService.acceptInvitation, 'function')
    assert.equal(typeof runtime.doctorInvitationService.createInvitation, 'function')
    assert.equal(typeof runtime.adminAccountService.listAccounts, 'function')
    assert.equal(typeof runtime.doctorDataService.getOwnProfile, 'function')
    assert.equal(typeof runtime.doctorDataService.updateOrdinaryProfile, 'function')
    assert.equal(smtpOptions.host, 'smtp.gmail.com')
    assert.equal(sendCalls, 0)
  } finally {
    runtime.close()
  }
})

test('fails composition when SMTP configuration is incomplete', () => {
  const pool = { async query() {}, async connect() {} }
  const incompleteEnv = { ...env }
  delete incompleteEnv.SMTP_APP_PASSWORD
  assert.throws(() => createPatientAuthRuntime({ pool, env: incompleteEnv }), /SMTP_APP_PASSWORD/)
})
