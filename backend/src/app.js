import express from 'express'
import { pool as defaultPool } from './db/pool.js'
import { checkDatabase as defaultCheckDatabase } from './db/healthCheck.js'
import { createHealthRouter } from './routes/health.routes.js'
import { createSpecialtiesRouter } from './routes/specialties.routes.js'
import { createDoctorsRouter } from './routes/doctors.routes.js'
import { createPatientAuthRouter } from './routes/patientAuth.routes.js'
import { createAdminAuthRouter } from './routes/adminAuth.routes.js'
import { createDoctorAuthRouter } from './routes/doctorAuth.routes.js'
import { createAdminInvitationsRouter } from './routes/adminInvitations.routes.js'
import { createDoctorInvitationsRouter } from './routes/doctorInvitations.routes.js'
import { createAdminAccountsRouter } from './routes/adminAccounts.routes.js'
import { createAdminDashboardRouter } from './routes/adminDashboard.routes.js'
import { createAdminPatientsRouter } from './routes/adminPatients.routes.js'
import { createDoctorAdminRouter } from './routes/doctorAdmin.routes.js'
import { createPatientDataRouter } from './routes/patientData.routes.js'
import { createPatientAppointmentsRouter } from './routes/patientAppointments.routes.js'
import { createPatientNotificationsRouter } from './routes/patientNotifications.routes.js'
import { createPatientClinicRegistrationRouter } from './routes/patientClinicRegistration.routes.js'
import { createPatientOffersRouter } from './routes/patientOffers.routes.js'
import { createPatientOfferBookingRouter } from './routes/patientOfferBooking.routes.js'
import { createPatientReviewsRouter } from './routes/patientReviews.routes.js'
import { createDoctorDataRouter } from './routes/doctorData.routes.js'
import { createDoctorScheduleRouter } from './routes/doctorSchedule.routes.js'
import { createDoctorDateAvailabilityRouter } from './routes/doctorDateAvailability.routes.js'
import { createDoctorAppointmentsRouter } from './routes/doctorAppointments.routes.js'
import { createDoctorNotificationsRouter } from './routes/doctorNotifications.routes.js'
import { createDoctorOffersRouter } from './routes/doctorOffers.routes.js'
import { createOfferMessagesRouter } from './routes/offerMessages.routes.js'
import { createDoctorReviewsRouter } from './routes/doctorReviews.routes.js'
import notFoundHandler from './middleware/notFound.js'
import errorHandler from './middleware/errorHandler.js'

