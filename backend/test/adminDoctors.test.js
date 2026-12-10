import test from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import express from 'express'
import { createDoctorAdminRouter } from '../src/routes/doctorAdmin.routes.js'
import { createDoctorAdminService } from '../src/auth/doctorAdminService.js'
import { createAuthMiddleware } from '../src/auth/authMiddleware.js'

function createHarness({
  doctors = [],
} = {}) {
  const sessionService = {
    async getSession() {
      return {
        id: 'sess-1',
        userId: 'admin-1',
        role: 'admin',
        status: 'active',
        twoFactorAt: new Date(Date.now() - 60000),
      }
    },
    async validateCsrfToken() {
      return true
    },
  }

  const authMiddleware = createAuthMiddleware({ sessionService })
  const auditLogs = []

  const doctorList = doctors.map(d => ({
    ...d,
    id: String(d.id),
    profile: d.profile ? { ...d.profile } : {
      id: String(d.id),
      approvalStatus: d.approvalStatus || 'approved',
      directoryStatus: d.directoryStatus || 'available',
      approvalNotes: null,
      approvedAt: null,
      approvedByUserId: null,
    },
  }))

  const repository = {
    auditLogs,
    async listDoctors({ limit = 20, offset = 0, search, specialty, status, approvalStatus, directoryStatus } = {}) {
      let filtered = doctorList.slice()
      if (search) {
        const s = search.toLowerCase()
        filtered = filtered.filter(d =>
          d.email.toLowerCase().includes(s) ||
          (`${d.first_name} ${d.last_name}`).toLowerCase().includes(s)
        )
      }
      if (status) {
        filtered = filtered.filter(d => d.status === status)
      }
      if (approvalStatus) {
        filtered = filtered.filter(d => d.profile?.approvalStatus === approvalStatus)
      }
      if (directoryStatus) {
        filtered = filtered.filter(d => d.profile?.directoryStatus === directoryStatus)
      }
      const total = filtered.length
      const pageItems = filtered.slice(offset, offset + limit)
      return {
        doctors: pageItems.map(d => ({
          id: String(d.id),
          email: d.email,
          firstName: d.first_name,
          lastName: d.last_name,
          name: `${d.first_name} ${d.last_name}`.trim(),
          phone: d.phone ?? null,
          status: d.status,
          emailVerified: Boolean(d.email_verified_at),
          createdAt: d.created_at,
          profile: d.profile,
          specialties: d.specialties || [],
          invitation: d.invitation || null,
        })),
        total,
      }
    },
    async findDoctorProfile(userId) {
      const d = doctorList.find(doc => String(doc.id) === String(userId))
      if (!d) return null
      return {
        id: String(d.id),
        email: d.email,
        firstName: d.first_name,
        lastName: d.last_name,
        name: `${d.first_name} ${d.last_name}`.trim(),
        phone: d.phone ?? null,
        status: d.status,
        emailVerified: Boolean(d.email_verified_at),
        createdAt: d.created_at,
        profile: d.profile,
        specialties: d.specialties || [],
        invitation: d.invitation || null,
        // Legacy props
        first_name: d.first_name,
        last_name: d.last_name,
        email_verified_at: d.email_verified_at,
        created_at: d.created_at,
      }
    },
    async updateDoctorStatus({ userId, status }) {
      const d = doctorList.find(doc => String(doc.id) === String(userId))
      if (!d) return null
      d.status = status
      return { id: d.id, email: d.email, status: d.status }
    },
    async updateDoctorApproval({ userId, approvalStatus, approvalNotes, actorUserId }) {
      const d = doctorList.find(doc => String(doc.id) === String(userId))
      if (!d) return null
      d.profile.approvalStatus = approvalStatus
      d.profile.approvalNotes = approvalNotes
      d.profile.approvedAt = approvalStatus === 'approved' ? new Date().toISOString() : null
      d.profile.approvedByUserId = actorUserId
      return d.profile
    },
    async updateDoctorDirectoryStatus({ userId, directoryStatus }) {
      const d = doctorList.find(doc => String(doc.id) === String(userId))
      if (!d) return null
      d.profile.directoryStatus = directoryStatus
      return d.profile
    },
    async insertAuditEvent(event) {
      auditLogs.push(event)
      return { id: String(auditLogs.length), ...event }
    },
  }

  const doctorAdminService = createDoctorAdminService({ repository })

  const router = createDoctorAdminRouter({
    doctorAdminService,
    authMiddleware,
  })

  const app = express()
  app.use(express.json())
  app.use('/api/admin/doctors', router)

  return { app, doctorAdminService, repository }
}

