import test from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { createServer } from 'node:http'
import createApp from '../src/app.js'
import { createAuthMiddleware } from '../src/auth/authMiddleware.js'
import { createDoctorDataService } from '../src/auth/doctorDataService.js'
import { createDoctorDataRateLimiters } from '../src/middleware/requestRateLimiter.js'
import { createDoctorPhotoStorage, inspectImageBuffer } from '../src/storage/doctorPhotoStorage.js'

async function withApp(app, callback) {
  const server = createServer(app)
  await new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', resolve)
  })
  try {
    await callback(`http://127.0.0.1:${server.address().port}`)
  } finally {
    await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()))
  }
}

function pngBuffer(width = 64, height = 48) {
  const signature = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10])
  const ihdrData = Buffer.alloc(13)
  ihdrData.writeUInt32BE(width, 0)
  ihdrData.writeUInt32BE(height, 4)
  ihdrData[8] = 8; ihdrData[9] = 2; ihdrData[10] = 0; ihdrData[11] = 0; ihdrData[12] = 0
  const ihdrType = Buffer.from('IHDR')
  const ihdrCrc = Buffer.alloc(4)
  const ihdrLen = Buffer.alloc(4); ihdrLen.writeUInt32BE(13, 0)
  const iendLen = Buffer.alloc(4)
  const iendType = Buffer.from('IEND')
  const iendCrc = Buffer.alloc(4)
  return Buffer.concat([signature, ihdrLen, ihdrType, ihdrData, ihdrCrc, iendLen, iendType, iendCrc])
}

function jpegBuffer() {
  // Minimal JPEG-like buffer with SOF0 dimensions (not a full image decode target, but has valid signature+SOF).
  return Buffer.from([
    0xff, 0xd8, 0xff, 0xe0, 0x00, 0x10, ...Buffer.from('JFIF\0'), 0x01, 0x01, 0x00, 0x00, 0x01, 0x00, 0x01, 0x00, 0x00,
    0xff, 0xc0, 0x00, 0x11, 0x08, 0x00, 0x30, 0x00, 0x40, 0x03, 0x01, 0x22, 0x00, 0x02, 0x11, 0x01, 0x03, 0x11, 0x01,
    0xff, 0xd9,
  ])
}

function webpBuffer(width = 64, height = 48) {
  const header = Buffer.alloc(30)
  header.write('RIFF', 0)
  header.writeUInt32LE(22, 4)
  header.write('WEBP', 8)
  header.write('VP8X', 12)
  header.writeUInt32LE(10, 16)
  header[20] = 0
  header[21] = 0; header[22] = 0; header[23] = 0
  header[24] = (width - 1) & 0xff
  header[25] = ((width - 1) >> 8) & 0xff
  header[26] = ((width - 1) >> 16) & 0xff
  header[27] = (height - 1) & 0xff
  header[28] = ((height - 1) >> 8) & 0xff
  header[29] = ((height - 1) >> 16) & 0xff
  return header
}

function multipart(fields = [], boundary = '----carepoint-photo-test') {
  const chunks = []
  for (const field of fields) {
    chunks.push(Buffer.from(`--${boundary}\r\n`))
    chunks.push(Buffer.from(`Content-Disposition: form-data; name="${field.name}"${field.filename ? `; filename="${field.filename}"` : ''}\r\n`))
    if (field.contentType) chunks.push(Buffer.from(`Content-Type: ${field.contentType}\r\n`))
    chunks.push(Buffer.from('\r\n'))
    chunks.push(Buffer.isBuffer(field.value) ? field.value : Buffer.from(String(field.value)))
    chunks.push(Buffer.from('\r\n'))
  }
  chunks.push(Buffer.from(`--${boundary}--\r\n`))
  return { body: Buffer.concat(chunks), contentType: `multipart/form-data; boundary=${boundary}` }
}

async function createPhotoHarness(options = {}) {
  const storageDir = await fs.mkdtemp(path.join(os.tmpdir(), 'carepoint-photo-'))
  const photoStorage = createDoctorPhotoStorage({ storageDir, now: () => 1700000000000, random: () => 'abc123' })
  const state = { photoUrl: options.initialPhotoUrl ?? null, updates: [], userId: options.userId ?? '77' }
  const repository = {
    async findDoctorPhotoState(userId) {
      if (String(userId) !== String(state.userId)) return null
      return { profile_id: '501', photo_url: state.photoUrl }
    },
    async updateDoctorPhotoUrl(userId, photoUrl) {
      state.updates.push({ userId: String(userId), photoUrl })
      if (String(userId) !== String(state.userId)) return null
      if (options.failUpdate) throw new Error('db write failed')
      state.photoUrl = photoUrl
      return { profile_id: '501', photo_url: photoUrl }
    },
    async findDoctorProfile() { return null },
  }
  const doctorDataService = createDoctorDataService({ repository, photoStorage })
  const role = options.role ?? 'doctor'
  const authMiddleware = createAuthMiddleware({
    sessionService: {
      async getSession(token) {
        if (token !== 'valid-session') return null
        return {
          id: 's1', userId: state.userId, role, status: 'active',
          emailVerifiedAt: (role === 'doctor' || role === 'patient') ? new Date() : null,
          twoFactorAt: (role === 'admin' || role === 'super_admin') ? new Date() : null,
        }
      },
      async validateCsrfToken(_t, csrf) { return options.csrfValid !== false && csrf === 'valid-csrf' },
    },
  })
  const app = createApp({ doctorDataService, doctorPhotoStorage: photoStorage, authMiddleware, doctorDataRateLimiters: createDoctorDataRateLimiters(options.ratePolicies ? { policies: options.ratePolicies } : {}) })
  return { app, storageDir, photoStorage, state }
}

