import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import {
  createQualificationDocumentStorage,
  inspectQualificationDocumentBuffer,
  isQualificationStorageKey,
  canAccessQualificationDocument,
  QUALIFICATION_DOCUMENT_MAX_BYTES,
  _qualificationStorageTestUtils,
} from '../src/storage/qualificationDocumentStorage.js'

function pdfBuffer(extra = '') {
  return Buffer.concat([Buffer.from('%PDF-1.4\n%'), Buffer.from(extra || 'test')])
}

function jpegBuffer() {
  return Buffer.from([
    0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, ...Buffer.from('JFIF\0'), 0x01, 0x01, 0x00, 0x00, 0x01, 0x00, 0x01, 0x00, 0x00,
    0xff, 0xd9,
  ])
}

function pngBuffer() {
  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])
  const ihdrData = Buffer.alloc(13)
  ihdrData.writeUInt32BE(16, 0)
  ihdrData.writeUInt32BE(16, 4)
  ihdrData[8] = 8; ihdrData[9] = 2
  return Buffer.concat([signature, Buffer.alloc(4), Buffer.from('IHDR'), ihdrData, Buffer.alloc(4), Buffer.alloc(4), Buffer.from('IEND'), Buffer.alloc(4)])
}

async function createTempStorage(t, options = {}) {
  const storageDir = await fs.mkdtemp(path.join(os.tmpdir(), 'carepoint-qual-doc-'))
  t.after(() => fs.rm(storageDir, { recursive: true, force: true }))
  let seq = 0
  const storage = createQualificationDocumentStorage({
    storageDir,
    now: () => 1700000000000,
    randomKey: () => `opaqueStorageKeyForTest${String(++seq).padStart(12, '0')}`,
    ...options,
  })
  return { storageDir, storage }
}

async function streamToBuffer(stream) {
  const chunks = []
  for await (const chunk of stream) chunks.push(Buffer.from(chunk))
  return Buffer.concat(chunks)
}

function keySegments(key) {
  return [key.slice(0, 2), key.slice(2, 4), key]
}

async function canCreateSymlink(t, baseDir) {
  const target = path.join(baseDir, 'target-file')
  const link = path.join(baseDir, 'link-file')
  await fs.writeFile(target, 'x')
  try {
    await fs.symlink(target, link)
    return true
  } catch (error) {
    if (['EPERM', 'EACCES', 'ENOTSUP', 'EINVAL'].includes(error?.code)) {
      t.skip(`symlink test skipped: ${error.code}${process.platform === 'win32' ? ' (Windows may require elevated privileges/Developer Mode)' : ''}`)
      return false
    }
    throw error
  }
}

test('accepts valid PDF, JPG/JPEG, and PNG qualification documents', async t => {
  const { storage } = await createTempStorage(t)
  const pdf = await storage.storeBuffer(pdfBuffer(), { filename: 'degree.pdf', mimeType: 'application/pdf' })
  assert.equal(pdf.kind, 'pdf')
  assert.equal(pdf.mimeType, 'application/pdf')
  assert.equal(isQualificationStorageKey(pdf.storageKey), true)

  const jpg = await storage.storeBuffer(jpegBuffer(), { filename: 'license.jpg', mimeType: 'image/jpeg' })
  assert.equal(jpg.kind, 'jpeg')
  const jpeg = await storage.storeBuffer(jpegBuffer(), { filename: 'license.jpeg', mimeType: 'image/jpg' })
  assert.equal(jpeg.kind, 'jpeg')
  const png = await storage.storeBuffer(pngBuffer(), { filename: 'cert.png', mimeType: 'image/png' })
  assert.equal(png.kind, 'png')
})

