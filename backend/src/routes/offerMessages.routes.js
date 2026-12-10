import { Router } from 'express'
import { OfferMessageError } from '../auth/offerMessageService.js'

const SEND_ALLOWED_KEYS = new Set(['body'])

export function createOfferMessagesRouter({ offerMessageService, authMiddleware } = {}) {
  if (!offerMessageService
    || typeof offerMessageService.listMessages !== 'function'
    || typeof offerMessageService.sendMessage !== 'function') {
    throw new TypeError('An offer message service is required.')
  }
  if (!authMiddleware
    || typeof authMiddleware.authenticate !== 'function'
    || typeof authMiddleware.requireRole !== 'function') {
    throw new TypeError('Authentication middleware is required.')
  }

  const router = Router()
  const requireParticipant = [
    authMiddleware.authenticate,
    authMiddleware.requireRole('doctor', 'patient'),
  ]

  router.get('/offers/:offerId/messages', ...requireParticipant, async (req, res, next) => {
    try {
      const result = await offerMessageService.listMessages({
        offerId: req.params.offerId,
        userId: req.auth.userId,
        limit: req.query.limit,
        cursor: req.query.cursor,
      })
      return res.status(200).json(result)
    } catch (error) {
      if (error instanceof OfferMessageError) {
        return res.status(error.status).json({ error: error.message, code: error.code })
      }
      return next(error)
    }
  })

  router.post('/offers/:offerId/messages', ...requireParticipant, async (req, res, next) => {
    if (!req.body || typeof req.body !== 'object' || Array.isArray(req.body)) {
      return res.status(400).json({ error: 'Provide a message payload.' })
    }
    for (const key of Object.keys(req.body)) {
      if (!SEND_ALLOWED_KEYS.has(key)) {
        return res.status(400).json({ error: `Unsupported field: ${key}.` })
      }
    }

    try {
      const message = await offerMessageService.sendMessage({
        offerId: req.params.offerId,
        senderUserId: req.auth.userId,
        body: req.body.body,
      })
      return res.status(201).json({ message })
    } catch (error) {
      if (error instanceof OfferMessageError) {
        return res.status(error.status).json({ error: error.message, code: error.code })
      }
      return next(error)
    }
  })

  return router
}

export default createOfferMessagesRouter