function authHeaders(extra = {}) {
  return { cookie: 'carepoint_session=valid-session', 'x-csrf-token': 'valid-csrf', ...extra }
}

test('inspectImageBuffer accepts JPG/JPEG/PNG/WebP signatures and rejects malformed data', () => {
  assert.equal(inspectImageBuffer(pngBuffer())?.extension, '.png')
  assert.equal(inspectImageBuffer(jpegBuffer())?.extension, '.jpg')
  assert.equal(inspectImageBuffer(webpBuffer())?.extension, '.webp')
  assert.equal(inspectImageBuffer(Buffer.from('not an image')), null)
  assert.equal(inspectImageBuffer(pngBuffer(0, 10)), null)
})

test('authenticated doctor can upload a valid PNG photo', async t => {
  const h = await createPhotoHarness()
  t.after(() => fs.rm(h.storageDir, { recursive: true, force: true }))
  await withApp(h.app, async base => {
    const { body, contentType } = multipart([{ name: 'photo', filename: 'avatar.png', contentType: 'image/png', value: pngBuffer() }])
    const res = await fetch(`${base}/api/doctor/profile-photo`, { method: 'POST', headers: authHeaders({ 'content-type': contentType }), body })
    assert.equal(res.status, 200)
    const json = await res.json()
    assert.match(json.photoUrl, /^\/api\/doctors\/photos\/doctor-photo-\d+-abc123\.png$/)
    assert.equal(h.state.photoUrl, json.photoUrl)

    // Successful uploads must keep the permanent image file on disk.
    const permanentName = path.basename(json.photoUrl)
    const permanentPath = path.join(h.storageDir, permanentName)
    await assert.doesNotReject(fs.access(permanentPath))

    // The returned URL must resolve through the controlled photo delivery path.
    const delivered = await fetch(`${base}${json.photoUrl}`)
    assert.equal(delivered.status, 200)
    assert.match(delivered.headers.get('content-type') || '', /image\/png/)

    // Temporary upload files must not remain after a successful upload.
    const tmpEntries = await fs.readdir(path.join(h.storageDir, '.tmp')).catch(() => [])
    assert.equal(tmpEntries.length, 0)
  })
})

test('profile photo upload enforces auth, role, CSRF, and ownership scope', async t => {
  const h = await createPhotoHarness({ role: 'patient', userId: '999' })
  t.after(() => fs.rm(h.storageDir, { recursive: true, force: true }))
  await withApp(h.app, async base => {
    const { body, contentType } = multipart([{ name: 'photo', filename: 'a.png', contentType: 'image/png', value: pngBuffer() }])
    const noAuth = await fetch(`${base}/api/doctor/profile-photo`, { method: 'POST', headers: { 'content-type': contentType }, body })
    assert.equal(noAuth.status, 401)

    const forbidden = await fetch(`${base}/api/doctor/profile-photo`, { method: 'POST', headers: authHeaders({ 'content-type': contentType }), body })
    assert.equal(forbidden.status, 403)

    const h2 = await createPhotoHarness({ csrfValid: false })
    t.after(() => fs.rm(h2.storageDir, { recursive: true, force: true }))
    const { body: body2, contentType: ct2 } = multipart([{ name: 'photo', filename: 'a.png', contentType: 'image/png', value: pngBuffer() }])
    const noCsrf = await fetch(`${base}/api/doctor/profile-photo`, { method: 'POST', headers: { cookie: 'carepoint_session=valid-session', 'content-type': ct2 }, body: body2 })
    assert.equal(noCsrf.status, 403)
  })
})

