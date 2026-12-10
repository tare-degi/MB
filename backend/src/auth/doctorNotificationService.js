export class DoctorNotificationError extends Error {
  constructor(message, status) {
    super(message)
    this.name = 'DoctorNotificationError'
    this.status = status
  }
}

/** Doctor notification business logic: list, mark read, count unread. */
export function createDoctorNotificationService({ repository, auditService = null } = {}) {
  if (!repository
    || typeof repository.listOwnNotifications !== 'function'
    || typeof repository.markOwnNotificationRead !== 'function'
    || typeof repository.markAllOwnNotificationsRead !== 'function'
    || typeof repository.countOwnUnreadNotifications !== 'function'
    || typeof repository.insertNotification !== 'function') {
    throw new TypeError('A doctor notification repository is required.')
  }
  if (auditService !== null && typeof auditService.record !== 'function') {
    throw new TypeError('An audit service with record() is required.')
  }

  return Object.freeze({
    async listOwnNotifications(userId, filters = {}) {
      return repository.listOwnNotifications(userId, filters)
    },

    async markOwnNotificationRead(userId, notificationId) {
      const result = await repository.markOwnNotificationRead(userId, notificationId)
      if (result === null) {
        throw new DoctorNotificationError('Notification not found or already read.', 404)
      }
      return result
    },

    async markAllOwnNotificationsRead(userId) {
      return repository.markAllOwnNotificationsRead(userId)
    },

    async countOwnUnreadNotifications(userId) {
      return repository.countOwnUnreadNotifications(userId)
    },

    async createNotification({ doctorId, type, title, message, appointmentId }) {
      return repository.insertNotification({ doctorId, type, title, message, appointmentId })
    },

    async createNotificationOnClient({ client, doctorId, type, title, message, appointmentId }) {
      return repository.insertNotificationOnClient({ client, doctorId, type, title, message, appointmentId })
    },
  })
}

export default createDoctorNotificationService
