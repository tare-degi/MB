import { Router } from 'express'
import { DoctorLoginError } from '../auth/doctorAuthService.js'
import { createDoctorAuthRateLimiters } from '../middleware/requestRateLimiter.js'

const ALLOWED_LOGIN_FIELDS = new Set(['email', 'password', 'rememberMe'])

function validLoginBody(body) {
  return Boolean(body
    && typeof body === 'object'
    && !Array.isArray(body)
    && Object.keys(body).every(key => ALLOWED_LOGIN_FIELDS.has(key))
    && typeof body.email === 'string'
    && body.email.length > 0
    && body.email.length <= 254
    && !/[\r\n\0]/.test(body.email)
    && /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(body.email.trim())
    && typeof body.password === 'string'
    && body.password.length > 0
    && (!Object.hasOwn(body, 'rememberMe') || typeof body.rememberMe === 'boolean'))
}

export function createDoctorAuthRouter({
  doctorAuthService,
  rateLimiters = createDoctorAuthRateLimiters(),
} = {}) {
  if (!doctorAuthService || typeof doctorAuthService.login !== 'function') {
    throw new TypeError('A Doctor authentication service is required.')
  }
  if (!rateLimiters?.login) {
    throw new TypeError('Doctor authentication rate limiters are required.')
  }

  const router = Router()

  router.post('/login', rateLimiters.login, async (req, res) => {
    if (!validLoginBody(req.body)) {
      return res.status(400).json({ error: 'Provide a valid email address and password.' })
    }

    try {
      const result = await doctorAuthService.login({
        email: req.body.email,
        password: req.body.password,
        rememberMe: req.body.rememberMe === true,
        response: res,
        ip: typeof req.ip === 'string' ? req.ip : null,
      })
      if (!result?.user || result.user.role !== 'DOCTOR') {
        throw new Error('Doctor authentication service returned an invalid user.')
      }
      return res.status(200).json({ user: result.user })
    } catch (error) {
      if (error instanceof DoctorLoginError) {
        return res.status(401).json({ error: error.message })
      }
      throw error
    }
  })

  return router
}

export default createDoctorAuthRouter
