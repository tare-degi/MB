import { Router } from 'express'
import { OfferBookingError } from '../auth/offerBookingService.js'
import { createRequestRateLimiter } from '../middleware/requestRateLimiter.js'

const ALLOWED_BODY_KEYS = new Set([
  'specialtyId',
  'visitType',
  'consultationMode',
  'reason',
])

export function createPatientOfferBookingRouter({
  offerBookingService,
  authMiddleware,
  bookingRateLimiter = null,
} = {}) {
  if (!offerBookingService || typeof offerBookingService.bookOfferSlot !== 'function') {
    throw new TypeError('An offer booking service is required.')
  }
  if (!authMiddleware
    || typeof authMiddleware.authenticate !== 'function'
    || typeof authMiddleware.requireRole !== 'function') {
    throw new TypeError('Authentication middleware is required.')
  }

  const router = Router()
  const limiter = bookingRateLimiter ?? createRequestRateLimiter({
    windowMs: 15 * 60 * 1000,
    ipLimit: 30,
  })
  const requirePatient = [authMiddleware.authenticate, authMiddleware.requireRole('patient')]

  router.post('/offers/:offerId/slots/:slotId/book', ...requirePatient, limiter, async (req, res, next) => {
    const body = req.body ?? {}
    if (typeof body !== 'object' || Array.isArray(body)) {
      return res.status(400).json({ error: 'Provide a valid booking payload.' })
    }
    for (const key of Object.keys(body)) {
      if (!ALLOWED_BODY_KEYS.has(key)) {
        return res.status(400).json({ error: `Unsupported field: ${key}.` })
      }
    }

    try {
      const appointment = await offerBookingService.bookOfferSlot({
        patientId: req.auth.userId,
        offerId: req.params.offerId,
        slotId: req.params.slotId,
        specialtyId: body.specialtyId ?? null,
        visitType: body.visitType ?? 'first_visit',
        consultationMode: body.consultationMode ?? 'in_person',
        reason: body.reason,
        ip: req.ip ?? null,
      })
      return res.status(201).json({ appointment })
    } catch (error) {
      if (error instanceof OfferBookingError) {
        return res.status(error.status).json({ error: error.message, code: error.code })
      }
      return next(error)
    }
  })

  return router
}

export default createPatientOfferBookingRouter
