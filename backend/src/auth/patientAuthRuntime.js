import { createAuthRepository } from './authRepository.js'
import { createAuditService } from './auditService.js'
import { createEmailSender } from './emailSender.js'
import { createPatientRegistrationService } from './patientRegistrationService.js'
import { createPatientAuthService } from './patientAuthService.js'
import { createPatientDataRepository } from './patientDataRepository.js'
import { createPatientDataService } from './patientDataService.js'
import { createPatientAdminRepository } from './patientAdminRepository.js'
import { createPatientAdminService } from './patientAdminService.js'
import { createDoctorDataRepository } from './doctorDataRepository.js'
import { createDoctorDataService } from './doctorDataService.js'
import { createDoctorAdminRepository } from './doctorAdminRepository.js'
import { createDoctorAdminService } from './doctorAdminService.js'
import { createDoctorPhotoStorage } from '../storage/doctorPhotoStorage.js'
import { createDoctorScheduleRepository } from './doctorScheduleRepository.js'
import { createDoctorScheduleService } from './doctorScheduleService.js'
import { createDoctorDateAvailabilityRepository } from './doctorDateAvailabilityRepository.js'
import { createDoctorDateAvailabilityService } from './doctorDateAvailabilityService.js'
import { createDoctorAppointmentRepository } from './doctorAppointmentRepository.js'
import { createDoctorAppointmentService } from './doctorAppointmentService.js'
import { createDoctorNotificationRepository } from './doctorNotificationRepository.js'
import { createDoctorNotificationService } from './doctorNotificationService.js'
import { createDoctorReviewRepository } from './doctorReviewRepository.js'
import { createDoctorReviewService } from './doctorReviewService.js'
import { createPatientClinicRegistrationService } from './patientClinicRegistrationService.js'
import { createPatientClinicRegistrationDocumentStorage } from '../storage/patientClinicRegistrationDocumentStorage.js'
import { createPatientAppointmentRepository } from './patientAppointmentRepository.js'
import { createPatientAppointmentService } from './patientAppointmentService.js'
import { createPatientNotificationRepository } from './patientNotificationRepository.js'
import { createPatientNotificationService } from './patientNotificationService.js'
import { createOfferRepository } from './offerRepository.js'
import { createOfferService } from './offerService.js'
import { createOfferBookingRepository } from './offerBookingRepository.js'
import { createOfferBookingService } from './offerBookingService.js'
import { createOfferMessageCrypto, loadOfferMessageKeyring } from './offerMessageCrypto.js'
import { createOfferMessageRepository } from './offerMessageRepository.js'
import { createOfferMessageService } from './offerMessageService.js'
import { createSessionService } from './sessionService.js'
import { createAuthMiddleware } from './authMiddleware.js'
import { getOtpLength, loadOtpKeyring } from './otp.js'
import { createSmtpTransport } from './smtpTransport.js'
import { createPasswordResetService } from './passwordResetService.js'
import { createAdminTwoFactorService } from './adminTwoFactorService.js'
import { createAdminAuthService } from './adminAuthService.js'
import { createAdminInvitationService } from './adminInvitationService.js'
import { createAdminInvitationAcceptanceService } from './adminInvitationAcceptanceService.js'
import { createDoctorInvitationService } from './doctorInvitationService.js'
import { createDoctorAuthService } from './doctorAuthService.js'
import { createAdminAccountService } from './adminAccountService.js'
import { createAdminDashboardRepository } from './adminDashboardRepository.js'
import { createAdminDashboardService } from './adminDashboardService.js'