// Builds the Express application. Kept separate from the listener in
// server.js so the same app can be reused later (tests, serverless, extra
// mounts) without changing any route files.
//
// Order matters: body parsing -> routes -> 404 -> error handler.
export default function createApp({
  pool = defaultPool,
  checkDatabase = defaultCheckDatabase,
  patientRegistrationService,
  patientAuthService,
  passwordResetService,
  patientDataService,
  patientAppointmentService,
  patientClinicRegistrationService,
  patientNotificationService,
  offerService,
  offerBookingService,
  offerMessageService,
  doctorDataService,
  doctorAdminService,
  doctorPhotoStorage,
  doctorScheduleService,
  doctorDateAvailabilityService,
  doctorAppointmentService,
  doctorNotificationService,
  doctorReviewService,
  authMiddleware,
  adminAuthService,
  doctorAuthService,
  adminInvitationService,
  adminInvitationAcceptanceService,
  adminDashboardService,
  patientAdminService,
  doctorInvitationService,
  adminAccountService,
  patientAuthRateLimiters,
  doctorAuthRateLimiters,
  adminAuthRateLimiters,
  doctorDataRateLimiters,
} = {}) {
  const app = express()

  // Parse JSON request bodies.
  app.use(express.json())

  // --- API routes ---------------------------------------------------------
  // New feature routes (auth, appointments, ...) get mounted here as routers.
  app.use('/api/health', createHealthRouter({ checkDatabase }))
  app.use('/api/specialties', createSpecialtiesRouter({ pool }))
  app.use('/api/doctors', createDoctorsRouter({
    pool,
    doctorPhotoStorage,
    patientAppointmentService,
  }))
  if (adminAuthService) {
    app.use('/api/admin/auth', createAdminAuthRouter({
      adminAuthService,
      rateLimiters: adminAuthRateLimiters,
    }))
  }
  if (doctorAuthService) {
    app.use('/api/doctor/auth', createDoctorAuthRouter({
      doctorAuthService,
      rateLimiters: doctorAuthRateLimiters,
    }))
  }
  if (adminInvitationService) {
    app.use('/api/admin/invitations', createAdminInvitationsRouter({
      adminInvitationService,
      adminInvitationAcceptanceService,
      authMiddleware,
    }))
  }
  if (doctorInvitationService) {
    app.use('/api/admin/doctor-invitations', createDoctorInvitationsRouter({
      doctorInvitationService,
      authMiddleware,
    }))
  }
  if (adminAccountService) {
    app.use('/api/admin/accounts', createAdminAccountsRouter({
      adminAccountService,
      authMiddleware,
    }))
  }
  if (adminDashboardService) {
    app.use('/api/admin/dashboard', createAdminDashboardRouter({
      adminDashboardService,
      authMiddleware,
    }))
  }
  if (patientAdminService) {
    app.use('/api/admin/patients', createAdminPatientsRouter({
      patientAdminService,
      authMiddleware,
    }))
  }
  if (doctorAdminService) {
    app.use('/api/admin/doctors', createDoctorAdminRouter({
      doctorAdminService,
      authMiddleware,
    }))
  }
  if (patientRegistrationService) {
    app.use('/api/auth', createPatientAuthRouter({
      registrationService: patientRegistrationService,
      patientAuthService,
      passwordResetService,
      authMiddleware,
      adminAuthService,
      doctorAuthService,
      rateLimiters: patientAuthRateLimiters,
    }))
  }
  if (patientDataService) {
    app.use('/api/patient', createPatientDataRouter({ patientDataService, authMiddleware }))
  }
  if (patientAppointmentService) {
    app.use('/api/patient', createPatientAppointmentsRouter({
      patientAppointmentService,
      authMiddleware,
    }))
  }
  if (patientNotificationService) {
    app.use('/api/patient', createPatientNotificationsRouter({
      patientNotificationService,
      authMiddleware,
    }))
  }
  if (patientClinicRegistrationService) {
    app.use('/api/patient', createPatientClinicRegistrationRouter({
      patientClinicRegistrationService,
      authMiddleware,
    }))
  }
  if (offerService) {
    app.use('/api/patient', createPatientOffersRouter({
      offerService,
      authMiddleware,
    }))
  }
  if (offerBookingService) {
    app.use('/api/patient', createPatientOfferBookingRouter({
      offerBookingService,
      authMiddleware,
    }))
  }
  if (doctorReviewService) {
    app.use('/api/patient', createPatientReviewsRouter({ doctorReviewService, authMiddleware }))
  }
  if (doctorDataService) {
    app.use('/api/doctor', createDoctorDataRouter({
      doctorDataService,
      authMiddleware,
      rateLimiters: doctorDataRateLimiters,
      photoStorage: doctorPhotoStorage,
    }))
  }
  if (doctorScheduleService) {
    app.use('/api/doctor', createDoctorScheduleRouter({ doctorScheduleService, authMiddleware }))
  }
  if (doctorDateAvailabilityService) {
    app.use('/api/doctor', createDoctorDateAvailabilityRouter({
      doctorDateAvailabilityService,
      authMiddleware,
    }))
  }
  if (doctorAppointmentService) {
    app.use('/api/doctor', createDoctorAppointmentsRouter({ doctorAppointmentService, authMiddleware }))
  }
  if (doctorNotificationService) {
    app.use('/api/doctor', createDoctorNotificationsRouter({ doctorNotificationService, authMiddleware }))
  }
  if (offerService) {
    app.use('/api/doctor', createDoctorOffersRouter({ offerService, authMiddleware }))
  }
  if (offerMessageService) {
    app.use('/api', createOfferMessagesRouter({ offerMessageService, authMiddleware }))
  }
  if (doctorReviewService) {
    app.use('/api/doctor', createDoctorReviewsRouter({ doctorReviewService, authMiddleware }))
  }

  // --- Fallthrough --------------------------------------------------------
  app.use(notFoundHandler)
  app.use(errorHandler)

  return app
}
