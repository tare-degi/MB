import { Router } from 'express'
import {
  AdminDoctorInputError,
  AdminDoctorNotFoundError,
  AdminDoctorConflictError,
} from '../auth/doctorAdminService.js'

export function createDoctorAdminRouter({
  doctorAdminService,
  authMiddleware,
} = {}) {
  if (!doctorAdminService
    || typeof doctorAdminService.listDoctors !== 'function'
    || typeof doctorAdminService.findDoctorProfile !== 'function') {
    throw new TypeError('A Doctor admin service is required.')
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

  router.get('/', requireAdmin, async (req, res) => {
    const page = req.query?.page
    const limit = req.query?.limit
    const search = typeof req.query?.search === 'string' ? req.query.search.trim() : undefined
    const specialty = typeof req.query?.specialty === 'string' ? req.query.specialty.trim() : undefined
    const status = typeof req.query?.status === 'string' ? req.query.status.trim() : undefined
    const approvalStatus = typeof req.query?.approvalStatus === 'string' ? req.query.approvalStatus.trim() : undefined
    const directoryStatus = typeof req.query?.directoryStatus === 'string' ? req.query.directoryStatus.trim() : undefined
    const sortBy = typeof req.query?.sortBy === 'string' ? req.query.sortBy.trim() : undefined
    const sortOrder = typeof req.query?.sortOrder === 'string' ? req.query.sortOrder.trim() : undefined

    try {
      const result = await doctorAdminService.listDoctors({
        page,
        limit,
        search,
        specialty,
        status,
        approvalStatus,
        directoryStatus,
        sortBy,
        sortOrder,
      })
      return res.status(200).json(result)
    } catch (error) {
      if (error instanceof AdminDoctorInputError) {
        return res.status(400).json({ error: error.message })
      }
      console.error('admin_doctor_listing_failed', { event: 'admin_doctor_listing_failed', error: error?.message })
      return res.status(500).json({ error: 'Doctor list could not be retrieved.' })
    }
  })

  router.get('/:doctorId', requireAdmin, async (req, res) => {
    if (!req.params.doctorId || typeof req.params.doctorId !== 'string'
      || !/^\d+$/.test(req.params.doctorId)) {
      return res.status(400).json({ error: 'A valid doctor identifier is required.' })
    }

    try {
      const profile = await doctorAdminService.findDoctorProfile(req.params.doctorId)
      if (!profile) {
        return res.status(404).json({ error: 'Doctor account was not found.' })
      }
      return res.status(200).json({ doctor: profile, profile })
    } catch (error) {
      if (error instanceof AdminDoctorInputError) {
        return res.status(400).json({ error: error.message })
      }
      console.error('admin_doctor_detail_failed', { event: 'admin_doctor_detail_failed', error: error?.message })
      return res.status(500).json({ error: 'Doctor details could not be retrieved.' })
    }
  })

  router.patch('/:doctorId/status', requireAdmin, async (req, res) => {
    if (!req.params.doctorId || typeof req.params.doctorId !== 'string'
      || !/^\d+$/.test(req.params.doctorId)) {
      return res.status(400).json({ error: 'A valid doctor identifier is required.' })
    }

    const { status } = req.body || {}
    if (!status || typeof status !== 'string') {
      return res.status(400).json({ error: 'Account status is required.' })
    }

    const actorUserId = req.auth?.userId
    const ip = req.ip || null

    try {
      const doctor = await doctorAdminService.updateDoctorStatus({
        doctorId: req.params.doctorId,
        status,
        actorUserId,
        ip,
      })
      return res.status(200).json({ success: true, doctor })
    } catch (error) {
      if (error instanceof AdminDoctorInputError) {
        return res.status(400).json({ error: error.message })
      }
      if (error instanceof AdminDoctorNotFoundError) {
        return res.status(404).json({ error: error.message })
      }
      if (error instanceof AdminDoctorConflictError) {
        return res.status(409).json({ error: error.message })
      }
      console.error('admin_doctor_status_update_failed', { event: 'admin_doctor_status_update_failed', error: error?.message })
      return res.status(500).json({ error: 'Doctor account status could not be updated.' })
    }
  })

  router.patch('/:doctorId/approval', requireAdmin, async (req, res) => {
    if (!req.params.doctorId || typeof req.params.doctorId !== 'string'
      || !/^\d+$/.test(req.params.doctorId)) {
      return res.status(400).json({ error: 'A valid doctor identifier is required.' })
    }

    const { approvalStatus, approvalNotes } = req.body || {}
    if (!approvalStatus || typeof approvalStatus !== 'string') {
      return res.status(400).json({ error: 'Approval status is required.' })
    }

    const actorUserId = req.auth?.userId
    const ip = req.ip || null

    try {
      const doctor = await doctorAdminService.reviewDoctorApproval({
        doctorId: req.params.doctorId,
        approvalStatus,
        approvalNotes,
        actorUserId,
        ip,
      })
      return res.status(200).json({ success: true, doctor })
    } catch (error) {
      if (error instanceof AdminDoctorInputError) {
        return res.status(400).json({ error: error.message })
      }
      if (error instanceof AdminDoctorNotFoundError) {
        return res.status(404).json({ error: error.message })
      }
      if (error instanceof AdminDoctorConflictError) {
        return res.status(409).json({ error: error.message })
      }
      console.error('admin_doctor_approval_update_failed', { event: 'admin_doctor_approval_update_failed', error: error?.message })
      return res.status(500).json({ error: 'Doctor approval status could not be updated.' })
    }
  })

  router.patch('/:doctorId/directory-status', requireAdmin, async (req, res) => {
    if (!req.params.doctorId || typeof req.params.doctorId !== 'string'
      || !/^\d+$/.test(req.params.doctorId)) {
      return res.status(400).json({ error: 'A valid doctor identifier is required.' })
    }

    const { directoryStatus } = req.body || {}
    if (!directoryStatus || typeof directoryStatus !== 'string') {
      return res.status(400).json({ error: 'Directory status is required.' })
    }

    const actorUserId = req.auth?.userId
    const ip = req.ip || null

    try {
      const doctor = await doctorAdminService.updateDoctorDirectoryStatus({
        doctorId: req.params.doctorId,
        directoryStatus,
        actorUserId,
        ip,
      })
      return res.status(200).json({ success: true, doctor })
    } catch (error) {
      if (error instanceof AdminDoctorInputError) {
        return res.status(400).json({ error: error.message })
      }
      if (error instanceof AdminDoctorNotFoundError) {
        return res.status(404).json({ error: error.message })
      }
      if (error instanceof AdminDoctorConflictError) {
        return res.status(409).json({ error: error.message })
      }
      console.error('admin_doctor_directory_status_update_failed', { event: 'admin_doctor_directory_status_update_failed', error: error?.message })
      return res.status(500).json({ error: 'Doctor directory status could not be updated.' })
    }
  })

  return router
}

export const createAdminDoctorsRouter = createDoctorAdminRouter
export default createDoctorAdminRouter