async function makeRequest(app, method, path, body = null) {
  const server = http.createServer(app)
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve))

  try {
    const port = server.address().port
    const url = `http://127.0.0.1:${port}${path}`
    const payload = body ? JSON.stringify(body) : null
    const res = await new Promise((resolve, reject) => {
      const req = http.request(url, {
        method,
        headers: {
          'Content-Type': 'application/json',
          'Content-Length': payload ? Buffer.byteLength(payload) : 0,
          'Cookie': 'carepoint_session=valid-session',
          'X-CSRF-Token': 'test-csrf-token',
        },
      }, (response) => {
        let data = ''
        response.on('data', (chunk) => { data += chunk })
        response.on('end', () => {
          resolve({
            status: response.statusCode,
            body: response.headers['content-type']?.includes('application/json')
              ? JSON.parse(data)
              : data,
          })
        })
      })
      if (payload) req.write(payload)
      req.end()
    })
    return res
  } finally {
    await new Promise((resolve) => server.close(resolve))
  }
}

test('GET /api/admin/doctors lists doctor accounts', async t => {
  const { app } = createHarness({
    doctors: [
      { id: '1', email: 'alice@example.test', first_name: 'Alice', last_name: 'Smith', status: 'active', email_verified_at: new Date('2026-01-01T00:00:00Z'), created_at: new Date('2026-01-01T00:00:00Z'), role: 'doctor' },
      { id: '2', email: 'bob@example.test', first_name: 'Bob', last_name: 'Jones', status: 'active', email_verified_at: new Date('2026-01-02T00:00:00Z'), created_at: new Date('2026-01-02T00:00:00Z'), role: 'doctor' },
      { id: '3', email: 'carol@example.test', first_name: 'Carol', last_name: 'Lee', status: 'suspended', email_verified_at: new Date('2026-01-03T00:00:00Z'), created_at: new Date('2026-01-03T00:00:00Z'), role: 'doctor' },
    ],
  })

  const res = await makeRequest(app, 'GET', '/api/admin/doctors')
  assert.equal(res.status, 200)
  assert.ok(Array.isArray(res.body.doctors))
  assert.equal(res.body.doctors.length, 3)
  assert.equal(res.body.pagination.page, 1)
  assert.equal(res.body.pagination.limit, 20)
  assert.equal(res.body.pagination.total, 3)
})

test('GET /api/admin/doctors supports pagination', async t => {
  const { app } = createHarness({
    doctors: [
      { id: '1', email: 'a@example.test', first_name: 'A', last_name: 'One', status: 'active', email_verified_at: new Date('2026-01-01T00:00:00Z'), created_at: new Date('2026-01-01T00:00:00Z'), role: 'doctor' },
      { id: '2', email: 'b@example.test', first_name: 'B', last_name: 'Two', status: 'active', email_verified_at: new Date('2026-01-02T00:00:00Z'), created_at: new Date('2026-01-02T00:00:00Z'), role: 'doctor' },
      { id: '3', email: 'c@example.test', first_name: 'C', last_name: 'Three', status: 'active', email_verified_at: new Date('2026-01-03T00:00:00Z'), created_at: new Date('2026-01-03T00:00:00Z'), role: 'doctor' },
    ],
  })

  const res = await makeRequest(app, 'GET', '/api/admin/doctors?page=2&limit=1')
  assert.equal(res.status, 200)
  assert.equal(res.body.doctors.length, 1)
  assert.equal(res.body.pagination.page, 2)
  assert.equal(res.body.pagination.limit, 1)
  assert.equal(res.body.pagination.total, 3)
  assert.equal(res.body.pagination.totalPages, 3)
})

