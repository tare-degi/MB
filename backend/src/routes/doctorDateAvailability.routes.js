import { Router } from 'express'
import { DoctorDateAvailabilityError } from '../auth/doctorDateAvailabilityService.js'

export function createDoctorDateAvailabilityRouter({
  doctorDateAvailabilityService,
  authMiddleware,
} = {}) {
  if (!doctorDateAvailabilityService
    || typeof doctorDateAvailabilityService.listOwnAvailabilities !== 'function'
    || typeof doctorDateAvailabilityService.publishOwnAvailabilities !== 'function'
    || typeof doctorDateAvailabilityService.updateOwnAvailability !== 'function'
    || typeof doctorDateAvailabilityService.deleteOwnAvailability !== 'function') {
    throw new TypeError('A Doctor date availability service is required.')
  }
  if (!authMiddleware
    || typeof authMiddleware.authenticate !== 'function'
    || typeof authMiddleware.requireRole !== 'function') {
    throw new TypeError('Authentication middleware is required.')
  }

  const router = Router()
  const requireDoctor = [authMiddleware.authenticate, authMiddleware.requireRole('doctor')]

  router.get('/availability-dates', ...requireDoctor, async (req, res, next) => {
    try {
      const result = await doctorDateAvailabilityService.listOwnAvailabilities(req.auth.userId, {
        from: typeof req.query?.from === 'string' ? req.query.from : null,
        to: typeof req.query?.to === 'string' ? req.query.to : null,
      })
      if (!result) return res.status(404).json({ error: 'Doctor profile not found.' })
      return res.status(200).json(result)
    } catch (error) {
      if (error instanceof DoctorDateAvailabilityError) {
        return res.status(error.status).json({ error: error.message, code: error.code })
      }
      return next(error)
    }
  })

  router.post('/availability-dates', ...requireDoctor, async (req, res, next) => {
    if (!req.body || typeof req.body !== 'object' || Array.isArray(req.body)) {
      return res.status(400).json({ error: 'Provide availability entries to publish.' })
    }
    try {
      const availabilities = await doctorDateAvailabilityService.publishOwnAvailabilities(
        req.auth.userId,
        req.body.entries
      )
      return res.status(201).json({ availabilities })
    } catch (error) {
      if (error instanceof DoctorDateAvailabilityError) {
        return res.status(error.status).json({ error: error.message, code: error.code })
      }
      return next(error)
    }
  })

  router.put('/availability-dates/:availabilityId', ...requireDoctor, async (req, res, next) => {
    if (!/^\d+$/.test(String(req.params.availabilityId ?? ''))) {
      return res.status(400).json({ error: 'Invalid availability ID.' })
    }
    if (!req.body || typeof req.body !== 'object' || Array.isArray(req.body)) {
      return res.status(400).json({ error: 'Provide startTime and endTime.' })
    }
    try {
      const availability = await doctorDateAvailabilityService.updateOwnAvailability(
        req.auth.userId,
        req.params.availabilityId,
        { startTime: req.body.startTime, endTime: req.body.endTime }
      )
      return res.status(200).json({ availability })
    } catch (error) {
      if (error instanceof DoctorDateAvailabilityError) {
        return res.status(error.status).json({ error: error.message, code: error.code })
      }
      return next(error)
    }
  })

  router.delete('/availability-dates/:availabilityId', ...requireDoctor, async (req, res, next) => {
    if (!/^\d+$/.test(String(req.params.availabilityId ?? ''))) {
      return res.status(400).json({ error: 'Invalid availability ID.' })
    }
    try {
      const result = await doctorDateAvailabilityService.deleteOwnAvailability(
        req.auth.userId,
        req.params.availabilityId
      )
      return res.status(200).json(result)
    } catch (error) {
      if (error instanceof DoctorDateAvailabilityError) {
        return res.status(error.status).json({ error: error.message, code: error.code })
      }
      return next(error)
    }
  })

  return router
}

export default createDoctorDateAvailabilityRouter
