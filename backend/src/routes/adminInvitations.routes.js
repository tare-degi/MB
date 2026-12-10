import { Router } from 'express'
import {
  AdminInvitationAuthorizationError,
  AdminInvitationConflictError,
  AdminInvitationDeliveryError,
  AdminInvitationInputError,
} from '../auth/adminInvitationService.js'
import { PasswordPolicyError } from '../auth/password.js'
import { createRequestRateLimiter } from '../middleware/requestRateLimiter.js'

const EMAIL_PATTERN = /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/
const MAX_DATABASE_ID = 9_223_372_036_854_775_807n
const ALLOWED_CREATE_FIELDS = new Set(['fullName', 'email'])
const INVALID_INVITATION_RESPONSE = Object.freeze({
  code: 'admin_invitation_invalid',
  error: 'This invitation is invalid, expired, or no longer usable.',
})

export function createAdminInvitationAcceptanceRateLimiters({ now = Date.now } = {}) {
  return Object.freeze({
    validate: createRequestRateLimiter({
      windowMs: 15 * 60 * 1000,
      ipLimit: 60,
      now,
    }),
    accept: createRequestRateLimiter({
      windowMs: 15 * 60 * 1000,
      ipLimit: 10,
      now,
    }),
  })
}

function requestIp(req) {
  return typeof req.ip === 'string' && req.ip ? req.ip : null
}

function validCreateBody(body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) return false
  if (Object.keys(body).some(key => !ALLOWED_CREATE_FIELDS.has(key))) return false
  if (typeof body.fullName !== 'string'
    || body.fullName.length > 200
    || /[\r\n\0]/.test(body.fullName)
    || body.fullName.trim().split(/\s+/u).filter(Boolean).length < 2) {
    return false
  }
  if (typeof body.email !== 'string'
    || body.email.length > 254
    || /[\r\n\0]/.test(body.email)
    || !EMAIL_PATTERN.test(body.email.replace(/^ +| +$/g, '').toLowerCase())) {
    return false
  }
  return true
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

function safeServiceError(error, res) {
  if (error instanceof AdminInvitationInputError) {
    return res.status(400).json({ error: error.message })
  }
  if (error instanceof AdminInvitationAuthorizationError) {
    return res.status(403).json({ error: 'Access denied.' })
  }
  if (error instanceof AdminInvitationConflictError) {
    return res.status(409).json({ error: error.message })
  }
  if (error instanceof AdminInvitationDeliveryError) {
    return res.status(503).json({ error: error.message })
  }
  console.error('admin_invitation_api_failed', { event: 'admin_invitation_api_failed' })
  return res.status(500).json({ error: 'Admin invitation request could not be completed.' })
}

