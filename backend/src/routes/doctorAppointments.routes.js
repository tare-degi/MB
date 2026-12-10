import { Router } from 'express'
import { DoctorAppointmentError } from '../auth/doctorAppointmentService.js'

const RESCHEDULE_ALLOWED_KEYS = new Set(['scheduledDate', 'scheduledTime', 'reason'])

export function createDoctorAppointmentsRouter({ doctorAppointmentService, authMiddleware } = {}) {
  if (!doctorAppointmentService
    || typeof doctorAppointmentService.listOwnAppointments !== 'function'
    || typeof doctorAppointmentService.getOwnAppointment !== 'function'
    || typeof doctorAppointmentService.updateOwnAppointmentStatus !== 'function') {
    throw new TypeError('A Doctor appointment service is required.')
  }
  if (!authMiddleware || typeof authMiddleware.authenticate !== 'function'
    || typeof authMiddleware.requireRole !== 'function') {
    throw new TypeError('Authentication middleware is required.')
  }

  const router = Router()
  const requireDoctor = [authMiddleware.authenticate, authMiddleware.requireRole('doctor')]

  router.get('/appointments', ...requireDoctor, async (req, res) => {
    const filters = {}
    if (req.query.status) filters.status = req.query.status
    if (req.query.from) filters.fromDate = req.query.from
    if (req.query.to) filters.toDate = req.query.to
    if (req.query.search) filters.search = req.query.search

    const appointments = await doctorAppointmentService.listOwnAppointments(req.auth.userId, filters)
    return res.status(200).json({ appointments })
  })

  router.get('/appointments/:appointmentId', ...requireDoctor, async (req, res) => {
    const appointment = await doctorAppointmentService.getOwnAppointment(req.auth.userId, req.params.appointmentId)
    if (!appointment) return res.status(404).json({ error: 'Appointment not found.' })
    return res.status(200).json({ appointment })
  })

  router.patch('/appointments/:appointmentId/status', ...requireDoctor, async (req, res) => {
    if (!req.body || typeof req.body !== 'object' || Array.isArray(req.body)
      || !Object.hasOwn(req.body, 'status')
      || Object.keys(req.body).some(k => k !== 'status' && k !== 'reason')) {
      return res.status(400).json({ error: 'Provide a status field.' })
    }

    try {
      const result = await doctorAppointmentService.updateOwnAppointmentStatus(
        req.auth.userId,
        req.params.appointmentId,
        req.body.status,
        { reason: req.body.reason ?? null }
      )
      return res.status(200).json(result)
    } catch (error) {
      if (error instanceof DoctorAppointmentError) {
        return res.status(error.status).json({ error: error.message })
      }
      throw error
    }
  })

  router.post('/appointments/:appointmentId/reschedule', ...requireDoctor, async (req, res, next) => {
    if (!req.body || typeof req.body !== 'object' || Array.isArray(req.body)) {
      return res.status(400).json({ error: 'Provide a reschedule payload.' })
    }
    for (const key of Object.keys(req.body)) {
      if (!RESCHEDULE_ALLOWED_KEYS.has(key)) {
        return res.status(400).json({ error: `Unsupported field: ${key}.` })
      }
    }

    try {
      const result = await doctorAppointmentService.rescheduleAppointment({
        doctorId: req.auth.userId,
        appointmentId: req.params.appointmentId,
        scheduledDate: req.body.scheduledDate,
        scheduledTime: req.body.scheduledTime,
        reason: req.body.reason ?? null,
      })
      return res.status(201).json(result)
    } catch (error) {
      if (error instanceof DoctorAppointmentError) {
        return res.status(error.status).json({ error: error.message, code: error.code })
      }
      return next(error)
    }
  })

  return router
}

export default createDoctorAppointmentsRouter
