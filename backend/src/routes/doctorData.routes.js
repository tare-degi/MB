import { Router } from 'express'
import {
  DoctorProfessionalProfileInputError,
  DoctorProfilePhotoError,
} from '../auth/doctorDataService.js'
import { createDoctorDataRateLimiters } from '../middleware/requestRateLimiter.js'
import { cleanupUploadedFile, createDoctorPhotoUpload } from '../middleware/doctorPhotoUpload.js'

export function createDoctorDataRouter({
  doctorDataService,
  authMiddleware,
  rateLimiters = createDoctorDataRateLimiters(),
  photoStorage = null,
} = {}) {
  if (!doctorDataService || typeof doctorDataService.getOwnProfile !== 'function'
    || typeof doctorDataService.updateOrdinaryProfile !== 'function') {
    throw new TypeError('A Doctor data service is required.')
  }
  if (!authMiddleware || typeof authMiddleware.authenticate !== 'function'
    || typeof authMiddleware.requireRole !== 'function') {
    throw new TypeError('Authentication middleware is required.')
  }
  if (!rateLimiters?.profileSubmission) {
    throw new TypeError('Doctor data rate limiters are required.')
  }

  const router = Router()
  // authenticate() already rejects unsafe methods without a valid CSRF token,
  // so the write route inherits CSRF protection from this chain.
  const requireDoctor = [authMiddleware.authenticate, authMiddleware.requireRole('doctor')]
  const photoUpload = photoStorage ? createDoctorPhotoUpload({ photoStorage }) : null

  router.get('/me', ...requireDoctor, async (req, res) => {
    const profile = await doctorDataService.getOwnProfile(req.auth.userId)
    if (!profile) return res.status(404).json({ error: 'Doctor profile not found.' })
    return res.status(200).json(profile)
  })

  router.put('/professional-profile', ...requireDoctor, rateLimiters.profileSubmission, async (req, res) => {
    try {
      const result = await doctorDataService.updateOrdinaryProfile(req.auth.userId, req.body)
      if (!result) return res.status(404).json({ error: 'Doctor profile not found.' })
      return res.status(200).json(result)
    } catch (error) {
      if (error instanceof DoctorProfessionalProfileInputError) {
        return res.status(400).json({ error: error.message })
      }
      throw error
    }
  })

  router.post('/profile-photo',
    ...requireDoctor,
    rateLimiters.photoUpload ?? rateLimiters.profileSubmission,
    (req, res, next) => {
      if (!photoUpload || typeof doctorDataService.uploadProfilePhoto !== 'function') {
        return res.status(503).json({ error: 'Profile photo uploads are not available.' })
      }
      return photoUpload(req, res, next)
    },
    async (req, res) => {
      try {
        const result = await doctorDataService.uploadProfilePhoto(req.auth.userId, req.file)
        return res.status(200).json(result)
      } catch (error) {
        await cleanupUploadedFile(req.file)
        if (error instanceof DoctorProfilePhotoError) {
          return res.status(error.status).json({ error: error.message })
        }
        throw error
      }
    },
  )

  router.delete('/profile-photo',
    ...requireDoctor,
    rateLimiters.photoRemoval ?? rateLimiters.profileSubmission,
    async (req, res) => {
      try {
        if (typeof doctorDataService.removeProfilePhoto !== 'function') {
          return res.status(503).json({ error: 'Profile photo removal is not available.' })
        }
        const result = await doctorDataService.removeProfilePhoto(req.auth.userId)
        if (!result) return res.status(404).json({ error: 'Doctor profile not found.' })
        return res.status(200).json(result)
      } catch (error) {
        if (error instanceof DoctorProfilePhotoError) {
          return res.status(error.status).json({ error: error.message })
        }
        throw error
      }
    },
  )

  return router
}

export default createDoctorDataRouter
