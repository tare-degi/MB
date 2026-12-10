export class PatientNotificationError extends Error {
  constructor(message, status) {
    super(message)
    this.name = 'PatientNotificationError'
    this.status = status
  }
}

/** Patient notification business logic: list, mark read, count unread, atomic insert. */
export function createPatientNotificationService({ repository } = {}) {
  if (!repository
    || typeof repository.listOwnNotifications !== 'function'
    || typeof repository.markOwnNotificationRead !== 'function'
    || typeof repository.markAllOwnNotificationsRead !== 'function'
    || typeof repository.countOwnUnreadNotifications !== 'function'
    || typeof repository.insertNotificationOnClient !== 'function') {
    throw new TypeError('A patient notification repository is required.')
  }

  return Object.freeze({
    async listOwnNotifications(userId, filters = {}) {
      return repository.listOwnNotifications(userId, filters)
    },

    async markOwnNotificationRead(userId, notificationId) {
      let result
      try {
        result = await repository.markOwnNotificationRead(userId, notificationId)
      } catch (error) {
        if (error instanceof TypeError) {
          throw new PatientNotificationError(error.message, 400)
        }
        throw error
      }
      if (result === null) {
        throw new PatientNotificationError('Notification not found or already read.', 404)
      }
      return result
    },

    async markAllOwnNotificationsRead(userId) {
      return repository.markAllOwnNotificationsRead(userId)
    },

    async countOwnUnreadNotifications(userId) {
      return repository.countOwnUnreadNotifications(userId)
    },

    async createNotificationOnClient(client, payload) {
      return repository.insertNotificationOnClient(client, payload)
    },
  })
}

export default createPatientNotificationService
