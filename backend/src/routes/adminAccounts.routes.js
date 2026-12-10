import { Router } from 'express'
import {
  AdminAccountAuthorizationError,
  AdminAccountConflictError,
  AdminAccountInputError,
  AdminAccountNotFoundError,
} from '../auth/adminAccountService.js'

export function createAdminAccountsRouter({ adminAccountService, authMiddleware } = {}) {
  if (!adminAccountService
    || typeof adminAccountService.listAccounts !== 'function'
    || typeof adminAccountService.activateAccount !== 'function'
    || typeof adminAccountService.deactivateAccount !== 'function') {
    throw new TypeError('An Admin account service is required.')
  }
  if (!authMiddleware
    || typeof authMiddleware.authenticate !== 'function'
    || typeof authMiddleware.requireRole !== 'function') {
    throw new TypeError('Authentication middleware is required.')
  }

  const router = Router()
  const superAdmin = [
    authMiddleware.authenticate,
    authMiddleware.requireRole('super_admin'),
  ]

  router.get('/', [
    authMiddleware.authenticate,
    authMiddleware.requireRole('super_admin'),
  ], async (req, res) => {
    if (Object.keys(req.query ?? {}).some(key => key !== 'page' && key !== 'limit')) {
      return res.status(400).json({ error: 'Pagination parameters are invalid.' })
    }

    try {
      const result = await adminAccountService.listAccounts({
        page: req.query?.page,
        limit: req.query?.limit,
      })
      return res.status(200).json(result)
    } catch (error) {
      if (error instanceof AdminAccountInputError) {
        return res.status(400).json({ error: error.message })
      }
      console.error('admin_account_listing_failed', {
        event: 'admin_account_listing_failed',
      })
      return res.status(500).json({ error: 'Admin accounts could not be retrieved.' })
    }
  })

  async function changeStatus(action, req, res) {
    if (req.body !== undefined && req.body !== null
      && (typeof req.body !== 'object' || Array.isArray(req.body)
        || Object.keys(req.body).length > 0)) {
      return res.status(400).json({ error: 'Request body must be empty.' })
    }

    try {
      const method = action === 'activated'
        ? adminAccountService.activateAccount
        : adminAccountService.deactivateAccount
      const account = await method.call(adminAccountService, {
        accountId: req.params.accountId,
        actorUserId: req.auth.userId,
        ip: typeof req.ip === 'string' && req.ip ? req.ip : null,
      })
      return res.status(200).json({ account })
    } catch (error) {
      if (error instanceof AdminAccountInputError) {
        return res.status(400).json({ error: error.message })
      }
      if (error instanceof AdminAccountAuthorizationError) {
        return res.status(403).json({ error: 'Access denied.' })
      }
      if (error instanceof AdminAccountNotFoundError) {
        return res.status(404).json({ error: error.message })
      }
      if (error instanceof AdminAccountConflictError) {
        return res.status(409).json({ error: error.message })
      }
      console.error('admin_account_status_change_failed', {
        event: 'admin_account_status_change_failed',
      })
      return res.status(500).json({ error: 'Admin account status could not be changed.' })
    }
  }

  router.patch('/:accountId/activate', superAdmin, (req, res) => (
    changeStatus('activated', req, res)
  ))
  router.patch('/:accountId/deactivate', superAdmin, (req, res) => (
    changeStatus('deactivated', req, res)
  ))

  return router
}

export default createAdminAccountsRouter
