import { createReadStream } from 'node:fs'
import fs from 'node:fs/promises'
import path from 'node:path'
import { randomBytes } from 'node:crypto'
import { fileURLToPath } from 'node:url'

const PHOTO_URL_PREFIX = '/api/doctors/photos/'
const SAFE_FILENAME = /^[a-zA-Z0-9_-]+\.(?:jpg|jpeg|png|webp)$/i
const MIME_TYPES = {
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.png': 'image/png',
  '.webp': 'image/webp',
}

export const DOCTOR_PHOTO_MAX_BYTES = 5 * 1024 * 1024
export const DOCTOR_PHOTO_MAX_DIMENSION = 4096
export const DOCTOR_PHOTO_ALLOWED_TYPES = new Set(['image/jpeg', 'image/png', 'image/webp'])

function defaultStorageDir() {
  return path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../storage/doctor-photos')
}

function signatureKind(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 12) return null
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) return 'jpeg'
  if (buffer[0] === 0x89 && buffer[1] === 0x50 && buffer[2] === 0x4e && buffer[3] === 0x47
    && buffer[4] === 0x0d && buffer[5] === 0x0a && buffer[6] === 0x1a && buffer[7] === 0x0a) return 'png'
  if (buffer.toString('ascii', 0, 4) === 'RIFF' && buffer.toString('ascii', 8, 12) === 'WEBP') return 'webp'
  return null
}

function jpegDimensions(buffer) {
  if (buffer.length < 4 || buffer[0] !== 0xff || buffer[1] !== 0xd8) return null
  let offset = 2
  while (offset + 9 < buffer.length) {
    if (buffer[offset] !== 0xff) return null
    let marker = buffer[offset + 1]
    offset += 2
    while (marker === 0xff && offset < buffer.length) marker = buffer[offset++]
    if (marker === 0xd8 || marker === 0xd9) continue
    if (marker >= 0xd0 && marker <= 0xd7) continue
    if (offset + 2 > buffer.length) return null
    const length = buffer.readUInt16BE(offset)
    if (length < 2 || offset + length > buffer.length) return null
    const isSof = (marker >= 0xc0 && marker <= 0xc3) || (marker >= 0xc5 && marker <= 0xc7)
      || (marker >= 0xc9 && marker <= 0xcb) || (marker >= 0xcd && marker <= 0xcf)
    if (isSof) {
      if (length < 7) return null
      return { height: buffer.readUInt16BE(offset + 3), width: buffer.readUInt16BE(offset + 5) }
    }
    offset += length
  }
  return null
}

function pngDimensions(buffer) {
  if (buffer.length < 24) return null
  return { width: buffer.readUInt32BE(16), height: buffer.readUInt32BE(20) }
}

function webpDimensions(buffer) {
  if (buffer.length < 30 || buffer.toString('ascii', 0, 4) !== 'RIFF' || buffer.toString('ascii', 8, 12) !== 'WEBP') return null
  const chunk = buffer.toString('ascii', 12, 16)
  if (chunk === 'VP8X' && buffer.length >= 30) {
    const width = 1 + buffer[24] + (buffer[25] << 8) + (buffer[26] << 16)
    const height = 1 + buffer[27] + (buffer[28] << 8) + (buffer[29] << 16)
    return { width, height }
  }
  if (chunk === 'VP8 ' && buffer.length >= 30) {
    // Lossy VP8 bitstream: key frame starts at payload byte 10 of chunk data.
    const start = 20
    if (buffer[start] !== 0x9d || buffer[start + 1] !== 0x01 || buffer[start + 2] !== 0x2a) return null
    return { width: buffer.readUInt16LE(start + 3) & 0x3fff, height: buffer.readUInt16LE(start + 5) & 0x3fff }
  }
  if (chunk === 'VP8L' && buffer.length >= 25 && buffer[20] === 0x2f) {
    const bits = buffer.readUInt32LE(21)
    return { width: (bits & 0x3fff) + 1, height: ((bits >> 14) & 0x3fff) + 1 }
  }
  return null
}

export function inspectImageBuffer(buffer) {
  const kind = signatureKind(buffer)
  if (!kind) return null
  const dimensions = kind === 'jpeg' ? jpegDimensions(buffer)
    : kind === 'png' ? pngDimensions(buffer)
      : webpDimensions(buffer)
  if (!dimensions || !Number.isInteger(dimensions.width) || !Number.isInteger(dimensions.height)) return null
  if (dimensions.width < 1 || dimensions.height < 1) return null
  if (dimensions.width > DOCTOR_PHOTO_MAX_DIMENSION || dimensions.height > DOCTOR_PHOTO_MAX_DIMENSION) return null
  const extension = kind === 'jpeg' ? '.jpg' : `.${kind}`
  return Object.freeze({ kind, extension, mimeType: MIME_TYPES[extension], ...dimensions })
}

