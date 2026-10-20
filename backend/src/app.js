import express from 'express'
import healthRouter from './routes/health.routes.js'
import notFoundHandler from './middleware/notFound.js'
import errorHandler from './middleware/errorHandler.js'

// Builds the Express application. Kept separate from the listener in
// server.js so the same app can be reused later (tests, serverless, extra
// mounts) without changing any route files.
//
// Order matters: body parsing -> routes -> 404 -> error handler.
export default function createApp() {
  const app = express()

  // Parse JSON request bodies.
  app.use(express.json())

  // --- API routes ---------------------------------------------------------
  // New feature routes (auth, appointments, ...) get mounted here as routers.
  app.use('/api/health', healthRouter)

  // --- Fallthrough --------------------------------------------------------
  app.use(notFoundHandler)
  app.use(errorHandler)

  return app
}
