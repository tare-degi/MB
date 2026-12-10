import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import {
  createPatientClinicRegistrationDocumentStorage,
} from '../src/storage/patientClinicRegistrationDocumentStorage.js'

function pdfBuffer() {
  return Buffer.from([0x25, 0x50, 0x44, 0x46, ...Buffer.from('-1.4\n% test content')])
}

function jpegBuffer() {
  return Buffer.from([
    0xFF, 0xD8, 0xFF, 0xE0, 0x00, 0x10, ...Buffer.from('JFIF\0'), 0x01, 0x01, 0x00, 0x00, 0x01, 0x00, 0x01, 0x00, 0x00,
    0xFF, 0xD9,
  ])
}

function pngBuffer() {
  const signature = Buffer.from([0x89, 0x50, 0x4E, 0x47, 0x0D, 0x0A, 0x1A, 0x0A])
  return Buffer.concat([signature, Buffer.alloc(20), Buffer.from('IEND'), Buffer.alloc(4)])
}

async function createTempStorage(t, options = {}) {
  const storageDir = await fs.mkdtemp(path.join(os.tmpdir(), 'carepoint-pcr-doc-'))
  t.after(() => fs.rm(storageDir, { recursive: true, force: true }))
  let seq = 0
  const storage = createPatientClinicRegistrationDocumentStorage({
    storageDir,
    ...options,
  })
  return { storageDir, storage }
}

test('PCRI storage accepts valid PDF, JPEG, and PNG documents', async t => {
  const { storage } = await createTempStorage(t)

  const pdf = storage.storeDocument(pdfBuffer(), 'card.pdf', 'application/pdf', '1')
  assert.equal(pdf.mimeType, 'application/pdf')
  assert.equal(pdf.fileExtension, 'pdf')
  assert.ok(pdf.storageKey.startsWith('pcr_'))
  assert.equal(pdf.sizeBytes, pdfBuffer().length)

  const jpg = storage.storeDocument(jpegBuffer(), 'photo.jpg', 'image/jpeg', '1')
  assert.equal(jpg.mimeType, 'image/jpeg')
  assert.equal(jpg.fileExtension, 'jpg')

  const png = storage.storeDocument(pngBuffer(), 'scan.png', 'image/png', '1')
  assert.equal(png.mimeType, 'image/png')
  assert.equal(png.fileExtension, 'png')
})

test('PCRI storage rejects unsupported media types', async t => {
  const { storage } = await createTempStorage(t)

  assert.throws(
    () => storage.storeDocument(Buffer.from('text'), 'file.txt', 'text/plain', '1'),
    /Unsupported media type/
  )
})

test('PCRI storage rejects invalid file signatures', async t => {
  const { storage } = await createTempStorage(t)

  // PDF extension but JPEG signature
  assert.throws(
    () => storage.storeDocument(jpegBuffer(), 'fake.pdf', 'application/pdf', '1'),
    /File signature does not match/
  )
})

test('PCRI storage enforces 5 MB maximum file size', async t => {
  const { storage } = await createTempStorage(t)

  const oversized = Buffer.alloc(5 * 1024 * 1024 + 1)
  assert.throws(
    () => storage.storeDocument(oversized, 'big.pdf', 'application/pdf', '1'),
    /size must be between 1 and/
  )
})

test('PCRI storage rejects empty files', async t => {
  const { storage } = await createTempStorage(t)

  assert.throws(
    () => storage.storeDocument(Buffer.alloc(0), 'empty.pdf', 'application/pdf', '1'),
    /size must be between 1 and/
  )
})

test('PCRI storage generates opaque storage keys', async t => {
  const { storage } = await createTempStorage(t)

  const doc = storage.storeDocument(pdfBuffer(), 'card.pdf', 'application/pdf', '1')
  assert.match(doc.storageKey, /^pcr_[a-f0-9]{32}$/)
  assert.notEqual(doc.storageKey, 'card.pdf')
})

test('PCRI storage prevents path traversal in storage keys', async t => {
  const { storage } = await createTempStorage(t)

  assert.throws(
    () => storage.getDocument('../../../etc/passwd', '1'),
    /Invalid storage key/
  )
  assert.throws(
    () => storage.unlinkDocument('../../../etc/passwd'),
    /Invalid storage key/
  )
})

test('PCRI storage retrieves stored documents by key', async t => {
  const { storage } = await createTempStorage(t)

  const stored = storage.storeDocument(pdfBuffer(), 'card.pdf', 'application/pdf', '1')
  const retrieved = storage.getDocument(stored.storageKey, '1')

  assert.ok(retrieved)
  assert.equal(retrieved.storageKey, stored.storageKey)
  assert.equal(retrieved.sizeBytes, stored.sizeBytes)
  assert.equal(retrieved.mimeType, 'application/pdf')
  assert.ok(Buffer.isBuffer(retrieved.buffer))
})

test('PCRI storage returns null for missing documents', async t => {
  const { storage } = await createTempStorage(t)

  const result = storage.getDocument('pcr_nonexistentkey0000000000000000', '1')
  assert.equal(result, null)
})

test('PCRI storage unlinks documents by key', async t => {
  const { storage } = await createTempStorage(t)

  const stored = storage.storeDocument(pdfBuffer(), 'card.pdf', 'application/pdf', '1')
  assert.ok(storage.getDocument(stored.storageKey, '1'))

  const unlinked = storage.unlinkDocument(stored.storageKey)
  assert.equal(unlinked, true)

  const afterUnlink = storage.getDocument(stored.storageKey, '1')
  assert.equal(afterUnlink, null)
})

test('PCRI storage directory is outside static/build paths', async t => {
  const { storage } = await createTempStorage(t)
  assert.ok(!storage.storageDir.includes('static'))
  assert.ok(!storage.storageDir.includes('build'))
})

test('PCRI storage listDocuments returns stored filenames cleanly in ESM', async t => {
  const { storage } = await createTempStorage(t)
  assert.deepEqual(storage.listDocuments(), [])

  const doc = storage.storeDocument(pdfBuffer(), 'card.pdf', 'application/pdf', '1')
  const files = storage.listDocuments()
  assert.deepEqual(files, [`${doc.storageKey}.pdf`])
})