test('rejects invalid signatures, unsupported formats, and extension/MIME/signature mismatches', async t => {
  const { storage } = await createTempStorage(t)

  await assert.rejects(
    () => storage.storeBuffer(Buffer.from('not a real document'), { filename: 'fake.pdf', mimeType: 'application/pdf' }),
    error => error.code === 'invalid_signature',
  )
  await assert.rejects(
    () => storage.storeBuffer(pdfBuffer(), { filename: 'notes.txt', mimeType: 'text/plain' }),
    error => error.code === 'unsupported_format',
  )
  await assert.rejects(
    () => storage.storeBuffer(pdfBuffer(), { filename: 'degree.png', mimeType: 'image/png' }),
    error => error.code === 'signature_mismatch',
  )
  await assert.rejects(
    () => storage.storeBuffer(jpegBuffer(), { filename: 'photo.jpg', mimeType: 'application/pdf' }),
    error => error.code === 'signature_mismatch',
  )
})

test('enforces the 5 MB per-document limit', async t => {
  const { storage } = await createTempStorage(t)
  const tooLarge = Buffer.concat([Buffer.from('%PDF-1.4\n'), Buffer.alloc(QUALIFICATION_DOCUMENT_MAX_BYTES)])
  await assert.rejects(() => storage.storeBuffer(tooLarge, { filename: 'big.pdf', mimeType: 'application/pdf' }), error => error.code === 'too_large')
})

test('generates opaque server storage keys and rejects unsafe keys/path traversal attempts', async t => {
  const { storage } = await createTempStorage(t)
  const stored = await storage.storeBuffer(pdfBuffer(), { filename: 'doc.pdf' })
  assert.equal(stored.storageKey.includes('/'), false)
  assert.equal(stored.storageKey.includes('\\'), false)
  assert.equal(stored.storageKey.includes('..'), false)
  assert.equal(isQualificationStorageKey(stored.storageKey), true)

  for (const unsafe of ['../etc/passwd', '..\\secret', '/abs/path', 'short', 'has spaces', 'a'.repeat(129)]) {
    assert.equal(isQualificationStorageKey(unsafe), false)
    await assert.rejects(() => storage.retrieve(unsafe), /Invalid qualification document key/)
    await assert.rejects(() => storage.removeByKey(unsafe), /Invalid qualification document key/)
  }
})

test('stores and retrieves private documents safely without exposing storage paths', async t => {
  const { storage } = await createTempStorage(t)
  const source = pdfBuffer('retrieve-me')
  const stored = await storage.storeBuffer(source, { filename: 'doc.pdf', mimeType: 'application/pdf' })
  const retrieved = await storage.retrieve(stored.storageKey)
  assert.ok(retrieved)
  assert.equal(retrieved.storageKey, stored.storageKey)
  assert.equal('path' in retrieved, false)
  assert.equal('filePath' in retrieved, false)
  assert.equal(retrieved.size, source.length)
  const data = await streamToBuffer(retrieved.stream)
  assert.deepEqual(data, source)
})

test('returns null for missing documents', async t => {
  const { storage } = await createTempStorage(t)
  const missing = await storage.retrieve('opaqueStorageKeyMissing000000000001')
  assert.equal(missing, null)
})

test('cleans up temp files after failed writes and preserves historical stored documents', async t => {
  const { storageDir, storage } = await createTempStorage(t)

  const failingRandom = { call: 0 }
  const failingStorage = createQualificationDocumentStorage({
    storageDir,
    now: () => 1700000000001,
    randomKey: () => {
      failingRandom.call += 1
      return failingRandom.call === 1 ? '../bad_key_for_test________' : `opaqueStorageKeyForTest${String(failingRandom.call).padStart(12, '0')}`
    },
  })
  await assert.rejects(() => failingStorage.storeBuffer(pdfBuffer(), { filename: 'doc.pdf' }), /unsafe value/)
  const tmpFiles = await fs.readdir(path.join(storageDir, '.tmp')).catch(() => [])
  assert.equal(tmpFiles.length, 0)

  const first = await storage.storeBuffer(pdfBuffer('first-version'), { filename: 'doc.pdf' })
  const second = await storage.storeBuffer(pdfBuffer('second-version'), { filename: 'doc.pdf' })
  assert.notEqual(first.storageKey, second.storageKey)
  const firstRetrieved = await streamToBuffer((await storage.retrieve(first.storageKey)).stream)
  const secondRetrieved = await streamToBuffer((await storage.retrieve(second.storageKey)).stream)
  assert.deepEqual(firstRetrieved, pdfBuffer('first-version'))
  assert.deepEqual(secondRetrieved, pdfBuffer('second-version'))
})