test('GET /api/admin/doctors supports search by name', async t => {
  const { app } = createHarness({
    doctors: [
      { id: '1', email: 'alice@example.test', first_name: 'Alice', last_name: 'Smith', status: 'active', email_verified_at: new Date('2026-01-01T00:00:00Z'), created_at: new Date('2026-01-01T00:00:00Z'), role: 'doctor' },
      { id: '2', email: 'bob@example.test', first_name: 'Bob', last_name: 'Jones', status: 'active', email_verified_at: new Date('2026-01-02T00:00:00Z'), created_at: new Date('2026-01-02T00:00:00Z'), role: 'doctor' },
      { id: '3', email: 'carol@example.test', first_name: 'Carol', last_name: 'Smith', status: 'active', email_verified_at: new Date('2026-01-03T00:00:00Z'), created_at: new Date('2026-01-03T00:00:00Z'), role: 'doctor' },
    ],
  })

  const res = await makeRequest(app, 'GET', '/api/admin/doctors?search=Smith')
  assert.equal(res.status, 200)
  assert.equal(res.body.doctors.length, 2)
  assert.ok(res.body.doctors.every(d => d.name.includes('Smith')))
})

test('GET /api/admin/doctors supports status filter', async t => {
  const { app } = createHarness({
    doctors: [
      { id: '1', email: 'a@example.test', first_name: 'A', last_name: 'One', status: 'active', email_verified_at: new Date('2026-01-01T00:00:00Z'), created_at: new Date('2026-01-01T00:00:00Z'), role: 'doctor' },
      { id: '2', email: 'b@example.test', first_name: 'B', last_name: 'Two', status: 'suspended', email_verified_at: new Date('2026-01-02T00:00:00Z'), created_at: new Date('2026-01-02T00:00:00Z'), role: 'doctor' },
      { id: '3', email: 'c@example.test', first_name: 'C', last_name: 'Three', status: 'active', email_verified_at: new Date('2026-01-03T00:00:00Z'), created_at: new Date('2026-01-03T00:00:00Z'), role: 'doctor' },
    ],
  })

  const res = await makeRequest(app, 'GET', '/api/admin/doctors?status=suspended')
  assert.equal(res.status, 200)
  assert.equal(res.body.doctors.length, 1)
  assert.equal(res.body.doctors[0].status, 'suspended')
})

test('GET /api/admin/doctors supports approvalStatus filter', async t => {
  const { app } = createHarness({
    doctors: [
      { id: '1', email: 'a@example.test', first_name: 'A', last_name: 'One', status: 'active', approvalStatus: 'pending', email_verified_at: new Date(), created_at: new Date(), role: 'doctor' },
      { id: '2', email: 'b@example.test', first_name: 'B', last_name: 'Two', status: 'active', approvalStatus: 'approved', email_verified_at: new Date(), created_at: new Date(), role: 'doctor' },
    ],
  })

  const res = await makeRequest(app, 'GET', '/api/admin/doctors?approvalStatus=pending')
  assert.equal(res.status, 200)
  assert.equal(res.body.doctors.length, 1)
  assert.equal(res.body.doctors[0].profile.approvalStatus, 'pending')
})

test('GET /api/admin/doctors returns 400 for invalid page', async t => {
  const { app } = createHarness({ doctors: [] })
  const res = await makeRequest(app, 'GET', '/api/admin/doctors?page=0')
  assert.equal(res.status, 400)
})

test('GET /api/admin/doctors/:id returns doctor profile', async t => {
  const { app } = createHarness({
    doctors: [
      { id: '1', email: 'alice@example.test', first_name: 'Alice', last_name: 'Smith', phone: '555-0101', status: 'active', email_verified_at: new Date('2026-01-01T00:00:00Z'), created_at: new Date('2026-01-01T00:00:00Z'), role: 'doctor' },
    ],
  })

  const res = await makeRequest(app, 'GET', '/api/admin/doctors/1')
  assert.equal(res.status, 200)
  assert.equal(res.body.profile.id, '1')
  assert.equal(res.body.profile.email, 'alice@example.test')
})

test('GET /api/admin/doctors/:id returns 404 for nonexistent doctor', async t => {
  const { app } = createHarness({ doctors: [] })
  const res = await makeRequest(app, 'GET', '/api/admin/doctors/999')
  assert.equal(res.status, 404)
  assert.equal(res.body.error, 'Doctor account was not found.')
})

