import test from 'node:test'
import assert from 'node:assert/strict'
import express from 'express'
import {
  createPatientNotificationService,
  PatientNotificationError,
} from '../src/auth/patientNotificationService.js'
import { createPatientNotificationsRouter } from '../src/routes/patientNotifications.routes.js'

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

test('patientNotificationService handles list, unread count, mark read, mark all read, and invalid IDs', async () => {
  const repo = {
    async listOwnNotifications(userId, filters) {
      return [{ notificationId: '1', patientId: userId, type: 'offer_published', unreadOnly: Boolean(filters.unreadOnly) }]
    },
    async markOwnNotificationRead(userId, notificationId) {
      if (notificationId === '0') throw new TypeError('Notification ID must be a positive PostgreSQL BIGINT.')
      if (userId === '20' && notificationId === '1') return { notificationId: '1', readAt: '2026-12-01T00:00:00Z' }
      return null
    },
    async markAllOwnNotificationsRead() { return 3 },
    async countOwnUnreadNotifications() { return 3 },
    async insertNotificationOnClient() { return { notificationId: '2' } },
  }

  const service = createPatientNotificationService({ repository: repo })

  const list = await service.listOwnNotifications('20', { unreadOnly: true })
  assert.equal(list.length, 1)
  assert.equal(await service.countOwnUnreadNotifications('20'), 3)
  assert.equal(await service.markAllOwnNotificationsRead('20'), 3)

  const read = await service.markOwnNotificationRead('20', '1')
  assert.equal(read.notificationId, '1')

  await assert.rejects(
    service.markOwnNotificationRead('99', '1'),
    err => err instanceof PatientNotificationError && err.status === 404
  )
  await assert.rejects(
    service.markOwnNotificationRead('20', '0'),
    err => err instanceof PatientNotificationError && err.status === 400
  )
})

test('patientNotifications routes enforce patient role and return expected responses', async () => {
  const service = createPatientNotificationService({
    repository: {
      async listOwnNotifications() { return [{ notificationId: '5', type: 'appointment_rescheduled', isRead: false }] },
      async markOwnNotificationRead(_u, id) { return id === '5' ? { notificationId: '5', readAt: '2026-12-01T00:00:00Z' } : null },
      async markAllOwnNotificationsRead() { return 1 },
      async countOwnUnreadNotifications() { return 1 },
      async insertNotificationOnClient() { return null },
    },
  })

  const app = express()
  app.use('/api/patient', createPatientNotificationsRouter({
    patientNotificationService: service,
    authMiddleware: createFakeAuthMiddleware({ userId: '20', role: 'patient' }),
  }))

  await withServer(app, async base => {
    const listRes = await fetch(`${base}/api/patient/notifications?unread=true`)
    assert.equal(listRes.status, 200)
    const listBody = await listRes.json()
    assert.equal(listBody.notifications[0].type, 'appointment_rescheduled')

    const countRes = await fetch(`${base}/api/patient/notifications/unread-count`)
    assert.equal(countRes.status, 200)
    assert.deepEqual(await countRes.json(), { unreadCount: 1 })

    const readRes = await fetch(`${base}/api/patient/notifications/5/read`, { method: 'PATCH' })
    assert.equal(readRes.status, 200)

    const missingRes = await fetch(`${base}/api/patient/notifications/999/read`, { method: 'PATCH' })
    assert.equal(missingRes.status, 404)

    const readAllRes = await fetch(`${base}/api/patient/notifications/read-all`, { method: 'PATCH' })
    assert.equal(readAllRes.status, 200)
    assert.deepEqual(await readAllRes.json(), { markedRead: 1 })
  })
})
