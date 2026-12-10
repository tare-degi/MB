import { constants as fsConstants, createReadStream } from 'node:fs'
import fs from 'node:fs/promises'
import path from 'node:path'
import { randomBytes } from 'node:crypto'
import { fileURLToPath } from 'node:url'

export const QUALIFICATION_DOCUMENT_MAX_BYTES = 5 * 1024 * 1024
export const QUALIFICATION_DOCUMENT_ALLOWED_EXTENSIONS = Object.freeze(['.pdf', '.jpg', '.jpeg', '.png'])
export const QUALIFICATION_DOCUMENT_ALLOWED_MIME_TYPES = Object.freeze([
  'application/pdf',
  'image/jpeg',
  'image/png',
])

const EXTENSION_TO_KIND = Object.freeze({
  '.pdf': 'pdf',
  '.jpg': 'jpeg',
  '.jpeg': 'jpeg',
  '.png': 'png',
})

const KIND_TO_MIME = Object.freeze({
  pdf: 'application/pdf',
  jpeg: 'image/jpeg',
  png: 'image/png',
})

const KIND_TO_EXTENSION = Object.freeze({
  pdf: '.pdf',
  jpeg: '.jpg',
  png: '.png',
})

const MIME_TO_KIND = Object.freeze({
  'application/pdf': 'pdf',
  'image/jpeg': 'jpeg',
  'image/jpg': 'jpeg',
  'image/png': 'png',
})

// Opaque keys are base64url and never derived from user input.
const SAFE_STORAGE_KEY = /^[A-Za-z0-9_-]{32,128}$/

const PATH_ERROR = 'Invalid qualification document path.'
const KEY_ERROR = 'Invalid qualification document key.'
const TEMP_PATH_ERROR = 'Invalid temporary qualification document path.'
const COLLISION_ERROR = 'A qualification document storage collision was detected.'

function defaultStorageDir() {
  const configured = process.env.CAREPOINT_QUALIFICATION_DOCUMENTS_DIR
  if (typeof configured === 'string' && configured.trim()) return path.resolve(configured.trim())
  return path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../../storage/qualification-documents')
}

function signatureKind(buffer) {
  if (!Buffer.isBuffer(buffer) || buffer.length < 4) return null
  if (buffer[0] === 0x25 && buffer[1] === 0x50 && buffer[2] === 0x44 && buffer[3] === 0x46 && buffer[4] === 0x2d) {
    return 'pdf'
  }
  if (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) return 'jpeg'
  if (buffer[0] === 0x89 && buffer[1] === 0x50 && buffer[2] === 0x4e && buffer[3] === 0x47
    && buffer[4] === 0x0d && buffer[5] === 0x0a && buffer[6] === 0x1a && buffer[7] === 0x0a) return 'png'
  return null
}

function normalizeFilenameExtension(filename) {
  if (typeof filename !== 'string' || !filename) return null
  const base = path.basename(filename)
  if (base !== filename || base.includes('\0')) return null
  const ext = path.extname(base).toLowerCase()
  return ext || null
}

function mismatchDetails({ kind, filename, mimeType }) {
  const mismatches = []
  const ext = normalizeFilenameExtension(filename)
  if (ext && EXTENSION_TO_KIND[ext] !== kind) {
    mismatches.push(`filename extension ${ext} does not match detected ${kind} signature`)
  }
  if (typeof mimeType === 'string' && mimeType.trim()) {
    const normalizedMime = mimeType.trim().toLowerCase()
    if (MIME_TO_KIND[normalizedMime] !== kind) {
      mismatches.push(`MIME type ${normalizedMime} does not match detected ${kind} signature`)
    }
  }
  return mismatches
}