test('PATCH /api/admin/doctors/:id/status updates account status and audits', async t => {
  const { app, repository } = createHarness({
    doctors: [
      { id: '1', email: 'dr@example.test', first_name: 'Test', last_name: 'Doctor', status: 'inactive', email_verified_at: new Date(), created_at: new Date(), role: 'doctor' },
    ],
  })

  const res = await makeRequest(app, 'PATCH', '/api/admin/doctors/1/status', { status: 'active' })
  assert.equal(res.status, 200)
  assert.equal(res.body.success, true)
  assert.equal(res.body.doctor.status, 'active')
  assert.equal(repository.auditLogs.length, 1)
  assert.equal(repository.auditLogs[0].eventType, 'doctor_status_changed')
  assert.equal(repository.auditLogs[0].metadata.newStatus, 'active')
})

test('PATCH /api/admin/doctors/:id/status rejects invalid status values', async t => {
  const { app } = createHarness({
    doctors: [
      { id: '1', email: 'dr@example.test', first_name: 'Test', last_name: 'Doctor', status: 'active', email_verified_at: new Date(), created_at: new Date(), role: 'doctor' },
    ],
  })

  const res = await makeRequest(app, 'PATCH', '/api/admin/doctors/1/status', { status: 'invalid_status' })
  assert.equal(res.status, 400)
})

test('PATCH /api/admin/doctors/:id/approval reviews and approves profile with notes', async t => {
  const { app, repository } = createHarness({
    doctors: [
      { id: '1', email: 'dr@example.test', first_name: 'Test', last_name: 'Doctor', status: 'active', approvalStatus: 'pending', email_verified_at: new Date(), created_at: new Date(), role: 'doctor' },
    ],
  })

  const res = await makeRequest(app, 'PATCH', '/api/admin/doctors/1/approval', {
    approvalStatus: 'approved',
    approvalNotes: 'Credentials verified against registry.',
  })
  assert.equal(res.status, 200)
  assert.equal(res.body.success, true)
  assert.equal(res.body.doctor.profile.approvalStatus, 'approved')
  assert.equal(res.body.doctor.profile.approvalNotes, 'Credentials verified against registry.')
  assert.equal(repository.auditLogs.length, 1)
  assert.equal(repository.auditLogs[0].eventType, 'doctor_qualification_review_approved')
  assert.equal(repository.auditLogs[0].metadata.newApprovalStatus, 'approved')
})

test('PATCH /api/admin/doctors/:id/approval reviews and rejects profile with feedback', async t => {
  const { app, repository } = createHarness({
    doctors: [
      { id: '1', email: 'dr@example.test', first_name: 'Test', last_name: 'Doctor', status: 'active', approvalStatus: 'pending', email_verified_at: new Date(), created_at: new Date(), role: 'doctor' },
    ],
  })

  const res = await makeRequest(app, 'PATCH', '/api/admin/doctors/1/approval', {
    approvalStatus: 'rejected',
    approvalNotes: 'License document illegible.',
  })
  assert.equal(res.status, 200)
  assert.equal(res.body.success, true)
  assert.equal(res.body.doctor.profile.approvalStatus, 'rejected')
  assert.equal(repository.auditLogs.length, 1)
  assert.equal(repository.auditLogs[0].eventType, 'doctor_qualification_review_rejected')
})

test('PATCH /api/admin/doctors/:id/directory-status updates availability', async t => {
  const { app, repository } = createHarness({
    doctors: [
      { id: '1', email: 'dr@example.test', first_name: 'Test', last_name: 'Doctor', status: 'active', directoryStatus: 'available', email_verified_at: new Date(), created_at: new Date(), role: 'doctor' },
    ],
  })

  const res = await makeRequest(app, 'PATCH', '/api/admin/doctors/1/directory-status', {
    directoryStatus: 'on_leave',
  })
  assert.equal(res.status, 200)
  assert.equal(res.body.success, true)
  assert.equal(res.body.doctor.profile.directoryStatus, 'on_leave')
  assert.equal(repository.auditLogs.length, 1)
  assert.equal(repository.auditLogs[0].eventType, 'doctor_directory_status_changed')
})