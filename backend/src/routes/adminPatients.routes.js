import { Router } from 'express'
import {
  AdminPatientInputError,
  AdminPatientNotFoundError,
} from '../auth/patientAdminService.js'

export function createAdminPatientsRouter({
  patientAdminService,
  authMiddleware,
} = {}) {
  if (!patientAdminService
    || typeof patientAdminService.listPatients !== 'function'
    || typeof patientAdminService.findPatientProfile !== 'function'
    || typeof patientAdminService.listPatientAppointments !== 'function') {
    throw new TypeError('A Patient admin service is required.')
  }
  if (!authMiddleware
    || typeof authMiddleware.authenticate !== 'function'
    || typeof authMiddleware.requireRole !== 'function') {
    throw new TypeError('Authentication middleware is required.')
  }

  const router = Router()
  const requireAdmin = [
    authMiddleware.authenticate,
    authMiddleware.requireRole('admin', 'super_admin'),
  ]

  const VALID_STATUSES = new Set(['active', 'inactive', 'suspended', 'pending', 'deleted'])

  router.get('/', requireAdmin, async (req, res) => {
    const page = req.query?.page
    const limit = req.query?.limit
    const search = typeof req.query?.search === 'string' ? req.query.search.trim() : undefined
    const status = typeof req.query?.status === 'string' ? req.query.status : undefined
    const sortBy = typeof req.query?.sortBy === 'string' ? req.query.sortBy : undefined
    const sortOrder = typeof req.query?.sortOrder === 'string' ? req.query.sortOrder : undefined

    if (status !== undefined && !VALID_STATUSES.has(status)) {
      return res.status(400).json({ error: 'Invalid status filter.' })
    }

    try {
      const result = await patientAdminService.listPatients({
        page,
        limit,
        search,
        status,
        sortBy,
        sortOrder,
      })
      return res.status(200).json(result)
    } catch (error) {
      if (error instanceof AdminPatientInputError) {
        return res.status(400).json({ error: error.message })
      }
      console.error('admin_patient_listing_failed', { event: 'admin_patient_listing_failed' })
      return res.status(500).json({ error: 'Patient list could not be retrieved.' })
    }
  })

  router.get('/stats', requireAdmin, async (req, res) => {
    try {
      const stats = await patientAdminService.getPatientStats()
      return res.status(200).json({ stats })
    } catch (error) {
      console.error('admin_patient_stats_failed', { event: 'admin_patient_stats_failed' })
      return res.status(500).json({ error: 'Patient statistics could not be retrieved.' })
    }
  })

  router.patch('/:patientId/status', requireAdmin, async (req, res) => {
    const { patientId } = req.params
    if (!patientId || typeof patientId !== 'string' || !/^\d+$/.test(patientId)) {
      return res.status(400).json({ error: 'A valid patient identifier is required.' })
    }
    const { status, reason } = req.body || {}
    if (!status || typeof status !== 'string') {
      return res.status(400).json({ error: 'A valid status is required.' })
    }

    try {
      const patient = await patientAdminService.updatePatientStatus({
        userId: patientId,
        status,
        actorUserId: req.session?.userId || null,
        ip: req.ip || null,
        reason,
      })
      return res.status(200).json({ patient })
    } catch (error) {
      if (error instanceof AdminPatientInputError) {
        return res.status(400).json({ error: error.message })
      }
      if (error instanceof AdminPatientNotFoundError) {
        return res.status(404).json({ error: error.message })
      }
      console.error('admin_patient_status_update_failed', { event: 'admin_patient_status_update_failed' })
      return res.status(500).json({ error: 'Patient status could not be updated.' })
    }
  })

  router.get('/:patientId', requireAdmin, async (req, res) => {
    if (!req.params.patientId || typeof req.params.patientId !== 'string'
      || !/^\d+$/.test(req.params.patientId)) {
      return res.status(400).json({ error: 'A valid patient identifier is required.' })
    }

    try {
      const profile = await patientAdminService.findPatientProfile(req.params.patientId)
      if (!profile) {
        return res.status(404).json({ error: 'Patient account was not found.' })
      }
      return res.status(200).json({ patient: profile })
    } catch (error) {
      if (error instanceof AdminPatientInputError) {
        return res.status(400).json({ error: error.message })
      }
      console.error('admin_patient_detail_failed', { event: 'admin_patient_detail_failed' })
      return res.status(500).json({ error: 'Patient details could not be retrieved.' })
    }
  })

  router.get('/:patientId/appointments', requireAdmin, async (req, res) => {
    if (!req.params.patientId || typeof req.params.patientId !== 'string'
      || !/^\d+$/.test(req.params.patientId)) {
      return res.status(400).json({ error: 'A valid patient identifier is required.' })
    }

    try {
      const appointments = await patientAdminService.listPatientAppointments(req.params.patientId)
      return res.status(200).json({ appointments })
    } catch (error) {
      console.error('admin_patient_appointments_failed', { event: 'admin_patient_appointments_failed' })
      return res.status(500).json({ error: 'Patient appointments could not be retrieved.' })
    }
  })

  return router
}

export default createAdminPatientsRouter
