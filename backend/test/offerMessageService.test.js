import test from 'node:test'
import assert from 'node:assert/strict'
import express from 'express'
import { createOfferMessageService, OfferMessageError } from '../src/auth/offerMessageService.js'
import { createOfferMessagesRouter } from '../src/routes/offerMessages.routes.js'
import { createOfferMessageCrypto, loadOfferMessageKeyring } from '../src/auth/offerMessageCrypto.js'

function createFakeAuthMiddleware(user) {
  return {
    authenticate(req, _res, next) {
      req.auth = Object.freeze({ sessionId: 's1', ...user, status: 'active' })
      next()
    },
    requireRole(...roles) {
      const set = new Set(roles)
      return (req, res, next) => {
        if (!set.has(req.auth.role)) return res.status(403).json({ error: 'Access denied.' })
        return next()
      }
    },
  }
}

async function withServer(app, fn) {
  const server = app.listen(0)
  try {
    const { port } = server.address()
    return await fn(`http://127.0.0.1:${port}`)
  } finally {
    await new Promise(resolve => server.close(resolve))
  }
}

test('offerMessageService validates bodies, pagination cursors, draft blocking, and decryption failures', async () => {
  const keyring = loadOfferMessageKeyring({
    OFFER_MSG_CURRENT_KEY_VERSION: '1',
    OFFER_MSG_KEY_1: '33'.repeat(32),
  })
  const crypto = createOfferMessageCrypto({ keyring })
  const stored = []

  const service = createOfferMessageService({
    crypto,
    repository: {
      async listMessages({ offerId, userId, limit, cursor }) {
        if (offerId === '999') return { status: 'offer_not_found' }
        if (offerId === '100') return { status: 'draft_blocked' }
        if (offerId === '888') {
          return {
            status: 'ok',
            offerId,
            conversationId: '1',
            rows: [{
              id: '1',
              conversation_id: '1',
              sender_user_id: userId,
              sender_role: 'doctor',
              ciphertext: Buffer.from('corrupt'),
              iv: Buffer.alloc(12, 1),
              auth_tag: Buffer.alloc(16, 2),
              key_version: 1,
              created_at: new Date('2026-12-01T00:00:00Z'),
            }],
            hasMore: false,
          }
        }
        const filtered = cursor
          ? stored.filter(m => m.id > cursor.id)
          : stored
        const hasMore = filtered.length > limit
        return {
          status: 'ok',
          offerId,
          conversationId: '1',
          rows: hasMore ? filtered.slice(0, limit) : filtered,
          hasMore,
        }
      },
      async sendMessage({ offerId, senderUserId, encrypted }) {
        if (offerId === '999') return { status: 'offer_not_found' }
        if (offerId === '100') return { status: 'draft_blocked' }
        const id = String(stored.length + 1)
        const createdAt = new Date(`2026-12-01T00:00:0${stored.length}Z`)
        stored.push({
          id,
          conversation_id: '1',
          sender_user_id: senderUserId,
          sender_role: senderUserId === '10' ? 'doctor' : 'patient',
          ciphertext: encrypted.ciphertext,
          iv: encrypted.iv,
          auth_tag: encrypted.authTag,
          key_version: encrypted.keyVersion,
          created_at: createdAt,
        })
        return {
          status: 'created',
          message: { id, conversationId: '1', senderUserId, senderRole: 'doctor', createdAt },
        }
      },
    },
  })

  await assert.rejects(
    service.sendMessage({ offerId: '101', senderUserId: '10', body: '   ' }),
    err => err instanceof OfferMessageError && err.status === 400 && err.code === 'empty_body'
  )
  await assert.rejects(
    service.sendMessage({ offerId: '101', senderUserId: '10', body: 'x'.repeat(2001) }),
    err => err instanceof OfferMessageError && err.status === 400 && err.code === 'body_too_long'
  )
  await assert.rejects(
    service.sendMessage({ offerId: '100', senderUserId: '10', body: 'hi' }),
    err => err instanceof OfferMessageError && err.status === 409 && err.code === 'offer_draft'
  )
  await assert.rejects(
    service.listMessages({ offerId: '888', userId: '10' }),
    err => err instanceof OfferMessageError && err.status === 500 && err.code === 'decryption_failed'
  )

  await service.sendMessage({ offerId: '101', senderUserId: '10', body: 'First' })
  await service.sendMessage({ offerId: '101', senderUserId: '20', body: 'Second' })
  await service.sendMessage({ offerId: '101', senderUserId: '10', body: 'Third' })

  const page1 = await service.listMessages({ offerId: '101', userId: '10', limit: 2 })
  assert.equal(page1.messages.length, 2)
  assert.equal(page1.hasMore, true)
  assert.ok(page1.nextCursor)
  assert.deepEqual(page1.messages.map(m => m.body), ['First', 'Second'])

  const page2 = await service.listMessages({ offerId: '101', userId: '10', limit: 2, cursor: page1.nextCursor })
  assert.equal(page2.messages.length, 1)
  assert.equal(page2.hasMore, false)
  assert.equal(page2.nextCursor, null)
  assert.equal(page2.messages[0].body, 'Third')
})

test('offerMessages routes enforce doctor/patient roles, reject unknown fields, and hide crypto fields', async () => {
  const service = {
    async listMessages({ offerId, userId }) {
      if (userId === '99') throw new OfferMessageError('Offer not found.', 404, 'offer_not_found')
      return {
        offerId,
        conversationId: '1',
        messages: [{ id: '1', conversationId: '1', senderUserId: '10', senderRole: 'doctor', body: 'Hi', createdAt: '2026-12-01T00:00:00Z' }],
        nextCursor: null,
        hasMore: false,
      }
    },
    async sendMessage({ senderUserId, body }) {
      return { id: '2', conversationId: '1', senderUserId, senderRole: 'patient', body, createdAt: '2026-12-01T00:00:01Z' }
    },
  }

  const adminApp = express()
  adminApp.use(express.json())
  adminApp.use('/api', createOfferMessagesRouter({
    offerMessageService: service,
    authMiddleware: createFakeAuthMiddleware({ userId: '1', role: 'admin' }),
  }))

  await withServer(adminApp, async base => {
    const res = await fetch(`${base}/api/offers/101/messages`)
    assert.equal(res.status, 403)
  })

  const patientApp = express()
  patientApp.use(express.json())
  patientApp.use('/api', createOfferMessagesRouter({
    offerMessageService: service,
    authMiddleware: createFakeAuthMiddleware({ userId: '20', role: 'patient' }),
  }))

  await withServer(patientApp, async base => {
    const badRes = await fetch(`${base}/api/offers/101/messages`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ body: 'Hi', extraField: 'nope' }),
    })
    assert.equal(badRes.status, 400)

    const okRes = await fetch(`${base}/api/offers/101/messages`, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ body: 'Hello Doctor' }),
    })
    assert.equal(okRes.status, 201)
    const json = await okRes.json()
    assert.equal(json.message.body, 'Hello Doctor')
    assert.equal('ciphertext' in json.message, false)
    assert.equal('iv' in json.message, false)
    assert.equal('authTag' in json.message, false)
  })
})
