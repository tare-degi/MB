import { Router } from 'express'
import { DoctorReviewError } from '../auth/doctorReviewService.js'

export function createPatientReviewsRouter({ doctorReviewService, authMiddleware } = {}) {
  if (!doctorReviewService
    || typeof doctorReviewService.createReview !== 'function') {
    throw new TypeError('A doctor review service is required.')
  }
  if (!authMiddleware || typeof authMiddleware.authenticate !== 'function'
    || typeof authMiddleware.requireRole !== 'function') {
    throw new TypeError('Authentication middleware is required.')
  }

  const router = Router()
  const requirePatient = [authMiddleware.authenticate, authMiddleware.requireRole('patient')]

  router.post('/reviews', ...requirePatient, async (req, res) => {
    if (!req.body || typeof req.body !== 'object' || Array.isArray(req.body)) {
      return res.status(400).json({ error: 'Provide a review body.' })
    }
    const { appointmentId, rating, comment } = req.body
    if (!appointmentId) return res.status(400).json({ error: 'Provide an appointmentId.' })
    if (!rating) return res.status(400).json({ error: 'Provide a rating.' })

    try {
      const result = await doctorReviewService.createReview({
        appointmentId,
        patientId: req.auth.userId,
        rating,
        comment: comment ?? null,
      })
      return res.status(201).json(result)
    } catch (error) {
      if (error instanceof DoctorReviewError) {
        return res.status(error.status).json({ error: error.message })
      }
      throw error
    }
  })

  return router
}

export default createPatientReviewsRouter