test('cleanupTempFile refuses paths outside the temp directory', async t => {
  const { storageDir, storage } = await createTempStorage(t)
  const outside = path.join(storageDir, 'outside.tmp')
  await fs.writeFile(outside, 'x')
  await storage.cleanupTempFile(outside)
  await assert.doesNotReject(fs.access(outside))
  await storage.cleanupTempFile(path.join(storageDir, '.tmp', '..', 'outside.tmp'))
  await assert.doesNotReject(fs.access(outside))
})

test('storage service access boundary allows owner and admin/super_admin only', () => {
  assert.equal(canAccessQualificationDocument({ actorRole: 'doctor', actorUserId: '10', ownerUserId: '10' }), true)
  assert.equal(canAccessQualificationDocument({ actorRole: 'admin', actorUserId: '99', ownerUserId: '10' }), true)
  assert.equal(canAccessQualificationDocument({ actorRole: 'super_admin', actorUserId: '99', ownerUserId: '10' }), true)
  assert.equal(canAccessQualificationDocument({ actorRole: 'doctor', actorUserId: '11', ownerUserId: '10' }), false)
  assert.equal(canAccessQualificationDocument({ actorRole: 'patient', actorUserId: '11', ownerUserId: '10' }), false)
  assert.equal(canAccessQualificationDocument({ actorRole: 'admin', actorUserId: null, ownerUserId: '10' }), false)
})

test('inspectQualificationDocumentBuffer validates actual signatures and metadata consistency', () => {
  assert.equal(inspectQualificationDocumentBuffer(pdfBuffer(), { filename: 'a.pdf', mimeType: 'application/pdf' }).ok, true)
  assert.equal(inspectQualificationDocumentBuffer(jpegBuffer(), { filename: 'a.jpeg', mimeType: 'image/jpeg' }).ok, true)
  assert.equal(inspectQualificationDocumentBuffer(pngBuffer(), { filename: 'a.png', mimeType: 'image/png' }).ok, true)
  assert.equal(inspectQualificationDocumentBuffer(Buffer.from('garbage'), { filename: 'a.pdf' }).code, 'invalid_signature')
  assert.equal(inspectQualificationDocumentBuffer(pdfBuffer(), { filename: 'a.exe' }).code, 'unsupported_format')
  assert.equal(inspectQualificationDocumentBuffer(pdfBuffer(), { filename: 'a.jpg', mimeType: 'image/jpeg' }).code, 'signature_mismatch')
})

test('failed store never deletes a pre-existing target (collision fails safely)', async t => {
  const key = 'opaqueStorageKeyCollision00000001'
  const { storageDir, storage } = await createTempStorage(t, { randomKey: () => key })
  const targetPath = path.join(storageDir, ...keySegments(key))
  await fs.mkdir(path.dirname(targetPath), { recursive: true })
  await fs.writeFile(targetPath, pdfBuffer('historical'))

  await assert.rejects(
    () => storage.storeBuffer(pdfBuffer('new-version'), { filename: 'doc.pdf' }),
    error => error.code === 'storage_key_collision',
  )
  assert.deepEqual(await fs.readFile(targetPath), pdfBuffer('historical'))
})

