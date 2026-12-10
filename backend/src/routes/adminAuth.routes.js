import { Router } from 'express'
import { AdminLoginError } from '../auth/adminAuthService.js'
import { AdminTwoFactorDeliveryError } from '../auth/adminTwoFactorService.js'
import { createAdminAuthRateLimiters } from '../middleware/requestRateLimiter.js'

const INVALID_2FA_RESPONSE = {
  code: 'admin_2fa_invalid',
  error: 'This verification code is invalid or no longer usable. Request a new code and try again.',
}
const INVALID_CHALLENGE_RESPONSE = {
  code: 'admin_2fa_invalid',
  error: 'This sign-in attempt is no longer valid. Start sign-in again.',
}

function requestIp(req) {
  return typeof req.ip === 'string' && req.ip ? req.ip : null
}

/**
 * Administrator sign-in is intentionally split into two unauthenticated steps:
 * password verification issues an email OTP challenge, and only a successful
 * OTP verification creates a server session. No cookie is set by /login.
 */
export function createAdminAuthRouter({
  adminAuthService,
  rateLimiters = createAdminAuthRateLimiters(),
} = {}) {
  if (!adminAuthService
    || typeof adminAuthService.login !== 'function'
    || typeof adminAuthService.verifyTwoFactor !== 'function'
    || typeof adminAuthService.resendTwoFactor !== 'function') {
    throw new TypeError('An administrator authentication service is required.')
  }
  if (!rateLimiters?.login || !rateLimiters?.twoFactor
    || !rateLimiters?.resend || !rateLimiters?.resendCooldown) {
    throw new TypeError('Administrator authentication rate limiters are required.')
  }

  const router = Router()

  router.post('/login', rateLimiters.login, async (req, res) => {
    try {
      const result = await adminAuthService.login({
        email: req.body?.email,
        password: req.body?.password,
        ip: requestIp(req),
      })
      return res.status(200).json(result)
    } catch (error) {
      if (error instanceof AdminLoginError) {
        return res.status(401).json({ error: error.message })
      }
      if (error instanceof AdminTwoFactorDeliveryError) {
        return res.status(503).json({ error: error.message })
      }
      throw error
    }
  })

  router.post('/verify-2fa', rateLimiters.twoFactor, async (req, res) => {
    const result = await adminAuthService.verifyTwoFactor({
      challenge: req.body?.challenge,
      code: req.body?.code,
      rememberMe: req.body?.rememberMe === true,
      response: res,
      ip: requestIp(req),
    })
    if (result.status === 'verified') {
      return res.status(200).json({ user: result.user })
    }
    if (result.status === 'expired') {
      return res.status(400).json({
        code: 'admin_2fa_expired',
        error: 'This verification code has expired. Request a new code or start sign-in again.',
      })
    }
    if (result.status === 'attempt_limit') {
      return res.status(400).json({
        code: 'admin_2fa_attempt_limit',
        error: 'The maximum number of attempts was reached. Request a new code or start sign-in again.',
      })
    }
    return res.status(400).json(INVALID_2FA_RESPONSE)
  })

  router.post('/resend-2fa', rateLimiters.resendCooldown, rateLimiters.resend, async (req, res) => {
    try {
      const result = await adminAuthService.resendTwoFactor({
        challenge: req.body?.challenge,
        ip: requestIp(req),
      })
      if (result.status === 'sent') {
        return res.status(202).json({
          challenge: result.challenge,
          expiresAt: result.expiresAt,
          codeLength: result.codeLength,
          message: 'A new verification code has been sent to your email.',
        })
      }
      if (result.status === 'cooldown') {
        res.set('Retry-After', String(result.retryAfterSeconds))
        return res.status(429).json({
          code: 'admin_2fa_resend_cooldown',
          error: 'Please wait before requesting another verification code.',
        })
      }
      return res.status(400).json(INVALID_CHALLENGE_RESPONSE)
    } catch (error) {
      if (error instanceof AdminTwoFactorDeliveryError) {
        return res.status(503).json({ error: error.message })
      }
      throw error
    }
  })

  return router
}

export default createAdminAuthRouter
