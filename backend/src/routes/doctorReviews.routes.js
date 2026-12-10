import { Router } from 'express'

export function createDoctorReviewsRouter({ doctorReviewService, authMiddleware } = {}) {
  if (!doctorReviewService
    || typeof doctorReviewService.listOwnReviews !== 'function'
    || typeof doctorReviewService.getAverageRating !== 'function') {
    throw new TypeError('A Doctor review service is required.')
  }
  if (!authMiddleware || typeof authMiddleware.authenticate !== 'function'
    || typeof authMiddleware.requireRole !== 'function') {
    throw new TypeError('Authentication middleware is required.')
  }

  const router = Router()
  const requireDoctor = [authMiddleware.authenticate, authMiddleware.requireRole('doctor')]

  router.get('/reviews', ...requireDoctor, async (req, res) => {
    const reviews = await doctorReviewService.listOwnReviews(req.auth.userId)
    const rating = await doctorReviewService.getAverageRating(req.auth.userId)
    return res.status(200).json({ reviews, rating })
  })

  return router
}

export default createDoctorReviewsRouter
