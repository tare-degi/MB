import { Router } from 'express'
import { checkDatabase } from '../db/healthCheck.js'

export function createHealthRouter({ checkDatabase: checkDatabaseFn = checkDatabase } = {}) {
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

  // GET /api/health/db — short PostgreSQL connectivity probe.
  // checkDatabase() never throws, so a down database yields 503 + a safe,
  // generic reason instead of crashing the server.
  router.get('/db', async (req, res) => {
    const result = await checkDatabaseFn()
    res.status(result.connected ? 200 : 503).json(result)
  })

  return router
}

export default createHealthRouter()
