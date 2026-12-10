import test from 'node:test'
import assert from 'node:assert/strict'
import { ApiRequestError } from '../src/api/client.js'
import {
  fetchPatientNotifications,
  fetchPatientUnreadCount,
  formatUnreadBadgeCount,
  markAllPatientNotificationsRead,
  markPatientNotificationRead,
  notifyPatientNotificationsUpdated,
  PATIENT_NOTIFICATIONS_UPDATED_EVENT,
} from '../src/api/patientNotifications.js'

test('fetchPatientNotifications builds URLs, normalizes camelCase fields, and rejects malformed payloads', async t => {
  const calls = []
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    calls.push({ url, options })
    return new Response(JSON.stringify({
      notifications: [
        {
          notificationId: '10',
          type: 'offer_published',
          title: 'New appointment offer',
          message: 'Your doctor has published appointment options for you.',
          appointmentId: null,
          readAt: null,
          createdAt: '2026-12-01T10:00:00.000Z',
          isRead: false,
        },
        {
          notificationId: '11',
          type: 'appointment_rescheduled',
          title: 'Appointment rescheduled',
          message: 'Moved to 10:00.',
          appointmentId: '9001',
          readAt: '2026-12-01T11:00:00.000Z',
          createdAt: '2026-12-01T10:05:00.000Z',
          isRead: true,
        },
      ],
    }), { status: 200 })
  })

  const list = await fetchPatientNotifications({ unreadOnly: true, limit: 25 })
  assert.equal(calls[0].url, '/api/patient/notifications?unread=true&limit=25')
  assert.equal(calls[0].options.method, 'GET')
  assert.equal(list.length, 2)
  assert.equal(list[0].notificationId, '10')
  assert.equal(list[0].isRead, false)
  assert.equal(list[1].appointmentId, '9001')
  assert.equal(list[1].isRead, true)

  t.mock.method(globalThis, 'fetch', async () => new Response(JSON.stringify({ bad: true }), { status: 200 }))
  await assert.rejects(fetchPatientNotifications(), /did not return a list/)
})

test('fetchPatientUnreadCount returns unreadCount, rejects malformed payloads, and propagates ApiRequestError', async t => {
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    assert.equal(url, '/api/patient/notifications/unread-count')
    assert.equal(options.method, 'GET')
    return new Response(JSON.stringify({ unreadCount: 7 }), { status: 200 })
  })
  assert.equal(await fetchPatientUnreadCount(), 7)

  t.mock.method(globalThis, 'fetch', async () => new Response(JSON.stringify({}), { status: 200 }))
  await assert.rejects(fetchPatientUnreadCount(), /did not return a count/)

  t.mock.method(globalThis, 'fetch', async () => new Response(JSON.stringify({ error: 'Authentication required.' }), { status: 401 }))
  await assert.rejects(
    fetchPatientUnreadCount(),
    err => err instanceof ApiRequestError && err.status === 401
  )
})

test('markPatientNotificationRead and markAllPatientNotificationsRead use PATCH and handle errors', async t => {
  const originalDocument = globalThis.document
  globalThis.document = { cookie: 'carepoint_session_csrf=csrf-123' }
  t.after(() => {
    if (originalDocument === undefined) delete globalThis.document
    else globalThis.document = originalDocument
  })

  const calls = []
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    calls.push({ url, options })
    if (url.endsWith('/read')) {
      return new Response(JSON.stringify({ notificationId: '10', readAt: '2026-12-01T12:00:00.000Z' }), { status: 200 })
    }
    return new Response(JSON.stringify({ markedRead: 3 }), { status: 200 })
  })

  const readRes = await markPatientNotificationRead('10')
  assert.equal(calls[0].url, '/api/patient/notifications/10/read')
  assert.equal(calls[0].options.method, 'PATCH')
  assert.equal(calls[0].options.headers['X-CSRF-Token'], 'csrf-123')
  assert.deepEqual(readRes, { notificationId: '10', readAt: '2026-12-01T12:00:00.000Z' })

  const allRes = await markAllPatientNotificationsRead()
  assert.equal(calls[1].url, '/api/patient/notifications/read-all')
  assert.equal(calls[1].options.method, 'PATCH')
  assert.equal(allRes, 3)

  t.mock.method(globalThis, 'fetch', async () => new Response(JSON.stringify({ error: 'Not found' }), { status: 404 }))
  await assert.rejects(
    markPatientNotificationRead('999'),
    err => err instanceof ApiRequestError && err.status === 404
  )
})

test('formatUnreadBadgeCount formats 0, positive, and >99 counts and notifyPatientNotificationsUpdated dispatches event', () => {
  assert.equal(formatUnreadBadgeCount(0), '')
  assert.equal(formatUnreadBadgeCount(-1), '')
  assert.equal(formatUnreadBadgeCount(5), '5')
  assert.equal(formatUnreadBadgeCount(99), '99')
  assert.equal(formatUnreadBadgeCount(120), '99+')

  const originalWindow = globalThis.window
  const dispatched = []
  globalThis.window = {
    dispatchEvent(evt) { dispatched.push(evt.type) },
  }
  try {
    notifyPatientNotificationsUpdated()
    assert.deepEqual(dispatched, [PATIENT_NOTIFICATIONS_UPDATED_EVENT])
  } finally {
    if (originalWindow === undefined) delete globalThis.window
    else globalThis.window = originalWindow
  }
})
