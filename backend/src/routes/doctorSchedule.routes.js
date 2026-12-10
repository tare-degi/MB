import { Router } from 'express'
import { DoctorScheduleInputError } from '../auth/doctorScheduleService.js'

export function createDoctorScheduleRouter({ doctorScheduleService, authMiddleware } = {}) {
  if (!doctorScheduleService
    || typeof doctorScheduleService.getOwnSchedule !== 'function'
    || typeof doctorScheduleService.updateOwnSchedule !== 'function') {
    throw new TypeError('A Doctor schedule service is required.')
  }
  if (!authMiddleware || typeof authMiddleware.authenticate !== 'function'
    || typeof authMiddleware.requireRole !== 'function') {
    throw new TypeError('Authentication middleware is required.')
  }

  const router = Router()
  const requireDoctor = [authMiddleware.authenticate, authMiddleware.requireRole('doctor')]

  router.get('/schedule', ...requireDoctor, async (req, res) => {
    const schedule = await doctorScheduleService.getOwnSchedule(req.auth.userId)
    if (!schedule) return res.status(404).json({ error: 'Doctor profile not found.' })
    return res.status(200).json({ schedule })
  })

  router.put('/schedule', ...requireDoctor, async (req, res) => {
    if (!req.body || typeof req.body !== 'object' || Array.isArray(req.body)
      || Object.keys(req.body).length !== 1
      || !Object.hasOwn(req.body, 'schedule')) {
      return res.status(400).json({ error: new DoctorScheduleInputError().message })
    }

    try {
      const schedule = await doctorScheduleService.updateOwnSchedule(req.auth.userId, req.body.schedule)
      if (!schedule) return res.status(404).json({ error: 'Doctor profile not found.' })
      return res.status(200).json({ schedule })
    } catch (error) {
      if (error instanceof DoctorScheduleInputError) {
        return res.status(400).json({ error: error.message })
      }
      throw error
    }
  })

  return router
}

export default createDoctorScheduleRouter
