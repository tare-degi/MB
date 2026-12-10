import { Router } from 'express'

export function createPatientDataRouter({ patientDataService, authMiddleware } = {}) {
  if (!patientDataService || typeof patientDataService.getProfile !== 'function'
    || typeof patientDataService.listAppointments !== 'function') {
    throw new TypeError('A patient data service is required.')
  }
  if (!authMiddleware || typeof authMiddleware.authenticate !== 'function'
    || typeof authMiddleware.requireRole !== 'function') {
    throw new TypeError('Authentication middleware is required.')
  }

  const router = Router()
  const requirePatient = [authMiddleware.authenticate, authMiddleware.requireRole('patient')]

  router.get('/profile', ...requirePatient, async (req, res) => {
    const profile = await patientDataService.getProfile(req.auth.userId)
    if (!profile) return res.status(404).json({ error: 'Patient profile not found.' })
    return res.status(200).json({ profile })
  })

  router.get('/appointments', ...requirePatient, async (req, res) => {
    const appointments = await patientDataService.listAppointments(req.auth.userId)
    return res.status(200).json({ appointments })
  })

  return router
}

export default createPatientDataRouter