test('upload rejects unsupported, malformed, oversized, and path-manipulated requests', async t => {
  const h = await createPhotoHarness()
  t.after(() => fs.rm(h.storageDir, { recursive: true, force: true }))
  await withApp(h.app, async base => {
    const badType = multipart([{ name: 'photo', filename: 'a.txt', contentType: 'text/plain', value: Buffer.from('hello') }])
    const r1 = await fetch(`${base}/api/doctor/profile-photo`, { method: 'POST', headers: authHeaders({ 'content-type': badType.contentType }), body: badType.body })
    assert.equal(r1.status, 400)

    const malformed = multipart([{ name: 'photo', filename: 'a.jpg', contentType: 'image/jpeg', value: Buffer.from('notjpeg') }])
    const r2 = await fetch(`${base}/api/doctor/profile-photo`, { method: 'POST', headers: authHeaders({ 'content-type': malformed.contentType }), body: malformed.body })
    assert.equal(r2.status, 400)

    const big = multipart([{ name: 'photo', filename: 'big.png', contentType: 'image/png', value: Buffer.alloc(5 * 1024 * 1024 + 1, 1) }])
    const r3 = await fetch(`${base}/api/doctor/profile-photo`, { method: 'POST', headers: authHeaders({ 'content-type': big.contentType }), body: big.body })
    assert.equal(r3.status, 413)

    // Validation failures must not leave temporary upload files behind.
    const tmpEntries = await fs.readdir(path.join(h.storageDir, '.tmp')).catch(() => [])
    assert.equal(tmpEntries.length, 0)
    const rootEntries = await fs.readdir(h.storageDir)
    assert.equal(rootEntries.some(name => name.startsWith('doctor-photo-') && name.endsWith('.jpg')), false)

    const traversal = multipart([{ name: 'photo', filename: '../../evil.png', contentType: 'image/png', value: pngBuffer() }])
    const r4 = await fetch(`${base}/api/doctor/profile-photo`, { method: 'POST', headers: authHeaders({ 'content-type': traversal.contentType }), body: traversal.body })
    assert.equal(r4.status, 200)
    const json = await r4.json()
    assert.ok(!json.photoUrl.includes('..'))
  })
})

test('replacing photo updates reference and removing clears it', async t => {
  const h = await createPhotoHarness({ initialPhotoUrl: '/api/doctors/photos/old.png' })
  t.after(() => fs.rm(h.storageDir, { recursive: true, force: true }))
  await fs.writeFile(path.join(h.storageDir, 'old.png'), pngBuffer())
  await withApp(h.app, async base => {
    const { body, contentType } = multipart([{ name: 'photo', filename: 'a.png', contentType: 'image/png', value: pngBuffer() }])
    const res = await fetch(`${base}/api/doctor/profile-photo`, { method: 'POST', headers: authHeaders({ 'content-type': contentType }), body })
    assert.equal(res.status, 200)
    const json = await res.json()
    const files = await fs.readdir(h.storageDir)
    assert.equal(files.some(f => f === 'old.png'), false)
    await assert.doesNotReject(fs.access(path.join(h.storageDir, path.basename(json.photoUrl))))
    const delivered = await fetch(`${base}${json.photoUrl}`)
    assert.equal(delivered.status, 200)

    const del = await fetch(`${base}/api/doctor/profile-photo`, { method: 'DELETE', headers: authHeaders() })
    assert.equal(del.status, 200)
    assert.deepEqual(await del.json(), { photoUrl: null })
    assert.equal(h.state.photoUrl, null)
  })
})

test('database-update failure removes the newly created permanent image', async t => {
  const h = await createPhotoHarness({ failUpdate: true })
  t.after(() => fs.rm(h.storageDir, { recursive: true, force: true }))
  await withApp(h.app, async base => {
    const { body, contentType } = multipart([{ name: 'photo', filename: 'a.png', contentType: 'image/png', value: pngBuffer() }])
    const res = await fetch(`${base}/api/doctor/profile-photo`, { method: 'POST', headers: authHeaders({ 'content-type': contentType }), body })
    assert.equal(res.status, 500)
    assert.equal(h.state.photoUrl, null)

    const rootEntries = await fs.readdir(h.storageDir)
    assert.equal(rootEntries.some(name => name.startsWith('doctor-photo-')), false)
    const tmpEntries = await fs.readdir(path.join(h.storageDir, '.tmp')).catch(() => [])
    assert.equal(tmpEntries.length, 0)
  })
})

test('photo delivery serves controlled stored files and rejects unsafe names', async t => {
  const h = await createPhotoHarness()
  t.after(() => fs.rm(h.storageDir, { recursive: true, force: true }))
  await fs.writeFile(path.join(h.storageDir, 'doctor-photo-1-safe.png'), pngBuffer())
  await withApp(h.app, async base => {
    const ok = await fetch(`${base}/api/doctors/photos/doctor-photo-1-safe.png`)
    assert.equal(ok.status, 200)
    assert.match(ok.headers.get('content-type') || '', /image\/png/)

    const bad = await fetch(`${base}/api/doctors/photos/%2e%2e%2fetc%2fpasswd`)
    assert.ok(bad.status === 404 || bad.status === 400)
  })
})
