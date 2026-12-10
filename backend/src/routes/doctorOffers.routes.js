import { Router } from 'express'
import { OfferError } from '../auth/offerService.js'

const CREATE_ALLOWED_KEYS = new Set(['patientId', 'expiresAt', 'slots'])
const SLOTS_ALLOWED_KEYS = new Set(['slots'])

export function createDoctorOffersRouter({ offerService, authMiddleware } = {}) {
  if (!offerService
    || typeof offerService.createOffer !== 'function'
    || typeof offerService.addSlotsToDraftOffer !== 'function'
    || typeof offerService.publishOffer !== 'function'
    || typeof offerService.withdrawOffer !== 'function'
    || typeof offerService.listDoctorOffers !== 'function'
    || typeof offerService.getDoctorOffer !== 'function'
    || typeof offerService.searchActivePatients !== 'function') {
    throw new TypeError('An offer service is required.')
  }
  if (!authMiddleware
    || typeof authMiddleware.authenticate !== 'function'
    || typeof authMiddleware.requireRole !== 'function') {
    throw new TypeError('Authentication middleware is required.')
  }

  const router = Router()
  const requireDoctor = [authMiddleware.authenticate, authMiddleware.requireRole('doctor')]

  router.get('/patients', ...requireDoctor, async (req, res, next) => {
    try {
      const patients = await offerService.searchActivePatients(req.auth.userId, {
        search: req.query.search,
        limit: req.query.limit,
      })
      return res.status(200).json({ patients })
    } catch (error) {
      if (error instanceof OfferError) {
        return res.status(error.status).json({ error: error.message, code: error.code })
      }
      return next(error)
    }
  })

  router.post('/offers', ...requireDoctor, async (req, res, next) => {
    if (!req.body || typeof req.body !== 'object' || Array.isArray(req.body)) {
      return res.status(400).json({ error: 'Provide an offer payload.' })
    }
    for (const key of Object.keys(req.body)) {
      if (!CREATE_ALLOWED_KEYS.has(key)) {
        return res.status(400).json({ error: `Unsupported field: ${key}.` })
      }
    }

    try {
      const offer = await offerService.createOffer({
        doctorId: req.auth.userId,
        patientId: req.body.patientId,
        expiresAt: req.body.expiresAt ?? null,
        slots: req.body.slots ?? [],
        ip: req.ip ?? null,
      })
      return res.status(201).json({ offer })
    } catch (error) {
      if (error instanceof OfferError) {
        return res.status(error.status).json({ error: error.message, code: error.code })
      }
      return next(error)
    }
  })

  router.get('/offers', ...requireDoctor, async (req, res, next) => {
    try {
      const offers = await offerService.listDoctorOffers(req.auth.userId, {
        status: req.query.status ?? null,
      })
      return res.status(200).json({ offers })
    } catch (error) {
      if (error instanceof OfferError) {
        return res.status(error.status).json({ error: error.message, code: error.code })
      }
      return next(error)
    }
  })

  router.get('/offers/:offerId', ...requireDoctor, async (req, res, next) => {
    try {
      const offer = await offerService.getDoctorOffer(req.auth.userId, req.params.offerId)
      return res.status(200).json({ offer })
    } catch (error) {
      if (error instanceof OfferError) {
        return res.status(error.status).json({ error: error.message, code: error.code })
      }
      return next(error)
    }
  })

  router.post('/offers/:offerId/slots', ...requireDoctor, async (req, res, next) => {
    if (!req.body || typeof req.body !== 'object' || Array.isArray(req.body)) {
      return res.status(400).json({ error: 'Provide a slots payload.' })
    }
    for (const key of Object.keys(req.body)) {
      if (!SLOTS_ALLOWED_KEYS.has(key)) {
        return res.status(400).json({ error: `Unsupported field: ${key}.` })
      }
    }

    try {
      const offer = await offerService.addSlotsToDraftOffer({
        doctorId: req.auth.userId,
        offerId: req.params.offerId,
        slots: req.body.slots,
      })
      return res.status(200).json({ offer })
    } catch (error) {
      if (error instanceof OfferError) {
        return res.status(error.status).json({ error: error.message, code: error.code })
      }
      return next(error)
    }
  })

  router.post('/offers/:offerId/publish', ...requireDoctor, async (req, res, next) => {
    try {
      const offer = await offerService.publishOffer({
        doctorId: req.auth.userId,
        offerId: req.params.offerId,
        ip: req.ip ?? null,
      })
      return res.status(200).json({ offer })
    } catch (error) {
      if (error instanceof OfferError) {
        return res.status(error.status).json({ error: error.message, code: error.code })
      }
      return next(error)
    }
  })

  router.post('/offers/:offerId/withdraw', ...requireDoctor, async (req, res, next) => {
    try {
      const offer = await offerService.withdrawOffer({
        doctorId: req.auth.userId,
        offerId: req.params.offerId,
        ip: req.ip ?? null,
      })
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

export default createDoctorOffersRouter
