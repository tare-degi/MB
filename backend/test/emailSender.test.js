import test from 'node:test'
import assert from 'node:assert/strict'
import { createEmailSender } from '../src/auth/emailSender.js'

test('delivers a validated message through an injected sender', async () => {
  const messages = []
  const sender = createEmailSender({ send: async (message) => {
    messages.push(message)
    return { accepted: true }
  } })
  const result = await sender.sendEmail({
    to: 'person@example.test', subject: 'Verify your email',
    text: 'Use the code in this message.', html: '<p>Use the code in this message.</p>',
  })
  assert.deepEqual(result, { accepted: true })
  assert.deepEqual(messages, [{
    to: 'person@example.test', subject: 'Verify your email',
    text: 'Use the code in this message.', html: '<p>Use the code in this message.</p>',
  }])
})

test('rejects missing or invalid recipient, subject, and message before delivery', async () => {
  let calls = 0
  const sender = createEmailSender({ send: async () => { calls += 1 } })
  const invalidMessages = [
    {},
    { to: '', subject: 'Subject', text: 'Body' },
    { to: 'not-an-email', subject: 'Subject', text: 'Body' },
    { to: 'person@example.test\r\nBcc:x@example.test', subject: 'Subject', text: 'Body' },
    { to: 'person@example.test', subject: '', text: 'Body' },
    { to: 'person@example.test', subject: 'Subject\nInjected', text: 'Body' },
    { to: 'person@example.test', subject: 'Subject' },
    { to: 'person@example.test', subject: 'Subject', text: ' ', html: '' },
    { to: 'person@example.test', subject: 'Subject', text: 123 },
  ]
  for (const message of invalidMessages) {
    await assert.rejects(sender.sendEmail(message))
  }
  assert.equal(calls, 0)
})

test('propagates delivery failures to the caller', async () => {
  const failure = new Error('delivery failed')
  const sender = createEmailSender({ send: async () => { throw failure } })
  await assert.rejects(sender.sendEmail({
    to: 'person@example.test', subject: 'Notice', text: 'Message body.',
  }), failure)
})

test('requires an injected delivery function', () => {
  assert.throws(() => createEmailSender(), /injected email delivery function/)
})
