import { Router } from 'express'
import { OfferError } from '../auth/offerService.js'

export function createPatientOffersRouter({ offerService, authMiddleware } = {}) {
  if (!offerService
    || typeof offerService.listPatientOffers !== 'function'
    || typeof offerService.getPatientOffer !== 'function') {
    throw new TypeError('An offer service is required.')
  }
  if (!authMiddleware
    || typeof authMiddleware.authenticate !== 'function'
    || typeof authMiddleware.requireRole !== 'function') {
    throw new TypeError('Authentication middleware is required.')
  }

  const router = Router()
  const requirePatient = [authMiddleware.authenticate, authMiddleware.requireRole('patient')]

  router.get('/offers', ...requirePatient, async (req, res, next) => {
    try {
      const offers = await offerService.listPatientOffers(req.auth.userId)
      return res.status(200).json({ offers })
    } catch (error) {
      if (error instanceof OfferError) {
        return res.status(error.status).json({ error: error.message, code: error.code })
      }
      return next(error)
    }
  })

  router.get('/offers/:offerId', ...requirePatient, async (req, res, next) => {
    try {
      const offer = await offerService.getPatientOffer(req.auth.userId, req.params.offerId)
      return res.status(200).json({ offer })
    } catch (error) {
      if (error instanceof OfferError) {
        return res.status(error.status).json({ error: error.message, code: error.code })
      }
      return next(error)
    }
  })

  return router
}

export default createPatientOffersRouter
