import fs from 'node:fs/promises'
import path from 'node:path'
import multer from 'multer'
import { DOCTOR_PHOTO_MAX_BYTES } from '../storage/doctorPhotoStorage.js'

function tempDir(storageDir) {
  return path.join(storageDir, '.tmp')
}

export function createDoctorPhotoUpload({ photoStorage } = {}) {
  if (!photoStorage || typeof photoStorage.storageDir !== 'string') {
    throw new TypeError('A doctor photo storage service is required.')
  }

  const upload = multer({
    storage: multer.diskStorage({
      destination: async (_req, _file, cb) => {
        try {
          const dir = tempDir(photoStorage.storageDir)
          await fs.mkdir(dir, { recursive: true })
          cb(null, dir)
        } catch (error) {
          cb(error)
        }
      },
      filename: (_req, _file, cb) => {
        const suffix = `${Date.now()}-${Math.random().toString(16).slice(2)}`
        cb(null, `upload-${suffix}.tmp`)
      },
    }),
    limits: {
      fileSize: DOCTOR_PHOTO_MAX_BYTES,
      files: 1,
      fields: 0,
      parts: 2,
    },
  }).single('photo')

  return function doctorPhotoUpload(req, res, next) {
    upload(req, res, error => {
      if (!error) return next()
      if (error instanceof multer.MulterError) {
        if (error.code === 'LIMIT_FILE_SIZE') {
          return res.status(413).json({ error: 'The selected image is too large. The maximum upload size is 5 MB.' })
        }
        return res.status(400).json({ error: 'Select a valid JPG, JPEG, PNG, or WebP image to upload.' })
      }
      return next(error)
    })
  }
}

export async function cleanupUploadedFile(file) {
  if (!file?.path) return
  await fs.unlink(file.path).catch(error => {
    if (error?.code !== 'ENOENT') throw error
  })
}

export default createDoctorPhotoUpload