export function inspectQualificationDocumentBuffer(buffer, { filename, mimeType, maxBytes = QUALIFICATION_DOCUMENT_MAX_BYTES } = {}) {
  if (!Buffer.isBuffer(buffer)) throw new TypeError('Document buffer is required.')
  if (!Number.isSafeInteger(maxBytes) || maxBytes < 1) throw new TypeError('Document size limit is invalid.')
  if (buffer.length < 1) return Object.freeze({ ok: false, code: 'empty', error: 'The selected file is empty.' })
  if (buffer.length > maxBytes) {
    return Object.freeze({ ok: false, code: 'too_large', error: `The selected file is too large. The maximum upload size is ${Math.floor(maxBytes / (1024 * 1024))} MB.` })
  }

  const ext = normalizeFilenameExtension(filename)
  if (filename != null && typeof filename !== 'string') {
    return Object.freeze({ ok: false, code: 'invalid_filename', error: 'A valid file name is required.' })
  }
  if (ext && !Object.hasOwn(EXTENSION_TO_KIND, ext)) {
    return Object.freeze({ ok: false, code: 'unsupported_format', error: 'Select a PDF, JPG, JPEG, or PNG document.' })
  }
  if (typeof mimeType === 'string' && mimeType.trim()) {
    const normalizedMime = mimeType.trim().toLowerCase()
    if (!Object.hasOwn(MIME_TO_KIND, normalizedMime) && !QUALIFICATION_DOCUMENT_ALLOWED_MIME_TYPES.includes(normalizedMime)) {
      return Object.freeze({ ok: false, code: 'unsupported_format', error: 'Select a PDF, JPG, JPEG, or PNG document.' })
    }
  }

  const kind = signatureKind(buffer)
  if (!kind) {
    return Object.freeze({ ok: false, code: 'invalid_signature', error: 'The file contents do not match a supported PDF, JPG, JPEG, or PNG document.' })
  }

  const mismatches = mismatchDetails({ kind, filename, mimeType })
  if (mismatches.length) {
    return Object.freeze({
      ok: false,
      code: 'signature_mismatch',
      error: 'The file name or type does not match the document contents.',
      detectedKind: kind,
      mismatches: Object.freeze(mismatches),
    })
  }

  return Object.freeze({
    ok: true,
    kind,
    extension: KIND_TO_EXTENSION[kind],
    mimeType: KIND_TO_MIME[kind],
    size: buffer.length,
  })
}

export function isQualificationStorageKey(key) {
  return typeof key === 'string' && SAFE_STORAGE_KEY.test(key)
}

/**
 * Low-level authorization helper for future authenticated services/routes.
 *
 * Security boundary: this is NOT complete route authorization. Future authenticated routes MUST:
 * - obtain actor identity/role from trusted server-side authentication middleware (never client input);
 * - resolve document ownership from server-side database records bound to the requested resource;
 * - enforce account/session eligibility and required Admin security checks (e.g. 2FA policy) per route;
 * - never trust client-supplied actor IDs, owner IDs, roles, or storage keys as authorization;
 * - apply CSRF and qualification rate-limit protections for state-changing/authenticated operations.
 *
 * This helper fails closed for missing/malformed/unexpected inputs.
 */
export function canAccessQualificationDocument({ actorRole, actorUserId, ownerUserId } = {}) {
  const normalizeId = (value) => {
    if (typeof value === 'string' && /^\d+$/.test(value)) return value
    if (typeof value === 'number' && Number.isSafeInteger(value) && value > 0) return String(value)
    if (typeof value === 'bigint' && value > 0n) return value.toString()
    return null
  }
  const actor = normalizeId(actorUserId)
  const owner = normalizeId(ownerUserId)
  if (!actor || !owner) return false
  if (actor === owner) return true
  return typeof actorRole === 'string' && (actorRole === 'admin' || actorRole === 'super_admin')
}

function lexicalWithin(root, target, errorMessage = PATH_ERROR) {
  const relative = path.relative(root, target)
  if (relative === '' || (!relative.startsWith('..') && !path.isAbsolute(relative))) return relative
  throw new TypeError(errorMessage)
}

async function lstatIfExists(filePath) {
  try {
    return await fs.lstat(filePath)
  } catch (error) {
    if (error?.code === 'ENOENT') return null
    throw error
  }
}

async function realpathIfExists(filePath) {
  try {
    return await fs.realpath(filePath)
  } catch (error) {
    if (error?.code === 'ENOENT') return null
    throw error
  }
}

async function assertNoSymlink(filePath, errorMessage = PATH_ERROR) {
  const stat = await lstatIfExists(filePath)
  if (stat?.isSymbolicLink()) throw new TypeError(errorMessage)
  return stat
}

function platformSymlinkSkipReason() {
  if (process.platform === 'win32') {
    // Windows file symlink creation can require elevated privileges/Developer Mode.
    return 'symlink creation is environment-dependent on Windows'
  }
  return null
}

export const _qualificationStorageTestUtils = Object.freeze({
  lexicalWithin,
  platformSymlinkSkipReason,
})

