import { Router } from 'express'
import { VerificationEmailDeliveryError } from '../auth/patientRegistrationService.js'
import { readRequestCookie } from '../auth/authMiddleware.js'
import { createPatientAuthRateLimiters } from '../middleware/requestRateLimiter.js'

const SESSION_COOKIE_NAME = 'carepoint_session'
const REGISTRATION_RESPONSE = {
  message: 'If this address can be registered, Carepoint will send verification instructions.',
}
const VERIFICATION_RESPONSE = {
  verified: true,
  message: 'Your email is verified. Sign in to access your Carepoint account.',
}
const INVALID_VERIFICATION_RESPONSE = {
  code: 'verification_invalid',
  error: 'This code is invalid, expired, or no longer usable. Request a new code and try again.',
}

export function createPatientAuthRouter({
  registrationService,
  patientAuthService,
  passwordResetService,
  authMiddleware,
  adminAuthService,
  doctorAuthService,
  rateLimiters = createPatientAuthRateLimiters(),
} = {}) {
  if (!registrationService
    || typeof registrationService.registerPatient !== 'function'
    || typeof registrationService.resendVerification !== 'function'
    || typeof registrationService.verifyEmail !== 'function') {
    throw new TypeError('Patient registration and verification service is required.')
  }
  if (!patientAuthService
    || typeof patientAuthService.login !== 'function'
    || typeof patientAuthService.getSessionUser !== 'function'
    || typeof patientAuthService.logout !== 'function') {
    throw new TypeError('Patient authentication service is required.')
  }
  if (passwordResetService && (typeof passwordResetService.requestReset !== 'function'
    || typeof passwordResetService.resetPassword !== 'function')) {
    throw new TypeError('Password-reset service methods are invalid.')
  }
  if (adminAuthService && typeof adminAuthService.getSessionUser !== 'function') {
    throw new TypeError('Administrator session service is invalid.')
  }
  if (doctorAuthService && typeof doctorAuthService.getSessionUser !== 'function') {
    throw new TypeError('Doctor session service is invalid.')
  }
  if (!authMiddleware || typeof authMiddleware.authenticate !== 'function' || typeof authMiddleware.requireRole !== 'function') {
    throw new TypeError('Authentication middleware is required.')
  }
  if (!rateLimiters?.registration || !rateLimiters?.verification || !rateLimiters?.resend || !rateLimiters?.resendCooldown || !rateLimiters?.login) {
    throw new TypeError('Patient authentication rate limiters are required.')
  }

  const router = Router()

  router.post('/register', rateLimiters.registration, async (req, res) => {
    try {
      const result = await registrationService.registerPatient({
        fullName: req.body?.fullName,
        email: req.body?.email,
        password: req.body?.password,
        phone: req.body?.phone,
        dateOfBirth: req.body?.dateOfBirth,
        gender: req.body?.gender,
        address: req.body?.address,
      })
      return res.status(202).json(result)
    } catch (error) {
      if (error instanceof VerificationEmailDeliveryError) {
        return res.status(202).json(REGISTRATION_RESPONSE)
      }
      throw error
    }
  })

  router.post('/login', rateLimiters.login, async (req, res) => {
    const result = await patientAuthService.login({
      email: req.body?.email,
      password: req.body?.password,
      rememberMe: req.body?.rememberMe === true,
      response: res,
      ip: typeof req.ip === 'string' ? req.ip : null,
    })
    return res.status(200).json(result)
  })

  router.get('/session', authMiddleware.authenticate, authMiddleware.requireRole('patient', 'doctor', 'admin', 'super_admin'), async (req, res) => {
    // Admin and Super Admin sessions reach this handler only after the session
    // middleware has validated the stored two-factor completion evidence.
    if (req.auth.role === 'admin' || req.auth.role === 'super_admin') {
      if (!adminAuthService) return res.status(401).json({ error: 'Authentication required.' })
      const user = await adminAuthService.getSessionUser(req.auth.userId, { twoFactorVerified: true })
      if (!user) return res.status(401).json({ error: 'Authentication required.' })
      return res.status(200).json({ user })
    }

    if (req.auth.role === 'doctor') {
      if (!doctorAuthService) return res.status(401).json({ error: 'Authentication required.' })
      const user = await doctorAuthService.getSessionUser(req.auth.userId)
      if (!user) return res.status(401).json({ error: 'Authentication required.' })
      return res.status(200).json({ user })
    }

    const user = await patientAuthService.getSessionUser(req.auth.userId)
    if (!user) return res.status(401).json({ error: 'Authentication required.' })
    return res.status(200).json({ user })
  })

  router.post('/logout', authMiddleware.authenticate, authMiddleware.requireRole('patient', 'doctor', 'admin', 'super_admin'), async (req, res) => {
    const sessionToken = readRequestCookie(req, SESSION_COOKIE_NAME)
    await patientAuthService.logout(sessionToken, { response: res })
    return res.status(204).end()
  })

  router.post('/verify-email', rateLimiters.verification, async (req, res) => {
    const input = {
      email: req.body?.email,
      code: req.body?.code,
    }
    const result = typeof registrationService.verifyEmailResult === 'function'
      ? await registrationService.verifyEmailResult(input)
      : { status: await registrationService.verifyEmail(input) ? 'verified' : 'invalid' }
    if (result.status === 'expired') {
      return res.status(400).json({ code: 'verification_expired', error: 'This code has expired. Request a new code and try again.' })
    }
    if (result.status === 'attempt_limit') {
      return res.status(400).json({ code: 'verification_attempt_limit', error: 'The maximum number of attempts was reached. Request a new code to continue.' })
    }
    if (result.status === 'already_verified') {
      return res.status(409).json({ code: 'email_already_verified', error: 'This email is already verified. Sign in to access your Carepoint account.' })
    }
    if (result.status !== 'verified') return res.status(400).json(INVALID_VERIFICATION_RESPONSE)
    return res.status(200).json(VERIFICATION_RESPONSE)
  })

  router.post('/resend-verification', rateLimiters.resendCooldown, rateLimiters.resend, async (req, res) => {
    try {
      const result = await registrationService.resendVerification({ email: req.body?.email })
      return res.status(202).json(result)
    } catch (error) {
      if (error instanceof VerificationEmailDeliveryError) {
        return res.status(202).json(REGISTRATION_RESPONSE)
      }
      throw error
    }
  })

  if (passwordResetService) {
    if (!rateLimiters.passwordResetRequest || !rateLimiters.passwordResetCompletion) {
      throw new TypeError('Password-reset rate limiters are required.')
    }
    router.post('/forgot-password', rateLimiters.passwordResetRequest, async (req, res) => {
      const result = await passwordResetService.requestReset({
        email: req.body?.email,
        ip: typeof req.ip === 'string' ? req.ip : null,
      })
      return res.status(202).json(result)
    })

    router.post('/reset-password', rateLimiters.passwordResetCompletion, async (req, res) => {
      const result = await passwordResetService.resetPassword({
        token: req.body?.token,
        password: req.body?.password,
        ip: typeof req.ip === 'string' ? req.ip : null,
      })
      if (result.status === 'expired') {
        return res.status(410).json({ code: 'password_reset_expired', error: 'This reset link has expired. Request a new one.' })
      }
      if (result.status !== 'reset') {
        return res.status(400).json({ code: 'password_reset_invalid', error: 'This reset link is invalid or has already been used. Request a new one.' })
      }
      return res.status(200).json({ message: 'Your password has been reset. Sign in with your new password.' })
    })
  }

  return router
}

export default createPatientAuthRouter
