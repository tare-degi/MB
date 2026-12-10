
import fs from 'node:fs'
import { fileURLToPath } from 'node:url'
import createApp from './app.js'
import { closePool, pool } from './db/pool.js'
import { checkDatabase } from './db/healthCheck.js'
import { createPatientAuthRuntime } from './auth/patientAuthRuntime.js'
import { createOfferExpirationWorker } from './workers/offerExpirationWorker.js'

// Load `.env` from the backend directory (or working directory) when running
// Node directly without `--env-file=.env`.
if (typeof process.loadEnvFile === 'function') {
  try {
    const backendEnv = fileURLToPath(new URL('../.env', import.meta.url))
    if (fs.existsSync(backendEnv)) {
      process.loadEnvFile(backendEnv)
    }
  } catch {
    // Ignore if unavailable
  }
  try {
    process.loadEnvFile()
  } catch {
    // Ignore if working directory has no .env
  }
}

const port = Number.parseInt(process.env.PORT ?? '', 10) || 5050

// Validate SMTP and OTP configuration and compose authentication dependencies
// before opening the listener, so missing configuration cannot leave
// registration or administrator sign-in mounted without a working
// verification-email boundary.
  const patientAuthRuntime = createPatientAuthRuntime({ pool })
  const offerExpirationWorker = createOfferExpirationWorker({
    pool,
    auditService: patientAuthRuntime.auditService,
  })
  const app = createApp({
    pool,
    patientRegistrationService: patientAuthRuntime.patientRegistrationService,
    patientAuthService: patientAuthRuntime.patientAuthService,
    passwordResetService: patientAuthRuntime.passwordResetService,
    patientDataService: patientAuthRuntime.patientDataService,
    patientAppointmentService: patientAuthRuntime.patientAppointmentService,
    patientClinicRegistrationService: patientAuthRuntime.patientClinicRegistrationService,
    patientNotificationService: patientAuthRuntime.patientNotificationService,
  offerService: patientAuthRuntime.offerService,
  offerBookingService: patientAuthRuntime.offerBookingService,
  offerMessageService: patientAuthRuntime.offerMessageService,
  patientAdminService: patientAuthRuntime.patientAdminService,
  doctorDataService: patientAuthRuntime.doctorDataService,
  doctorAdminService: patientAuthRuntime.doctorAdminService,
  doctorPhotoStorage: patientAuthRuntime.doctorPhotoStorage,
  doctorScheduleService: patientAuthRuntime.doctorScheduleService,
  doctorDateAvailabilityService: patientAuthRuntime.doctorDateAvailabilityService,
  doctorAppointmentService: patientAuthRuntime.doctorAppointmentService,
  doctorNotificationService: patientAuthRuntime.doctorNotificationService,
  doctorReviewService: patientAuthRuntime.doctorReviewService,
  authMiddleware: patientAuthRuntime.authMiddleware,
  adminAuthService: patientAuthRuntime.adminAuthService,
  doctorAuthService: patientAuthRuntime.doctorAuthService,
  adminInvitationService: patientAuthRuntime.adminInvitationService,
  adminInvitationAcceptanceService: patientAuthRuntime.adminInvitationAcceptanceService,
  doctorInvitationService: patientAuthRuntime.doctorInvitationService,
  adminAccountService: patientAuthRuntime.adminAccountService,
  adminDashboardService: patientAuthRuntime.adminDashboardService,
})

const server = app.listen(port, async () => {
  console.log('')
  console.log('======================================')
  console.log('       CAREPOINT BACKEND STATUS')
  console.log('======================================')
  console.log('Backend status: RUNNING')
  console.log(`Backend URL: http://localhost:${port}`)
  console.log(`Health check: http://localhost:${port}/api/health`)
  console.log(`Database health: http://localhost:${port}/api/health/db`)

  console.log('')
  console.log('Checking PostgreSQL connection...')

  const result = await checkDatabase()

  if (result.connected) {
    console.log('PostgreSQL status: CONNECTED')
    console.log(`Database: ${result.target.database}`)
    console.log(`Connection check: ${result.latencyMs} ms`)
  } else {
    console.error('PostgreSQL status: DISCONNECTED')
    console.error(`Reason: ${result.message}`)
    console.error('Check that PostgreSQL is running and backend/.env is correct.')
  }

  console.log('======================================')
  console.log('')

  offerExpirationWorker.start()
})

server.on('error', error => {
  if (error.code === 'EADDRINUSE') {
    console.error(
      `Port ${port} is already in use. Check whether Carepoint is already running.`
    )
  } else {
    console.error(error)
  }

  process.exit(1)
})

async function shutdown(signal) {
  console.log(`${signal} received, shutting down...`)
  offerExpirationWorker.stop()

  server.close(async () => {
    try {
      patientAuthRuntime.close()
      await closePool()
      console.log('Database pool closed.')
    } catch {
      console.error('Error while closing the database pool.')
    }

    process.exit(0)
  })

  setTimeout(() => process.exit(1), 5000).unref()
}

process.on('SIGINT', () => shutdown('SIGINT'))
process.on('SIGTERM', () => shutdown('SIGTERM'))