export function photoUrlToFilename(photoUrl) {
  if (typeof photoUrl !== 'string') return null
  let pathname = photoUrl
  if (/^https?:\/\//i.test(photoUrl)) {
    try { pathname = new URL(photoUrl).pathname } catch { return null }
  }
  if (!pathname.startsWith(PHOTO_URL_PREFIX)) return null
  const filename = pathname.slice(PHOTO_URL_PREFIX.length)
  if (!filename || filename.includes('/') || filename.includes('\\') || filename.includes('\0') || !SAFE_FILENAME.test(filename)) return null
  return filename
}

export function createDoctorPhotoStorage({
  storageDir = defaultStorageDir(),
  photoUrlPrefix = PHOTO_URL_PREFIX,
  now = () => Date.now(),
  random = () => randomBytes(8).toString('hex'),
} = {}) {
  const root = path.resolve(storageDir)

  async function ensureDir() {
    await fs.mkdir(root, { recursive: true })
  }

  function buildFilename(extension) {
    const ext = String(extension).toLowerCase()
    if (!MIME_TYPES[ext]) throw new TypeError('Unsupported photo extension.')
    return `doctor-photo-${now()}-${random()}${ext}`
  }

  function resolveSafeFilename(filename) {
    if (!SAFE_FILENAME.test(filename)) throw new TypeError('Invalid photo filename.')
    const resolved = path.resolve(root, filename)
    const relative = path.relative(root, resolved)
    if (relative.startsWith('..') || path.isAbsolute(relative)) throw new TypeError('Invalid photo path.')
    return resolved
  }

  return Object.freeze({
    storageDir: root,
    photoUrlPrefix,
    maxBytes: DOCTOR_PHOTO_MAX_BYTES,
    inspectImage: inspectImageBuffer,

    async createUploadTarget(extension) {
      await ensureDir()
      const filename = buildFilename(extension)
      const target = resolveSafeFilename(filename)
      return Object.freeze({ filename, path: target, photoUrl: `${photoUrlPrefix}${filename}` })
    },

    async readHead(filePath, bytes = 64 * 1024) {
      const handle = await fs.open(filePath, 'r')
      try {
        const buffer = Buffer.alloc(bytes)
        const { bytesRead } = await handle.read(buffer, 0, bytes, 0)
        return buffer.subarray(0, bytesRead)
      } finally {
        await handle.close()
      }
    },

    async moveFile(fromPath, toPath) {
      const from = path.resolve(fromPath)
      const to = path.resolve(toPath)
      const relative = path.relative(root, to)
      if (relative.startsWith('..') || path.isAbsolute(relative)) throw new TypeError('Invalid photo path.')
      try {
        await fs.rename(from, to)
      } catch (error) {
        if (error?.code !== 'EXDEV') throw error
        await fs.copyFile(from, to)
        await fs.unlink(from).catch(unlinkError => {
          if (unlinkError?.code !== 'ENOENT') throw unlinkError
        })
      }
    },

    async removeFile(filePath) {
      if (typeof filePath !== 'string' || !filePath) return
      const resolved = path.resolve(filePath)
      const relative = path.relative(root, resolved)
      if (relative.startsWith('..') || path.isAbsolute(relative)) return
      await fs.unlink(resolved).catch(error => {
        if (error?.code !== 'ENOENT') throw error
      })
    },

    async removeByPhotoUrl(photoUrl) {
      const filename = photoUrlToFilename(photoUrl)
      if (!filename) return
      await this.removeFile(resolveSafeFilename(filename))
    },

    async openPublicPhoto(photoUrl) {
      const filename = photoUrlToFilename(photoUrl)
      if (!filename) return null
      const filePath = resolveSafeFilename(filename)
      try {
        const stat = await fs.stat(filePath)
        if (!stat.isFile()) return null
        const mimeType = MIME_TYPES[path.extname(filename).toLowerCase()] ?? 'application/octet-stream'
        return Object.freeze({
          mimeType,
          size: stat.size,
          stream: createReadStream(filePath),
        })
      } catch (error) {
        if (error?.code === 'ENOENT') return null
        throw error
      }
    },
  })
}

export default createDoctorPhotoStorage