/** Compose production authentication dependencies without starting any network traffic. */
export function createPatientAuthRuntime({ pool, env = process.env, transportFactory } = {}) {
  const smtpTransport = createSmtpTransport({ env, transportFactory })
  const repository = createAuthRepository({ pool })
  const auditService = createAuditService({ repository })
  const sessionService = createSessionService({
    repository,
    config: { production: env.NODE_ENV === 'production' },
  })
  const authMiddleware = createAuthMiddleware({ sessionService })
  const emailSender = createEmailSender({ send: smtpTransport.send.bind(smtpTransport) })
  const otpKeyring = loadOtpKeyring(env)
  const otpLength = getOtpLength(env)
  const patientRegistrationService = createPatientRegistrationService({
    pool,
    repository,
    emailSender,
    auditService,
    otpKeyring,
    otpLength,
  })
  const patientAuthService = createPatientAuthService({ repository, sessionService, auditService })
  const doctorAuthService = createDoctorAuthService({ repository, sessionService, auditService })
  const adminTwoFactorService = createAdminTwoFactorService({
    pool,
    repository,
    emailSender,
    auditService,
    otpKeyring,
    otpLength,
  })
  const adminAuthService = createAdminAuthService({
    repository,
    sessionService,
    auditService,
    twoFactorService: adminTwoFactorService,
  })
  const frontendOrigin = env.CAREPOINT_FRONTEND_URL
    ?? (env.NODE_ENV === 'production' ? undefined : 'http://localhost:5173')
  const passwordResetService = createPasswordResetService({
    pool,
    repository,
    emailSender,
    auditService,
    frontendOrigin,
  })
  const adminInvitationService = createAdminInvitationService({
    pool,
    repository,
    emailSender,
    auditService,
    frontendOrigin,
  })
  const adminInvitationAcceptanceService = createAdminInvitationAcceptanceService({
    pool,
    repository,
    auditService,
  })
  const doctorInvitationService = createDoctorInvitationService({
    pool,
    repository,
    emailSender,
    auditService,
    sessionService,
    frontendOrigin,
  })
  const adminAccountService = createAdminAccountService({ pool, repository, auditService })
  const adminDashboardRepository = createAdminDashboardRepository({ pool })
  const adminDashboardService = createAdminDashboardService({
    repository: adminDashboardRepository,
  })
  const patientDataRepository = createPatientDataRepository({ pool })
  const patientDataService = createPatientDataService({ repository: patientDataRepository })
  const patientAdminRepository = createPatientAdminRepository({ pool })
  const patientAdminService = createPatientAdminService({
    pool,
    repository: patientAdminRepository,
    auditService,
  })
  const doctorPhotoStorage = createDoctorPhotoStorage()
  const doctorDataRepository = createDoctorDataRepository({ pool })
  const doctorDataService = createDoctorDataService({
    repository: doctorDataRepository,
    auditService,
    photoStorage: doctorPhotoStorage,
  })
  const doctorAdminRepository = createDoctorAdminRepository({ pool })
  const doctorAdminService = createDoctorAdminService({
    pool,
    repository: doctorAdminRepository,
    auditService,
  })
  const doctorScheduleRepository = createDoctorScheduleRepository({ pool })
  const doctorScheduleService = createDoctorScheduleService({ repository: doctorScheduleRepository })
  const doctorDateAvailabilityRepository = createDoctorDateAvailabilityRepository({ pool })
  const doctorDateAvailabilityService = createDoctorDateAvailabilityService({
    repository: doctorDateAvailabilityRepository,
  })
  const patientNotificationRepository = createPatientNotificationRepository({ pool })
  const patientNotificationService = createPatientNotificationService({
    repository: patientNotificationRepository,
  })
  const pcrDocumentStorage = createPatientClinicRegistrationDocumentStorage()
  const patientClinicRegistrationService = createPatientClinicRegistrationService({
    pool,
    patientNotificationService,
    auditService,
    documentStorage: pcrDocumentStorage,
  })
  const doctorAppointmentRepository = createDoctorAppointmentRepository({ pool })
  const doctorAppointmentService = createDoctorAppointmentService({
    repository: doctorAppointmentRepository,
    patientNotificationService,
    auditService,
  })
  const doctorNotificationRepository = createDoctorNotificationRepository({ pool })
  const doctorNotificationService = createDoctorNotificationService({
    repository: doctorNotificationRepository,
    auditService,
  })
  const doctorReviewRepository = createDoctorReviewRepository({ pool })
  const doctorReviewService = createDoctorReviewService({
    repository: doctorReviewRepository,
    auditService,
  })
  const patientAppointmentRepository = createPatientAppointmentRepository({ pool })
  const patientAppointmentService = createPatientAppointmentService({
    repository: patientAppointmentRepository,
    patientClinicRegistrationService,
    auditService,
  })
  const offerRepository = createOfferRepository({ pool })
  const offerService = createOfferService({
    repository: offerRepository,
    patientNotificationService,
    auditService,
  })
  const offerBookingRepository = createOfferBookingRepository({ pool })
  const offerBookingService = createOfferBookingService({
    repository: offerBookingRepository,
    patientClinicRegistrationService,
    patientNotificationService,
    doctorNotificationService,
    auditService,
  })
  const offerMessageKeyring = loadOfferMessageKeyring(env)
  const offerMessageCrypto = createOfferMessageCrypto({ keyring: offerMessageKeyring })
  const offerMessageRepository = createOfferMessageRepository({ pool })
  const offerMessageService = createOfferMessageService({
    repository: offerMessageRepository,
    crypto: offerMessageCrypto,
  })

  return Object.freeze({
    patientRegistrationService,
    patientAuthService,
    doctorAuthService,
    adminAuthService,
    adminInvitationService,
    adminInvitationAcceptanceService,
    doctorInvitationService,
    adminAccountService,
    adminDashboardService,
    passwordResetService,
    patientDataService,
    patientAdminService,
    doctorDataService,
    doctorAdminService,
    doctorPhotoStorage,
    doctorScheduleService,
    doctorDateAvailabilityService,
    doctorAppointmentService,
    doctorNotificationService,
    doctorReviewService,
    patientAppointmentService,
    patientClinicRegistrationService,
    patientNotificationService,
    offerService,
    offerBookingService,
    offerMessageService,
    auditService,
    sessionService,
    authMiddleware,
    close: () => smtpTransport.close(),
  })
}

export default createPatientAuthRuntime