test('concurrent stores with unique keys preserve all historical documents', async t => {
  let seq = 0
  const { storage } = await createTempStorage(t, {
    randomKey: () => `opaqueStorageConcurrent${String(++seq).padStart(12, '0')}`,
  })
  const payloads = Array.from({ length: 8 }, (_, i) => pdfBuffer(`v${i}`))
  const stored = await Promise.all(payloads.map((buf, i) => storage.storeBuffer(buf, { filename: `doc-${i}.pdf` })))
  const keys = new Set(stored.map(s => s.storageKey))
  assert.equal(keys.size, stored.length)
  for (let i = 0; i < stored.length; i++) {
    const retrieved = await storage.retrieve(stored[i].storageKey)
    assert.ok(retrieved)
    assert.deepEqual(await streamToBuffer(retrieved.stream), payloads[i])
  }
})

test('readHead returns ENOENT for missing valid key and rejects symlinked document paths when reproducible', async t => {
  const { storageDir, storage } = await createTempStorage(t)
  await assert.rejects(() => storage.readHead('opaqueStorageKeyMissing000000000099'), /not found|ENOENT|Qualification document/)

  const key = 'opaqueStorageKeySymlink00000000001'
  const targetPath = path.join(storageDir, ...keySegments(key))
  await fs.mkdir(path.dirname(targetPath), { recursive: true })
  if (!(await canCreateSymlink(t, path.dirname(targetPath)))) return
  const outside = path.join(storageDir, 'outside-secret')
  await fs.writeFile(outside, 'secret')
  await fs.rm(path.join(path.dirname(targetPath), 'link-file')).catch(() => {})
  await fs.symlink(outside, targetPath)
  const retrieved = await storage.retrieve(key)
  assert.equal(retrieved, null)
  // Removing a symlinked key path is refused to avoid following attacker-controlled filesystem state.
  await assert.rejects(() => storage.removeByKey(key), /Invalid qualification document path/)
  await assert.doesNotReject(fs.access(outside))
})

test('symlinked temp root is rejected when reproducible', async t => {
  const storageDir = await fs.mkdtemp(path.join(os.tmpdir(), 'carepoint-qual-doc-'))
  t.after(() => fs.rm(storageDir, { recursive: true, force: true }))
  const outside = await fs.mkdtemp(path.join(os.tmpdir(), 'carepoint-qual-outside-'))
  t.after(() => fs.rm(outside, { recursive: true, force: true }))
  const tmpRoot = path.join(storageDir, '.tmp')
  try {
    await fs.symlink(outside, tmpRoot, process.platform === 'win32' ? 'junction' : 'dir')
  } catch (error) {
    if (['EPERM', 'EACCES', 'ENOTSUP', 'EINVAL'].includes(error?.code)) {
      t.skip(`symlink/junction test skipped: ${error.code}${process.platform === 'win32' ? ' (Windows may require elevated privileges/Developer Mode)' : ''}`)
      return
    }
    throw error
  }
  const storage = createQualificationDocumentStorage({ storageDir, randomKey: () => 'opaqueStorageKeyForTest000000000001' })
  await assert.rejects(() => storage.storeBuffer(pdfBuffer(), { filename: 'doc.pdf' }), /Invalid|path|temporary|qualification/i)
  const outsideFiles = await fs.readdir(outside)
  assert.equal(outsideFiles.length, 0)
})

test('cleanupTempFile ignores symlinked temp entries when reproducible', async t => {
  const { storageDir, storage } = await createTempStorage(t)
  await fs.mkdir(path.join(storageDir, '.tmp'), { recursive: true })
  const outside = path.join(storageDir, 'outside.tmp')
  await fs.writeFile(outside, 'x')
  const link = path.join(storageDir, '.tmp', 'link-file')
  try {
    await fs.symlink(outside, link)
  } catch (error) {
    if (['EPERM', 'EACCES', 'ENOTSUP', 'EINVAL', 'EEXIST'].includes(error?.code)) {
      t.skip(`symlink test skipped: ${error.code}${process.platform === 'win32' ? ' (Windows may require elevated privileges/Developer Mode)' : ''}`)
      return
    }
    throw error
  }
  const result = await storage.cleanupTempFile(link)
  assert.equal(result, false)
  await assert.doesNotReject(fs.access(outside))
})
