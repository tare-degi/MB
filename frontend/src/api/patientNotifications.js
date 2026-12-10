import { apiGet, apiPatch } from './client.js'

const NOTIFICATIONS_PATH = '/api/patient/notifications'
export const PATIENT_NOTIFICATIONS_UPDATED_EVENT = 'carepoint:patient-notifications-updated'

function normalizeNotification(value) {
  if (!value || typeof value !== 'object' || typeof value.notificationId !== 'string') {
    return null
  }
  return {
    notificationId: value.notificationId,
    type: typeof value.type === 'string' ? value.type : 'unknown',
    title: typeof value.title === 'string' ? value.title : 'Notification',
    message: typeof value.message === 'string' ? value.message : '',
    appointmentId: value.appointmentId ?? null,
    readAt: value.readAt ?? null,
    createdAt: value.createdAt ?? null,
    isRead: value.isRead === true || value.readAt != null,
  }
}

export function formatUnreadBadgeCount(count) {
  if (typeof count !== 'number' || !Number.isFinite(count) || count <= 0) return ''
  const normalized = Math.floor(count)
  if (normalized <= 0) return ''
  return normalized > 99 ? '99+' : String(normalized)
}

export function notifyPatientNotificationsUpdated() {
  if (typeof window !== 'undefined' && typeof window.dispatchEvent === 'function' && typeof CustomEvent === 'function') {
    window.dispatchEvent(new CustomEvent(PATIENT_NOTIFICATIONS_UPDATED_EVENT))
  }
}

export async function fetchPatientNotifications({ unreadOnly = false, limit = 50 } = {}) {
  const params = []
  if (unreadOnly === true) params.push('unread=true')
  if (limit !== undefined && limit !== null) {
    params.push(`limit=${Math.max(1, Math.min(100, Number(limit) || 50))}`)
  }
  const url = params.length > 0 ? `${NOTIFICATIONS_PATH}?${params.join('&')}` : NOTIFICATIONS_PATH

  const payload = await apiGet(url)
  if (!payload || !Array.isArray(payload.notifications)) {
    throw new Error('The notifications endpoint did not return a list.')
  }
  return payload.notifications.map(normalizeNotification).filter(Boolean)
}

export async function fetchPatientUnreadCount() {
  const payload = await apiGet(`${NOTIFICATIONS_PATH}/unread-count`)
  if (!payload || typeof payload.unreadCount !== 'number') {
    throw new Error('The unread count endpoint did not return a count.')
  }
  return payload.unreadCount
}

export async function markPatientNotificationRead(notificationId) {
  if (typeof notificationId !== 'string' || !notificationId.trim()) {
    throw new Error('A notification ID is required.')
  }
  const payload = await apiPatch(`${NOTIFICATIONS_PATH}/${encodeURIComponent(notificationId.trim())}/read`)
  if (!payload || typeof payload.notificationId !== 'string') {
    throw new Error('The mark-read endpoint did not return a notification.')
  }
  return {
    notificationId: payload.notificationId,
    readAt: payload.readAt ?? null,
  }
}

export async function markAllPatientNotificationsRead() {
  const payload = await apiPatch(`${NOTIFICATIONS_PATH}/read-all`)
  if (!payload || typeof payload.markedRead !== 'number') {
    throw new Error('The mark-all-read endpoint did not return a count.')
  }
  return payload.markedRead
}
