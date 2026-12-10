import { Router } from 'express'
import { AdminDashboardInputError } from '../auth/adminDashboardService.js'

export function createAdminDashboardRouter({ adminDashboardService, authMiddleware } = {}) {
  if (!adminDashboardService
    || typeof adminDashboardService.getDashboard !== 'function') {
    throw new TypeError('An Admin Dashboard service is required.')
  }
  if (!authMiddleware
    || typeof authMiddleware.authenticate !== 'function'
    || typeof authMiddleware.requireRole !== 'function') {
    throw new TypeError('Authentication middleware is required.')
  }

  const router = Router()
  const requireAdmin = [
    authMiddleware.authenticate,
    authMiddleware.requireRole('admin', 'super_admin'),
  ]

  router.get('/', requireAdmin, async (req, res) => {
    if (Object.keys(req.query ?? {}).some(key => key !== 'months')) {
      return res.status(400).json({ error: 'Dashboard query parameters are invalid.' })
    }

    try {
      const dashboard = await adminDashboardService.getDashboard({
        months: req.query?.months,
      })
      return res.status(200).json({ dashboard })
    } catch (error) {
      if (error instanceof AdminDashboardInputError) {
        return res.status(400).json({ error: error.message })
      }
      console.error('admin_dashboard_load_failed', {
        event: 'admin_dashboard_load_failed',
      })
      return res.status(500).json({ error: 'Dashboard data could not be retrieved.' })
    }
  })

  return router
}

export default createAdminDashboardRouter
