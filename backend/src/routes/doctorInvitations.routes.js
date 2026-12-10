import { Router } from 'express'
import {
  DoctorInvitationAuthorizationError,
  DoctorInvitationConflictError,
  DoctorInvitationDeliveryError,
  DoctorInvitationInputError,
} from '../auth/doctorInvitationService.js'
import { PasswordPolicyError } from '../auth/password.js'
import { createRequestRateLimiter } from '../middleware/requestRateLimiter.js'

const ALLOWED_CREATE_FIELDS = new Set(['firstName', 'lastName', 'email', 'phone'])
const EMAIL_PATTERN = /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/
const MAX_DATABASE_ID = 9_223_372_036_854_775_807n
const DOCTOR_INVITATION_LIST_LIMIT = 50
const DOCTOR_INVITATION_STATUSES = new Set(['pending', 'accepted', 'expired', 'revoked'])
const INVALID_INVITATION_RESPONSE = Object.freeze({
  valid: false,
  status: 'invalid',
})

function validTokenFormat(token) {
  if (typeof token !== 'string' || token.length < 22 || token.length > 172
    || !/^[A-Za-z0-9_-]+$/.test(token)) {
    return false
  }
  const bytes = Buffer.from(token, 'base64url')
  return bytes.length >= 16
    && bytes.length <= 128
    && bytes.toString('base64url') === token
}

export function createDoctorInvitationValidationRateLimiters({ now = Date.now } = {}) {
  return Object.freeze({
    validate: createRequestRateLimiter({
      windowMs: 15 * 60 * 1000,
      ipLimit: 60,
      now,
    }),
  })
}

export function createDoctorInvitationAcceptanceRateLimiters({ now = Date.now } = {}) {
  return Object.freeze({
    accept: createRequestRateLimiter({
      windowMs: 15 * 60 * 1000,
      ipLimit: 10,
      now,
    }),
  })
}

function validCreateBody(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)
    || Object.keys(body).some(key => !ALLOWED_CREATE_FIELDS.has(key))) {
    return false
  }
  if (typeof body.firstName !== 'string'
    || typeof body.lastName !== 'string'
    || body.firstName.length > 200
    || body.lastName.length > 200
    || /[\r\n\0]/.test(body.firstName)
    || /[\r\n\0]/.test(body.lastName)
    || !body.firstName.trim()
    || !body.lastName.trim()
    || typeof body.email !== 'string'
    || body.email.length > 254
    || /[\r\n\0]/.test(body.email)
    || !EMAIL_PATTERN.test(body.email.replace(/^ +| +$/g, '').toLowerCase())) {
    return false
  }
  if (Object.hasOwn(body, 'phone') && body.phone !== null && typeof body.phone !== 'string') {
    return false
  }
  if (typeof body.phone === 'string'
    && (body.phone.length > 40 || /[\r\n\0]/.test(body.phone))) {
    return false
  }
  return true
}

function requestIp(req) {
  return typeof req.ip === 'string' && req.ip ? req.ip : null
}

function validInvitationId(value) {
  if (typeof value !== 'string' || !/^\d+$/.test(value)) return false
  try {
    const id = BigInt(value)
    return id > 0n && id <= MAX_DATABASE_ID
  } catch {
    return false
  }
}

function validResendBody(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)
    || Object.keys(body).some(key => key !== 'email')
    || typeof body.email !== 'string'
    || body.email.length > 254
    || /[\r\n\0]/.test(body.email)
    || !EMAIL_PATTERN.test(body.email.replace(/^ +| +$/g, '').toLowerCase())) {
    return false
  }
  return true
}

function validStoredTimestamp(value) {
  return typeof value === 'string' && Number.isFinite(new Date(value).getTime())
}

function validInvitationRecord(item) {
  if (!item || typeof item !== 'object') return false
  if (typeof item.id !== 'string' || !item.id) return false
  if (typeof item.email !== 'string' || !EMAIL_PATTERN.test(item.email) || item.email.length > 254) return false
  if (typeof item.firstName !== 'string' || typeof item.lastName !== 'string') return false
  if (!DOCTOR_INVITATION_STATUSES.has(item.status)) return false
  if (!validStoredTimestamp(item.createdAt) || !validStoredTimestamp(item.expiresAt)) return false
  if (item.acceptedAt !== null && !validStoredTimestamp(item.acceptedAt)) return false
  if (item.revokedAt !== null && !validStoredTimestamp(item.revokedAt)) return false
  if (item.invitedByUserId !== null && typeof item.invitedByUserId !== 'string') return false
  if (typeof item.invitedByEmail !== 'string' || !item.invitedByEmail) return false
  return true
}

