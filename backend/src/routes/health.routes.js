import { Router } from 'express'

const router = Router()

// GET /api/health — liveness check for the Carepoint backend.
router.get('/', (req, res) => {
  res.status(200).json({
    status: 'ok',
    service: 'carepoint-backend',
    message: "Carepoint's backend is running.",
    timestamp: new Date().toISOString(),
  })
})

export default router
