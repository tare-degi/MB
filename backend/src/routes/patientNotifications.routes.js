import { Router } from 'express'
import { PatientNotificationError } from '../auth/patientNotificationService.js'

export function createPatientNotificationsRouter({ patientNotificationService, authMiddleware } = {}) {
  if (!patientNotificationService
    || typeof patientNotificationService.listOwnNotifications !== 'function'
    || typeof patientNotificationService.markOwnNotificationRead !== 'function'
    || typeof patientNotificationService.markAllOwnNotificationsRead !== 'function'
    || typeof patientNotificationService.countOwnUnreadNotifications !== 'function') {
    throw new TypeError('A Patient notification service is required.')
  }
  if (!authMiddleware
    || typeof authMiddleware.authenticate !== 'function'
    || typeof authMiddleware.requireRole !== 'function') {
    throw new TypeError('Authentication middleware is required.')
  }

  const router = Router()
  const requirePatient = [authMiddleware.authenticate, authMiddleware.requireRole('patient')]

  router.get('/notifications', ...requirePatient, async (req, res) => {
    const filters = {}
    if (req.query.unread === 'true') filters.unreadOnly = true
    if (req.query.limit) filters.limit = Number(req.query.limit)

    const notifications = await patientNotificationService.listOwnNotifications(req.auth.userId, filters)
    return res.status(200).json({ notifications })
  })

  router.get('/notifications/unread-count', ...requirePatient, async (req, res) => {
    const count = await patientNotificationService.countOwnUnreadNotifications(req.auth.userId)
    return res.status(200).json({ unreadCount: count })
  })

  router.patch('/notifications/:notificationId/read', ...requirePatient, async (req, res, next) => {
    try {
      const result = await patientNotificationService.markOwnNotificationRead(
        req.auth.userId,
        req.params.notificationId
      )
      return res.status(200).json(result)
    } catch (error) {
      if (error instanceof PatientNotificationError) {
        return res.status(error.status).json({ error: error.message })
      }
      return next(error)
    }
  })

  router.patch('/notifications/read-all', ...requirePatient, async (req, res) => {
    const count = await patientNotificationService.markAllOwnNotificationsRead(req.auth.userId)
    return res.status(200).json({ markedRead: count })
  })

  return router
}

export default createPatientNotificationsRouter