export function createQualificationDocumentStorage({
  storageDir = defaultStorageDir(),
  maxBytes = QUALIFICATION_DOCUMENT_MAX_BYTES,
  now = () => Date.now(),
  randomKey = () => randomBytes(24).toString('base64url'),
} = {}) {
  if (!Number.isSafeInteger(maxBytes) || maxBytes < 1) {
    throw new TypeError('Qualification document storage configuration is invalid.')
  }
  const root = path.resolve(storageDir)
  const tmpRoot = path.join(root, '.tmp')

  async function ensureRootReady() {
    await fs.mkdir(root, { recursive: true })
    const rootStat = await assertNoSymlink(root)
    if (rootStat && !rootStat.isDirectory()) throw new TypeError(PATH_ERROR)
    const rootReal = await fs.realpath(root)
    await fs.mkdir(tmpRoot, { recursive: true })
    const tmpStat = await assertNoSymlink(tmpRoot)
    if (tmpStat && !tmpStat.isDirectory()) throw new TypeError(TEMP_PATH_ERROR)
    const tmpReal = await fs.realpath(tmpRoot)
    lexicalWithin(rootReal, tmpReal, TEMP_PATH_ERROR)
    return Object.freeze({ rootReal, tmpReal })
  }

  function assertKey(key) {
    if (!isQualificationStorageKey(key)) throw new TypeError(KEY_ERROR)
  }

  function resolveKeyPath(key) {
    assertKey(key)
    // Segment by key prefix to avoid oversized directories; key is already opaque and validated.
    const segmentA = key.slice(0, 2)
    const segmentB = key.slice(2, 4)
    const resolved = path.resolve(root, segmentA, segmentB, key)
    lexicalWithin(root, resolved)
    return Object.freeze({ key, segmentA, segmentB, path: resolved, dir: path.dirname(resolved) })
  }

  function resolveTempPath(name) {
    if (typeof name !== 'string' || !/^[A-Za-z0-9._-]{1,200}$/.test(name)) {
      throw new TypeError(TEMP_PATH_ERROR)
    }
    const resolved = path.resolve(tmpRoot, name)
    lexicalWithin(tmpRoot, resolved, TEMP_PATH_ERROR)
    return resolved
  }

  async function ensureSafeDirectory(dirPath, { under }) {
    lexicalWithin(under, dirPath)
    await fs.mkdir(dirPath, { recursive: true })
    const stat = await assertNoSymlink(dirPath)
    if (stat && !stat.isDirectory()) throw new TypeError(PATH_ERROR)
    const real = await fs.realpath(dirPath)
    lexicalWithin(under === root ? await fs.realpath(root) : await fs.realpath(tmpRoot), real)
    return real
  }

  async function assertTargetAbsent(target) {
    const stat = await lstatIfExists(target.path)
    if (!stat) return
    if (stat.isSymbolicLink()) throw new TypeError(PATH_ERROR)
    const error = new Error(COLLISION_ERROR)
    error.code = 'storage_key_collision'
    throw error
  }

  async function removeFile(filePath) {
    if (typeof filePath !== 'string' || !filePath) return false
    try {
      await fs.unlink(filePath)
      return true
    } catch (error) {
      if (error?.code === 'ENOENT') return false
      throw error
    }
  }

  async function moveIntoPlace(fromPath, target) {
    const from = path.resolve(fromPath)
    lexicalWithin(tmpRoot, from, TEMP_PATH_ERROR)
    lexicalWithin(root, target.path)
    await ensureSafeDirectory(target.dir, { under: root })

    // Preserve historical documents: never overwrite an existing target.
    await assertTargetAbsent(target)
    // Defense in depth: reject symlinked temp source before move/copy.
    await assertNoSymlink(from, TEMP_PATH_ERROR)

    try {
      await fs.rename(from, target.path)
    } catch (error) {
      if (error?.code === 'EEXIST' || error?.code === 'EPERM' || error?.code === 'EACCES') {
        // Recheck for existing target/collision; on Windows rename can fail for existing targets.
        const existing = await lstatIfExists(target.path)
        if (existing) {
          const collision = new Error(COLLISION_ERROR)
          collision.code = 'storage_key_collision'
          throw collision
        }
      }
      if (error?.code !== 'EXDEV') throw error
      await fs.copyFile(from, target.path, fsConstants.COPYFILE_EXCL)
      await removeFile(from)
    }
  }

  function generateKey() {
    const key = String(randomKey())
    if (!isQualificationStorageKey(key)) {
      throw new TypeError('Qualification document key generator returned an unsafe value.')
    }
    return key
  }

  async function openVerifiedRegularFile(target) {
    lexicalWithin(root, target.path)
    const lstat = await lstatIfExists(target.path)
    if (!lstat) return null
    if (lstat.isSymbolicLink() || !lstat.isFile()) return null
    const handle = await fs.open(target.path, 'r')
    try {
      const stat = await handle.stat()
      if (!stat.isFile()) {
        await handle.close()
        return null
      }
      // Best-effort realpath containment check; callers still rely on root isolation and opaque keys.
      const real = await fs.realpath(target.path).catch(() => null)
      if (real) lexicalWithin(await fs.realpath(root), real)
      return { handle, stat }
    } catch (error) {
      await handle.close().catch(() => {})
      throw error
    }
  }

  return Object.freeze({
    storageDir: root,
    tempDir: tmpRoot,
    maxBytes,
    inspectDocument: (buffer, options) => inspectQualificationDocumentBuffer(buffer, { maxBytes, ...options }),
    canAccess: canAccessQualificationDocument,
    isStorageKey: isQualificationStorageKey,

    async createTempPath(prefix = 'upload') {
      await ensureRootReady()
      const safePrefix = /^[A-Za-z0-9_-]{1,40}$/.test(prefix) ? prefix : 'upload'
      const name = `${safePrefix}-${now()}-${randomBytes(8).toString('hex')}.tmp`
      const filePath = resolveTempPath(name)
      await assertNoSymlink(filePath, TEMP_PATH_ERROR)
      return Object.freeze({ name, path: filePath })
    },

    async storeBuffer(buffer, options = {}) {
      const inspection = inspectQualificationDocumentBuffer(buffer, { maxBytes, ...options })
      if (!inspection.ok) {
        const error = new Error(inspection.error)
        error.code = inspection.code
        error.inspection = inspection
        throw error
      }
      await ensureRootReady()
      const temp = await this.createTempPath('doc')
      let tempCreated = false
      let moved = false
      const key = generateKey()
      const target = resolveKeyPath(key)

      try {
        await assertTargetAbsent(target)
        await fs.writeFile(temp.path, buffer, { flag: 'wx' })
        tempCreated = true
        await moveIntoPlace(temp.path, target)
        moved = true
      } catch (error) {
        if (tempCreated && !moved) await removeFile(temp.path)
        // Do not remove target on failure: this operation must never delete pre-existing historical documents.
        throw error
      }

      return Object.freeze({
        storageKey: key,
        kind: inspection.kind,
        extension: inspection.extension,
        mimeType: inspection.mimeType,
        size: inspection.size,
      })
    },

    async storeFile(filePath, options = {}) {
      if (typeof filePath !== 'string' || !filePath) throw new TypeError('A source file path is required.')
      const source = path.resolve(filePath)
      const stat = await fs.stat(source)
      if (!stat.isFile()) throw new TypeError('A source file is required.')
      if (stat.size > maxBytes) {
        const error = new Error(`The selected file is too large. The maximum upload size is ${Math.floor(maxBytes / (1024 * 1024))} MB.`)
        error.code = 'too_large'
        throw error
      }
      const handle = await fs.open(source, 'r')
      try {
        const buffer = Buffer.alloc(stat.size)
        await handle.read(buffer, 0, stat.size, 0)
        return await this.storeBuffer(buffer, options)
      } finally {
        await handle.close()
      }
    },

    async retrieve(key) {
      await ensureRootReady()
      const target = resolveKeyPath(key)
      const verified = await openVerifiedRegularFile(target)
      if (!verified) return null
      const { handle, stat } = verified
      try {
        return Object.freeze({
          storageKey: key,
          size: stat.size,
          stream: createReadStream(target.path, { fd: handle, start: 0, autoClose: true }),
        })
      } catch (error) {
        await handle.close().catch(() => {})
        throw error
      }
    },

    async readHead(key, bytes = 8) {
      await ensureRootReady()
      const target = resolveKeyPath(key)
      const verified = await openVerifiedRegularFile(target)
      if (!verified) {
        const error = new Error('Qualification document not found.')
        error.code = 'ENOENT'
        throw error
      }
      const { handle } = verified
      try {
        const buffer = Buffer.alloc(bytes)
        const { bytesRead } = await handle.read(buffer, 0, bytes, 0)
        return buffer.subarray(0, bytesRead)
      } finally {
        await handle.close()
      }
    },

    async removeByKey(key) {
      // Internal cleanup primitive. Normal qualification history must preserve documents.
      await ensureRootReady()
      const target = resolveKeyPath(key)
      lexicalWithin(root, target.path)
      const stat = await lstatIfExists(target.path)
      if (!stat) return false
      if (stat.isSymbolicLink()) throw new TypeError(PATH_ERROR)
      if (!stat.isFile()) throw new TypeError(PATH_ERROR)
      return removeFile(target.path)
    },

    async cleanupTempFile(filePath) {
      if (typeof filePath !== 'string' || !filePath) return false
      const resolved = path.resolve(filePath)
      try {
        lexicalWithin(tmpRoot, resolved, TEMP_PATH_ERROR)
      } catch {
        return false
      }
      const stat = await lstatIfExists(resolved)
      if (!stat) return false
      if (stat.isSymbolicLink() || !stat.isFile()) return false
      return removeFile(resolved)
    },
  })
}

export default createQualificationDocumentStorage
