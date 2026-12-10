import { apiGet, apiPatch } from './client.js'

const NOTIFICATIONS_PATH = '/api/doctor/notifications'

function normalizeNotification(value) {
  if (!value || typeof value !== 'object') return null
  return {
    notificationId: value.notification_id,
    type: value.type,
    title: value.title,
    message: value.message,
    appointmentId: value.appointment_id ?? null,
    readAt: value.read_at ?? null,
    createdAt: value.created_at,
    isRead: value.isRead === true,
  }
}

let notificationsRequest = null
let notificationsRequestUrl = null

export function fetchDoctorNotifications({ unreadOnly = false, limit = 50, force = false } = {}) {
  let url = NOTIFICATIONS_PATH
  const params = []
  if (unreadOnly === true) params.push('unread=true')
  if (limit) params.push(`limit=${Math.max(1, Math.min(100, Number(limit) || 50))}`)
  if (params.length) url += `?${params.join('&')}`
  if (!force && notificationsRequest && notificationsRequestUrl === url) return notificationsRequest
  notificationsRequestUrl = url
  notificationsRequest = apiGet(url).then(payload => {
    notificationsRequest = null
    notificationsRequestUrl = null
    if (!payload || !Array.isArray(payload.notifications)) {
      throw new Error('The notifications endpoint did not return a list.')
    }
    return payload.notifications.map(normalizeNotification)
  }).catch(error => {
    notificationsRequest = null
    notificationsRequestUrl = null
    throw error
  })
  return notificationsRequest
}

export function fetchDoctorUnreadCount() {
  return apiGet(`${NOTIFICATIONS_PATH}/unread-count`).then(payload => {
    if (!payload || typeof payload.unreadCount !== 'number') {
      throw new Error('The unread count endpoint did not return a count.')
    }
    return payload.unreadCount
  })
}

export function markDoctorNotificationRead(notificationId) {
  return apiPatch(`${NOTIFICATIONS_PATH}/${encodeURIComponent(notificationId)}/read`).then(payload => {
    if (!payload || typeof payload.notification_id !== 'string') {
      throw new Error('The mark-read endpoint did not return a notification.')
    }
    return normalizeNotification(payload)
  })
}

export function markAllDoctorNotificationsRead() {
  return apiPatch(`${NOTIFICATIONS_PATH}/read-all`).then(payload => {
    if (!payload || typeof payload.markedRead !== 'number') {
      throw new Error('The mark-all-read endpoint did not return a count.')
    }
    return payload.markedRead
  })
}
