import { createHash, randomUUID } from 'node:crypto'
import { mkdirSync, existsSync, writeFileSync, readFileSync, unlinkSync, lstatSync, readdirSync } from 'node:fs'
import { join, resolve, sep } from 'node:path'

const MAX_FILE_SIZE = 5 * 1024 * 1024 // 5 MB

// Magic byte signatures for allowed file types.
const FILE_SIGNATURES = new Map([
  ['application/pdf', [0x25, 0x50, 0x44, 0x46]], // %PDF
  ['image/jpeg', [0xFF, 0xD8, 0xFF]], // JPEG SOI
  ['image/png', [0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A]], // PNG
])

const ALLOWED_EXTENSIONS = new Map([
  ['application/pdf', 'pdf'],
  ['image/jpeg', 'jpg'],
  ['image/png', 'png'],
])

function isSafeStoragePath(storageDir, targetPath) {
  const resolvedDir = resolve(storageDir)
  const resolvedTarget = resolve(targetPath)
  const prefix = resolvedDir.endsWith(sep) ? resolvedDir : `${resolvedDir}${sep}`
  if (!resolvedTarget.startsWith(prefix)) {
    return false
  }
  const relative = resolvedTarget.slice(prefix.length)
  if (!relative || relative.includes('..') || relative.includes('/') || relative.includes('\\')) {
    return false
  }
  return true
}

function validateFileSignature(buffer, mimeType) {
  const expected = FILE_SIGNATURES.get(mimeType)
  if (!expected) return false
  if (buffer.length < expected.length) return false
  for (let i = 0; i < expected.length; i++) {
    if (buffer[i] !== expected[i]) return false
  }
  return true
}

function sanitizeOriginalFilename(originalFilename, fallbackExtension) {
  if (typeof originalFilename !== 'string') {
    return `document.${fallbackExtension}`
  }
  const base = originalFilename.split(/[\\/]/).pop()?.replace(/[\r\n\0]/g, '').trim() ?? ''
  if (!base) {
    return `document.${fallbackExtension}`
  }
  return base.slice(0, 200)
}

function generateStorageKey() {
  return `pcr_${createHash('sha256').update(`${Date.now()}-${randomUUID()}`).digest('hex').slice(0, 32)}`
}

/** Private document storage for PCRI attachments.
 *
 * Files are stored outside static/build directories. Only opaque storage keys
 * are ever exposed. File signatures are validated against the actual buffer,
 * not the client-supplied MIME type. Path traversal and symlink attacks are
 * prevented by resolving and confining every path inside the storage root.
 * On Windows, the storage root must be a real directory (not a symlink or
 * reparse point); otherwise operations fail closed.
 */
