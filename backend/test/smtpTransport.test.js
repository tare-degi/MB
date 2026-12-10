import test from 'node:test'
import assert from 'node:assert/strict'
import { createSmtpTransport } from '../src/auth/smtpTransport.js'

const validEnv = Object.freeze({
  SMTP_HOST: 'smtp.gmail.com',
  SMTP_PORT: '465',
  SMTP_SECURE: 'true',
  SMTP_USER: 'carepoint@example.test',
  SMTP_APP_PASSWORD: 'test-only-password',
})

test('validates required SMTP settings without exposing credential values', () => {
  for (const key of Object.keys(validEnv)) {
    const env = { ...validEnv }
    delete env[key]
    assert.throws(() => createSmtpTransport({ env, transportFactory() {} }), (error) => {
      assert.ok(error instanceof TypeError)
      assert.equal(error.message.includes(validEnv.SMTP_APP_PASSWORD), false)
      assert.equal(error.message.includes(validEnv.SMTP_USER), false)
      return true
    })
  }
  assert.throws(() => createSmtpTransport({ env: { ...validEnv, SMTP_PORT: '0' } }), /SMTP_PORT/)
  assert.throws(() => createSmtpTransport({ env: { ...validEnv, SMTP_SECURE: 'false' } }), /SMTP_SECURE/)
})

test('uses secure Gmail SMTP settings and sends through a fake transport', async () => {
  let options
  let sent
  const transport = createSmtpTransport({
    env: validEnv,
    transportFactory(value) {
      options = value
      return { async sendMail(message) { sent = message; return { accepted: ['carepoint@example.test'] } } }
    },
  })

  const result = await transport.send({
    from: 'Unapproved Name <attacker@example.test>',
    to: 'patient@example.test', subject: 'Verify', text: 'Code: 123456',
  })

  assert.deepEqual(options, {
    host: 'smtp.gmail.com', port: 465, secure: true,
    auth: { user: 'carepoint@example.test', pass: 'test-only-password' },
  })
  assert.deepEqual(sent, {
    from: 'CarePoint Support Team <carepoint@example.test>', to: 'patient@example.test', subject: 'Verify', text: 'Code: 123456', replyTo: 'carepointsupport2@gmail.com',
  })
  assert.deepEqual(result, { accepted: ['carepoint@example.test'] })
})

test('propagates transport failures without logging or rewriting the error', async () => {
  const failure = new Error('fake transport failure')
  const transport = createSmtpTransport({
    env: validEnv,
    transportFactory: () => ({ async sendMail() { throw failure } }),
  })
  await assert.rejects(transport.send({ to: 'patient@example.test', subject: 'Verify', text: 'Code: 123456' }), failure)
})

async function settleSelfCheck() {
  await new Promise(resolve => setImmediate(resolve))
}

test('self-check failure logs one safe event without exposing provider details', async () => {
  const errorCalls = []
  const originalError = console.error
  console.error = (...parts) => errorCalls.push(parts)
  try {
    const transport = createSmtpTransport({
      env: validEnv,
      transportFactory: () => ({
        verify: async () => { throw new Error('secret provider detail') },
        async sendMail() {},
      }),
    })
    await settleSelfCheck()
    assert.equal(typeof transport.send, 'function')
  } finally {
    console.error = originalError
  }
  assert.equal(errorCalls.length, 1)
  assert.equal(errorCalls[0][0], 'smtp_transport_verify_failed')
  assert.deepEqual(errorCalls[0][1], { event: 'smtp_transport_verify_failed' })
  const signature = JSON.stringify(errorCalls)
  assert.equal(signature.includes('secret'), false)
})

test('self-check success logs a safe event and a transport without verify() stays silent', async () => {
  const logCalls = []
  const originalLog = console.log
  console.log = (...parts) => logCalls.push(parts)
  try {
    createSmtpTransport({
      env: validEnv,
      transportFactory: () => ({ verify: async () => true, async sendMail() {} }),
    })
    await settleSelfCheck()
    assert.equal(logCalls.length, 1)
    assert.equal(logCalls[0][0], 'smtp_transport_verify_ok')
    assert.deepEqual(logCalls[0][1], { event: 'smtp_transport_verify_ok' })

    logCalls.length = 0
    assert.doesNotThrow(() => createSmtpTransport({
      env: validEnv,
      transportFactory: () => ({ async sendMail() {} }),
    }))
    await settleSelfCheck()
    assert.equal(logCalls.length, 0)
  } finally {
    console.log = originalLog
  }
})

test('closes the injected transport when available', () => {
  let closed = false
  const transport = createSmtpTransport({
    env: validEnv,
    transportFactory: () => ({ async sendMail() {}, close() { closed = true } }),
  })
  transport.close()
  assert.equal(closed, true)
})