function safeServiceError(error, res) {
  if (error instanceof DoctorInvitationInputError) {
    return res.status(400).json({ error: error.message })
  }
  if (error instanceof DoctorInvitationAuthorizationError) {
    return res.status(403).json({ error: 'Access denied.' })
  }
  if (error instanceof DoctorInvitationConflictError) {
    // Static, non-sensitive event names only (mirroring the sibling services):
    // this reveals which duplicate matched so an administrator can diagnose a
    // 409 from server logs; the email address itself is never logged and the
    // HTTP response is unchanged.
    const event = `doctor_invitation_conflict_${error.reason}`
    console.log(event, { event })
    return res.status(409).json({ error: error.message })
  }
  if (error instanceof DoctorInvitationDeliveryError) {
    return res.status(503).json({ error: error.message })
  }
  console.error('doctor_invitation_api_failed', { event: 'doctor_invitation_api_failed' })
  return res.status(500).json({ error: 'Doctor invitation request could not be completed.' })
}

export function createDoctorInvitationsRouter({
  doctorInvitationService,
  authMiddleware,
  validationRateLimiters = createDoctorInvitationValidationRateLimiters(),
  acceptanceRateLimiters = createDoctorInvitationAcceptanceRateLimiters(),
} = {}) {
  if (!doctorInvitationService
    || typeof doctorInvitationService.createInvitation !== 'function'
    || typeof doctorInvitationService.listInvitations !== 'function'
    || typeof doctorInvitationService.revokeInvitation !== 'function'
    || typeof doctorInvitationService.resendInvitation !== 'function'
    || typeof doctorInvitationService.validateInvitation !== 'function'
    || typeof doctorInvitationService.acceptInvitation !== 'function') {
    throw new TypeError('A Doctor invitation service is required.')
  }
  if (!authMiddleware
    || typeof authMiddleware.authenticate !== 'function'
    || typeof authMiddleware.requireRole !== 'function') {
    throw new TypeError('Authentication middleware is required.')
  }
  if (!validationRateLimiters?.validate) {
    throw new TypeError('Doctor invitation validation rate limiter is required.')
  }
  if (!acceptanceRateLimiters?.accept) {
    throw new TypeError('Doctor invitation acceptance rate limiter is required.')
  }

  const router = Router()
  const requireAdmin = [
    authMiddleware.authenticate,
    authMiddleware.requireRole('admin', 'super_admin'),
  ]

  router.post('/validate', validationRateLimiters.validate, async (req, res) => {
    if (!req.body || typeof req.body !== 'object' || Array.isArray(req.body)
      || Object.keys(req.body).some(key => key !== 'token')
      || !validTokenFormat(req.body.token)) {
      return res.status(400).json(INVALID_INVITATION_RESPONSE)
    }

    try {
      const result = await doctorInvitationService.validateInvitation({ token: req.body.token })
      if (result?.status === 'valid'
        && result.invitation
        && typeof result.invitation.firstName === 'string'
        && typeof result.invitation.lastName === 'string'
        && typeof result.invitation.maskedEmail === 'string'
        && result.invitation.expiresAt instanceof Date
        && Number.isFinite(result.invitation.expiresAt.getTime())) {
        return res.status(200).json({
          valid: true,
          invitee: {
            firstName: result.invitation.firstName,
            lastName: result.invitation.lastName,
            email: result.invitation.maskedEmail,
          },
          expiresAt: result.invitation.expiresAt.toISOString(),
        })
      }
      if (result?.status === 'invalid') {
        return res.status(200).json(INVALID_INVITATION_RESPONSE)
      }
      console.error('doctor_invitation_validation_api_failed', {
        event: 'doctor_invitation_validation_api_failed',
      })
      return res.status(500).json({ error: 'Invitation validation could not be completed.' })
    } catch {
      console.error('doctor_invitation_validation_api_failed', {
        event: 'doctor_invitation_validation_api_failed',
      })
      return res.status(503).json({ error: 'Invitation validation is temporarily unavailable.' })
    }
  })

  router.post('/accept', acceptanceRateLimiters.accept, async (req, res) => {
    if (!req.body || typeof req.body !== 'object' || Array.isArray(req.body)
      || Object.keys(req.body).some(key => key !== 'token' && key !== 'password')
      || !validTokenFormat(req.body.token)
      || typeof req.body.password !== 'string') {
      return res.status(400).json(INVALID_INVITATION_RESPONSE)
    }

    try {
      const result = await doctorInvitationService.acceptInvitation({
        token: req.body.token,
        password: req.body.password,
        response: res,
      })
      if (result?.status === 'accepted'
        && result.user?.role === 'DOCTOR'
        && result.profile?.approvalStatus === 'pending') {
        return res.status(201).json({
          message: 'Doctor account created. Your professional profile is pending approval.',
          user: {
            id: String(result.user.id),
            email: result.user.email,
            name: result.user.name,
            role: 'DOCTOR',
          },
          profile: { approvalStatus: 'pending' },
        })
      }
      if (result?.status === 'account_exists') {
        return res.status(409).json({
          code: 'doctor_invitation_account_exists',
          error: 'An account already exists for this invitation.',
        })
      }
      if (['invalid', 'expired', 'already_accepted'].includes(result?.status)) {
        return res.status(400).json(INVALID_INVITATION_RESPONSE)
      }
      console.error('doctor_invitation_acceptance_api_failed', {
        event: 'doctor_invitation_acceptance_api_failed',
      })
      return res.status(500).json({ error: 'Doctor account registration could not be completed.' })
    } catch (error) {
      if (error instanceof PasswordPolicyError) {
        return res.status(400).json({
          error: error.message,
          validationErrors: error.validationErrors,
        })
      }
      console.error('doctor_invitation_acceptance_api_failed', {
        event: 'doctor_invitation_acceptance_api_failed',
      })
      return res.status(500).json({ error: 'Doctor account registration could not be completed.' })
    }
  })

  router.post('/', ...requireAdmin, async (req, res) => {
    if (!validCreateBody(req.body)) {
      return res.status(400).json({ error: 'Provide a first name, last name, and valid email address.' })
    }

    try {
      const result = await doctorInvitationService.createInvitation({
        firstName: req.body.firstName,
        lastName: req.body.lastName,
        email: req.body.email,
        phone: req.body.phone,
        actorUserId: req.auth.userId,
        ip: typeof req.ip === 'string' ? req.ip : null,
      })
      if (result?.status !== 'sent'
        || !result.invitation
        || result.invitation.id === undefined
        || !(result.invitation.expiresAt instanceof Date)
        || !Number.isFinite(result.invitation.expiresAt.getTime())) {
        console.error('doctor_invitation_api_failed', { event: 'doctor_invitation_api_failed' })
        return res.status(500).json({ error: 'Doctor invitation request could not be completed.' })
      }
      return res.status(201).json({
        message: 'Doctor invitation email sent.',
        invitation: {
          id: String(result.invitation.id),
          expiresAt: result.invitation.expiresAt.toISOString(),
        },
      })
    } catch (error) {
      return safeServiceError(error, res)
    }
  })

  router.get('/', ...requireAdmin, async (req, res) => {
    try {
      const result = await doctorInvitationService.listInvitations()
      if (result?.status !== 'listed'
        || !Array.isArray(result.invitations)
        || result.invitations.length > DOCTOR_INVITATION_LIST_LIMIT
        || result.invitations.some(item => !validInvitationRecord(item))) {
        console.error('doctor_invitation_api_failed', { event: 'doctor_invitation_api_failed' })
        return res.status(500).json({ error: 'Doctor invitation request could not be completed.' })
      }
      return res.status(200).json({
        invitations: result.invitations.map(item => ({
          id: item.id,
          email: item.email,
          firstName: item.firstName,
          lastName: item.lastName,
          status: item.status,
          createdAt: item.createdAt,
          expiresAt: item.expiresAt,
          acceptedAt: item.acceptedAt,
          revokedAt: item.revokedAt,
          invitedByUserId: item.invitedByUserId,
          invitedByEmail: item.invitedByEmail,
        })),
      })
    } catch (error) {
      return safeServiceError(error, res)
    }
  })

  router.post('/resend', ...requireAdmin, async (req, res) => {
    if (!validResendBody(req.body)) {
      return res.status(400).json({ error: 'Enter a valid email address.' })
    }

    try {
      const result = await doctorInvitationService.resendInvitation({
        email: req.body.email,
        actorUserId: req.auth.userId,
        ip: requestIp(req),
      })
      if (result?.status === 'not_pending') {
        return res.status(404).json({ error: 'No pending Doctor invitation exists for this email.' })
      }
      if (result?.status !== 'sent'
        || !result.invitation
        || result.invitation.id === undefined
        || !(result.invitation.expiresAt instanceof Date)
        || !Number.isFinite(result.invitation.expiresAt.getTime())) {
        console.error('doctor_invitation_api_failed', { event: 'doctor_invitation_api_failed' })
        return res.status(500).json({ error: 'Doctor invitation request could not be completed.' })
      }
      return res.status(200).json({
        message: 'Doctor invitation email sent.',
        invitation: {
          id: String(result.invitation.id),
          expiresAt: result.invitation.expiresAt.toISOString(),
        },
      })
    } catch (error) {
      return safeServiceError(error, res)
    }
  })

  router.delete('/:invitationId', ...requireAdmin, async (req, res) => {
    if (!validInvitationId(req.params.invitationId)) {
      return res.status(400).json({ error: 'A valid invitation identifier is required.' })
    }

    try {
      const result = await doctorInvitationService.revokeInvitation({
        invitationId: req.params.invitationId,
        actorUserId: req.auth.userId,
        ip: requestIp(req),
      })
      if (result?.status === 'not_revocable') {
        return res.status(404).json({ error: 'Invitation was not found or is no longer revocable.' })
      }
      if (result?.status !== 'revoked') {
        console.error('doctor_invitation_api_failed', { event: 'doctor_invitation_api_failed' })
        return res.status(500).json({ error: 'Doctor invitation request could not be completed.' })
      }
      return res.status(200).json({ message: 'Doctor invitation revoked.' })
    } catch (error) {
      return safeServiceError(error, res)
    }
  })

  router.delete('/', ...requireAdmin, (_req, res) => (
    res.status(400).json({ error: 'A valid invitation identifier is required.' })
  ))

  return router
}

export default createDoctorInvitationsRouter