export function createPatientClinicRegistrationDocumentStorage({
  storageDir = join(process.cwd(), 'private', 'pcr_documents'),
  maxFileSize = MAX_FILE_SIZE,
} = {}) {
  const resolvedStorageDir = resolve(storageDir)

  if (!existsSync(resolvedStorageDir)) {
    try {
      mkdirSync(resolvedStorageDir, { recursive: true })
    } catch {
      throw new Error('Cannot create PCRI document storage directory.')
    }
  }

  let dirStat
  try {
    dirStat = lstatSync(resolvedStorageDir)
  } catch {
    throw new Error('PCRI document storage directory is not accessible.')
  }
  if (dirStat.isSymbolicLink() || !dirStat.isDirectory()) {
    throw new Error('PCRI document storage path must be a real directory.')
  }

  return Object.freeze({
    /** Store a document buffer and return metadata. */
    storeDocument(buffer, originalFilename, mimeType, userId) {
      if (!Buffer.isBuffer(buffer)) {
        throw new TypeError('Document buffer must be a Buffer.')
      }
      if (buffer.length === 0 || buffer.length > maxFileSize) {
        throw new TypeError(`Document size must be between 1 and ${maxFileSize} bytes.`)
      }
      if (!FILE_SIGNATURES.has(mimeType)) {
        throw new TypeError('Unsupported media type. Only PDF, JPEG, and PNG are allowed.')
      }
      if (!validateFileSignature(buffer, mimeType)) {
        throw new TypeError('File signature does not match the declared media type.')
      }

      const fileExtension = ALLOWED_EXTENSIONS.get(mimeType)
      const storageKey = generateStorageKey()
      const filePath = join(resolvedStorageDir, `${storageKey}.${fileExtension}`)

      if (!isSafeStoragePath(resolvedStorageDir, filePath)) {
        throw new Error('Unsafe storage path detected.')
      }

      try {
        writeFileSync(filePath, buffer, { flag: 'wx' })
      } catch (error) {
        throw new Error(`Failed to store document: ${error.message}`)
      }

      const sha256Hex = createHash('sha256').update(buffer).digest('hex')

      return {
        storageKey,
        originalFilename: sanitizeOriginalFilename(originalFilename, fileExtension),
        mimeType,
        fileExtension,
        sizeBytes: buffer.length,
        sha256Hex,
      }
    },

    /** Retrieve a document buffer by storage key. */
    getDocument(storageKey, requestingUserId) {
      if (typeof storageKey !== 'string' || !storageKey.trim()) {
        throw new TypeError('Storage key is required.')
      }
      if (!/^[a-z0-9_]+$/.test(storageKey)) {
        throw new TypeError('Invalid storage key.')
      }

      for (const fileExtension of ALLOWED_EXTENSIONS.values()) {
        const filePath = join(resolvedStorageDir, `${storageKey}.${fileExtension}`)
        if (!isSafeStoragePath(resolvedStorageDir, filePath)) {
          continue
        }
        if (!existsSync(filePath)) continue
        try {
          const stat = lstatSync(filePath)
          if (stat.isSymbolicLink() || !stat.isFile()) continue
          const buffer = readFileSync(filePath)
          const detectedMime = Array.from(FILE_SIGNATURES.entries()).find(([, sig]) => {
            if (buffer.length < sig.length) return false
            for (let i = 0; i < sig.length; i++) {
              if (buffer[i] !== sig[i]) return false
            }
            return true
          })?.[0] ?? 'application/octet-stream'

          return {
            storageKey,
            buffer,
            originalFilename: `document.${fileExtension}`,
            mimeType: detectedMime,
            sizeBytes: buffer.length,
          }
        } catch {
          continue
        }
      }
      return null
    },

    /** List document filenames in the storage directory. */
    listDocuments() {
      try {
        if (!existsSync(resolvedStorageDir)) return []
        return readdirSync(resolvedStorageDir).filter(entry => {
          const entryPath = join(resolvedStorageDir, entry)
          if (!isSafeStoragePath(resolvedStorageDir, entryPath)) return false
          try {
            const stat = lstatSync(entryPath)
            return !stat.isSymbolicLink() && stat.isFile()
          } catch {
            return false
          }
        })
      } catch {
        return []
      }
    },

    /** Physically unlink a stored document file (unused while physical cleanup is disabled). */
    unlinkDocument(storageKey) {
      if (typeof storageKey !== 'string' || !storageKey.trim()) {
        throw new TypeError('Storage key is required.')
      }
      if (!/^[a-z0-9_]+$/.test(storageKey)) {
        throw new TypeError('Invalid storage key.')
      }
      let unlinked = false
      for (const fileExtension of ALLOWED_EXTENSIONS.values()) {
        const filePath = join(resolvedStorageDir, `${storageKey}.${fileExtension}`)
        if (!isSafeStoragePath(resolvedStorageDir, filePath)) {
          continue
        }
        if (existsSync(filePath)) {
          try {
            const stat = lstatSync(filePath)
            if (stat.isSymbolicLink() || !stat.isFile()) continue
            unlinkSync(filePath)
            unlinked = true
          } catch {
            // File may already be gone; continue.
          }
        }
      }
      return unlinked
    },

    get storageDir() {
      return resolvedStorageDir
    },
    get maxFileSize() {
      return maxFileSize
    },
  })
}

export default createPatientClinicRegistrationDocumentStorage
