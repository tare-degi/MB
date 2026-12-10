import { Router } from 'express'
import { PatientAppointmentError } from '../auth/patientAppointmentService.js'
import { createRequestRateLimiter } from '../middleware/requestRateLimiter.js'

const ALLOWED_BODY_KEYS = new Set([
  'doctorId',
  'specialtyId',
  'scheduledDate',
  'scheduledTime',
  'visitType',
  'consultationMode',
  'reason',
])

export function createPatientAppointmentsRouter({
  patientAppointmentService,
  authMiddleware,
  bookingRateLimiter = null,
} = {}) {
  if (!patientAppointmentService
    || typeof patientAppointmentService.createAppointment !== 'function') {
    throw new TypeError('A patient appointment service is required.')
  }
  if (!authMiddleware
    || typeof authMiddleware.authenticate !== 'function'
    || typeof authMiddleware.requireRole !== 'function') {
    throw new TypeError('Authentication middleware is required.')
  }

  const router = Router()
  const limiter = bookingRateLimiter ?? createRequestRateLimiter({
    windowMs: 15 * 60 * 1000,
    ipLimit: 30,
  })
  const requirePatient = [authMiddleware.authenticate, authMiddleware.requireRole('patient')]

  router.post('/appointments', ...requirePatient, limiter, async (req, res, next) => {
    if (!req.body || typeof req.body !== 'object' || Array.isArray(req.body)) {
      return res.status(400).json({ error: 'Provide an appointment booking payload.' })
    }

    for (const key of Object.keys(req.body)) {
      if (!ALLOWED_BODY_KEYS.has(key)) {
        return res.status(400).json({ error: `Unsupported field: ${key}.` })
      }
    }

    try {
      const appointment = await patientAppointmentService.createAppointment({
        patientId: req.auth.userId,
        doctorId: req.body.doctorId,
        specialtyId: req.body.specialtyId ?? null,
        scheduledDate: req.body.scheduledDate,
        scheduledTime: req.body.scheduledTime,
        visitType: req.body.visitType ?? 'first_visit',
        consultationMode: req.body.consultationMode ?? 'in_person',
        reason: req.body.reason,
        ip: req.ip ?? null,
      })
      return res.status(201).json({ appointment })
    } catch (error) {
      if (error instanceof PatientAppointmentError) {
        return res.status(error.status).json({ error: error.message, code: error.code })
      }
      return next(error)
    }
  })

  return router
}

export default createPatientAppointmentsRouter
