import { Router } from 'express'
import { DoctorNotificationError } from '../auth/doctorNotificationService.js'

export function createDoctorNotificationsRouter({ doctorNotificationService, authMiddleware } = {}) {
  if (!doctorNotificationService
    || typeof doctorNotificationService.listOwnNotifications !== 'function'
    || typeof doctorNotificationService.markOwnNotificationRead !== 'function'
    || typeof doctorNotificationService.markAllOwnNotificationsRead !== 'function'
    || typeof doctorNotificationService.countOwnUnreadNotifications !== 'function') {
    throw new TypeError('A Doctor notification service is required.')
  }
  if (!authMiddleware || typeof authMiddleware.authenticate !== 'function'
    || typeof authMiddleware.requireRole !== 'function') {
    throw new TypeError('Authentication middleware is required.')
  }

  const router = Router()
  const requireDoctor = [authMiddleware.authenticate, authMiddleware.requireRole('doctor')]

  router.get('/notifications', ...requireDoctor, async (req, res) => {
    const filters = {}
    if (req.query.unread === 'true') filters.unreadOnly = true
    if (req.query.limit) filters.limit = Number(req.query.limit)

    const notifications = await doctorNotificationService.listOwnNotifications(req.auth.userId, filters)
    return res.status(200).json({ notifications })
  })

  router.get('/notifications/unread-count', ...requireDoctor, async (req, res) => {
    const count = await doctorNotificationService.countOwnUnreadNotifications(req.auth.userId)
    return res.status(200).json({ unreadCount: count })
  })

  router.patch('/notifications/:notificationId/read', ...requireDoctor, async (req, res) => {
    try {
      const result = await doctorNotificationService.markOwnNotificationRead(
        req.auth.userId,
        req.params.notificationId
      )
      return res.status(200).json(result)
    } catch (error) {
      if (error instanceof DoctorNotificationError) {
        return res.status(error.status).json({ error: error.message })
      }
      throw error
    }
  })

  router.patch('/notifications/read-all', ...requireDoctor, async (req, res) => {
    const count = await doctorNotificationService.markAllOwnNotificationsRead(req.auth.userId)
    return res.status(200).json({ markedRead: count })
  })

  return router
}

export default createDoctorNotificationsRouter