export function createAdminInvitationsRouter({
  adminInvitationService,
  adminInvitationAcceptanceService,
  authMiddleware,
  acceptanceRateLimiters = createAdminInvitationAcceptanceRateLimiters(),
} = {}) {
  if (!adminInvitationService
    || typeof adminInvitationService.createInvitation !== 'function'
    || typeof adminInvitationService.revokeInvitation !== 'function') {
    throw new TypeError('An Admin invitation service is required.')
  }
  if (!authMiddleware
    || typeof authMiddleware.authenticate !== 'function'
    || typeof authMiddleware.requireRole !== 'function') {
    throw new TypeError('Authentication middleware is required.')
  }
  if (adminInvitationAcceptanceService
    && (typeof adminInvitationAcceptanceService.validateInvitation !== 'function'
      || typeof adminInvitationAcceptanceService.acceptInvitation !== 'function')) {
    throw new TypeError('An Admin invitation acceptance service is required.')
  }
  if (!acceptanceRateLimiters?.validate || !acceptanceRateLimiters?.accept) {
    throw new TypeError('Admin invitation acceptance rate limiters are required.')
  }

  const router = Router()
  const requireSuperAdmin = [
    authMiddleware.authenticate,
    authMiddleware.requireRole('super_admin'),
  ]

  if (adminInvitationAcceptanceService) {
    router.post('/validate', acceptanceRateLimiters.validate, async (req, res) => {
      if (!req.body || typeof req.body !== 'object' || Array.isArray(req.body)
        || Object.keys(req.body).some(key => key !== 'token')
        || typeof req.body.token !== 'string'
        || req.body.token.length < 22
        || req.body.token.length > 172) {
        return res.status(400).json(INVALID_INVITATION_RESPONSE)
      }

      try {
        const result = await adminInvitationAcceptanceService.validateInvitation({
          token: req.body.token,
        })
        if (result?.status === 'valid'
          && result.invitation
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
        if (['invalid', 'expired', 'already_accepted'].includes(result?.status)) {
          return res.status(200).json({
            valid: false,
            status: result.status === 'expired' ? 'expired' : 'invalid',
          })
        }
        console.error('admin_invitation_validation_api_failed', {
          event: 'admin_invitation_validation_api_failed',
        })
        return res.status(500).json({ error: 'Invitation validation could not be completed.' })
      } catch {
        console.error('admin_invitation_validation_api_failed', {
          event: 'admin_invitation_validation_api_failed',
        })
        return res.status(503).json({ error: 'Invitation validation is temporarily unavailable.' })
      }
    })

    router.post('/accept', acceptanceRateLimiters.accept, async (req, res) => {
      if (!req.body || typeof req.body !== 'object' || Array.isArray(req.body)
        || Object.keys(req.body).some(key => key !== 'token' && key !== 'password')
        || typeof req.body.token !== 'string'
        || req.body.token.length < 22
        || req.body.token.length > 172
        || typeof req.body.password !== 'string') {
        return res.status(400).json(INVALID_INVITATION_RESPONSE)
      }

      try {
        const result = await adminInvitationAcceptanceService.acceptInvitation({
          token: req.body.token,
          password: req.body.password,
        })
        if (result?.status === 'accepted' && result.user?.role === 'ADMIN') {
          return res.status(201).json({
            message: 'Admin account created. Sign in with your password and complete email OTP verification.',
            user: {
              id: String(result.user.id),
              email: result.user.email,
              name: result.user.name,
              role: 'ADMIN',
            },
          })
        }
        if (result?.status === 'account_exists') {
          return res.status(409).json({
            code: 'admin_invitation_account_exists',
            error: 'An account already exists for this invitation.',
          })
        }
        if (['invalid', 'expired', 'already_accepted'].includes(result?.status)) {
          return res.status(400).json(INVALID_INVITATION_RESPONSE)
        }
        console.error('admin_invitation_acceptance_api_failed', {
          event: 'admin_invitation_acceptance_api_failed',
        })
        return res.status(500).json({ error: 'Admin account registration could not be completed.' })
      } catch (error) {
        if (error instanceof PasswordPolicyError) {
          return res.status(400).json({
            error: error.message,
            validationErrors: error.validationErrors,
          })
        }
        console.error('admin_invitation_acceptance_api_failed', {
          event: 'admin_invitation_acceptance_api_failed',
        })
        return res.status(500).json({ error: 'Admin account registration could not be completed.' })
      }
    })
  }

  router.post('/', ...requireSuperAdmin, async (req, res) => {
    if (!validCreateBody(req.body)) {
      return res.status(400).json({ error: 'Provide a valid full name and email address.' })
    }

    try {
      const result = await adminInvitationService.createInvitation({
        fullName: req.body.fullName,
        email: req.body.email,
        actorUserId: req.auth.userId,
        ip: requestIp(req),
      })
      if (result?.status !== 'sent'
        || !result.invitation
        || result.invitation.id === undefined
        || !(result.invitation.expiresAt instanceof Date)
        || !Number.isFinite(result.invitation.expiresAt.getTime())) {
        console.error('admin_invitation_api_failed', { event: 'admin_invitation_api_failed' })
        return res.status(500).json({ error: 'Admin invitation request could not be completed.' })
      }
      return res.status(201).json({
        message: 'Admin invitation email sent.',
        invitation: {
          id: String(result.invitation.id),
          expiresAt: result.invitation.expiresAt.toISOString(),
        },
      })
    } catch (error) {
      return safeServiceError(error, res)
    }
  })

  router.delete('/:invitationId', ...requireSuperAdmin, async (req, res) => {
    if (!validInvitationId(req.params.invitationId)) {
      return res.status(400).json({ error: 'A valid invitation identifier is required.' })
    }

    try {
      const result = await adminInvitationService.revokeInvitation({
        invitationId: req.params.invitationId,
        actorUserId: req.auth.userId,
        ip: requestIp(req),
      })
      if (result?.status === 'not_revocable') {
        return res.status(404).json({ error: 'Invitation was not found or is no longer revocable.' })
      }
      if (result?.status !== 'revoked') {
        console.error('admin_invitation_api_failed', { event: 'admin_invitation_api_failed' })
        return res.status(500).json({ error: 'Admin invitation request could not be completed.' })
      }
      return res.status(200).json({ message: 'Admin invitation revoked.' })
    } catch (error) {
      return safeServiceError(error, res)
    }
  })

  router.delete('/', ...requireSuperAdmin, (_req, res) => (
    res.status(400).json({ error: 'A valid invitation identifier is required.' })
  ))

  return router
}

export default createAdminInvitationsRouter
