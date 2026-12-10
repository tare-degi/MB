import test from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import express from 'express'
import { createAdminPatientsRouter } from '../src/routes/adminPatients.routes.js'
import { createPatientAdminService } from '../src/auth/patientAdminService.js'
import { createAuthMiddleware } from '../src/auth/authMiddleware.js'

function createHarness({
  users = [],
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

  const patients = users.map(u => ({
    id: String(u.id),
    email: u.email,
    firstName: u.first_name,
    lastName: u.last_name,
    phone: u.phone ?? null,
    status: u.status,
    emailVerified: u.email_verified_at === true,
    createdAt: u.created_at,
    dateOfBirth: null,
    gender: null,
    address: null,
  }))

  const repository = {
    async listPatients({ limit, offset, search, status } = {}) {
      let filtered = users.filter(u => u.role === 'patient')
      if (search) {
        const s = search.toLowerCase()
        filtered = filtered.filter(u =>
          u.email.toLowerCase().includes(s) ||
          (u.first_name + ' ' + u.last_name).toLowerCase().includes(s)
        )
      }
      if (status) {
        filtered = filtered.filter(u => u.status === status)
      }
      const total = filtered.length
      const page = Math.max(1, Math.floor(Number(offset / limit) + 1))
      const pageItems = filtered.slice(offset, offset + limit)
      return {
        patients: pageItems.map(u => ({
          id: String(u.id),
          email: u.email,
          firstName: u.first_name,
          lastName: u.last_name,
          phone: u.phone ?? null,
          status: u.status,
          emailVerified: u.email_verified_at === true,
          createdAt: u.created_at,
          dateOfBirth: null,
          gender: null,
          address: null,
        })),
        total,
      }
    },
    async findPatientProfile(userId) {
      const user = users.find(u => String(u.id) === String(userId) && u.role === 'patient')
      if (!user) return null
      return {
        id: String(user.id),
        email: user.email,
        firstName: user.first_name,
        lastName: user.last_name,
        phone: user.phone ?? null,
        status: user.status,
        emailVerified: user.email_verified_at === true,
        createdAt: user.created_at,
        dateOfBirth: null,
        gender: null,
        address: null,
      }
    },
    async getPatientStats() {
      const patientUsers = users.filter(u => u.role === 'patient')
      return {
        total: patientUsers.length,
        active: patientUsers.filter(u => u.status === 'active').length,
        inactive: patientUsers.filter(u => u.status === 'inactive').length,
        suspended: patientUsers.filter(u => u.status === 'suspended').length,
        verified: patientUsers.filter(u => u.email_verified_at).length,
        newThisMonth: patientUsers.length,
      }
    },
    async updatePatientStatus({ userId, status }) {
      const user = users.find(u => String(u.id) === String(userId) && u.role === 'patient')
      if (!user) return null
      user.status = status
      return {
        id: String(user.id),
        email: user.email,
        firstName: user.first_name,
        lastName: user.last_name,
        phone: user.phone ?? null,
        status: user.status,
        emailVerified: user.email_verified_at === true,
        createdAt: user.created_at,
      }
    },
    async insertAuditEvent() {
      return {}
    },
    async listPatientAppointments(userId) {
      return []
    },
  }

  const patientAdminService = createPatientAdminService({
    repository,
    auditService: {
      async record() { /* no-op */ },
    },
  })

  const patientRoutes = createAdminPatientsRouter({
    patientAdminService,
    authMiddleware,
  })

  const app = express()
  app.use(express.json())
  app.use('/api/admin/patients', patientRoutes)

  return { app }
}

async function makeRequest(app, method, path, body = null) {
  const server = http.createServer(app)
  await new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', resolve)
  })

  try {
    const port = server.address().port
    const url = `http://127.0.0.1:${port}${path}`
    const res = await new Promise((resolve, reject) => {
      const req = http.request(url, {
        method,
        headers: {
          'Content-Type': 'application/json',
          'Content-Length': body ? Buffer.byteLength(JSON.stringify(body)) : 0,
          'Cookie': 'carepoint_session=valid-session',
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
      if (body) req.write(JSON.stringify(body))
      req.end()
    })
    return res
  } finally {
    await new Promise((resolve) => server.close(resolve))
  }
}

test('GET /api/admin/patients lists patient accounts', async t => {
  const { app } = createHarness({
    users: [
      { id: '1', email: 'alice@example.test', first_name: 'Alice', last_name: 'Smith', phone: '555-0101', status: 'active', email_verified_at: new Date('2026-01-01T00:00:00Z'), created_at: new Date('2026-01-01T00:00:00Z'), role: 'patient' },
      { id: '2', email: 'bob@example.test', first_name: 'Bob', last_name: 'Jones', phone: '555-0102', status: 'active', email_verified_at: null, created_at: new Date('2026-01-02T00:00:00Z'), role: 'patient' },
      { id: '3', email: 'carol@example.test', first_name: 'Carol', last_name: 'Lee', phone: '555-0103', status: 'suspended', email_verified_at: new Date('2026-01-03T00:00:00Z'), created_at: new Date('2026-01-03T00:00:00Z'), role: 'patient' },
      { id: '4', email: 'dave@example.test', first_name: 'Dave', last_name: 'Brown', status: 'active', email_verified_at: new Date('2026-01-04T00:00:00Z'), created_at: new Date('2026-01-04T00:00:00Z'), role: 'admin' },
    ],
  })

  const res = await makeRequest(app, 'GET', '/api/admin/patients')
  assert.equal(res.status, 200)
  assert.ok(Array.isArray(res.body.patients))
  assert.equal(res.body.patients.length, 3)
  assert.equal(res.body.pagination.page, 1)
  assert.equal(res.body.pagination.limit, 20)
  assert.equal(res.body.pagination.total, 3)
})

test('GET /api/admin/patients supports pagination', async t => {
  const { app } = createHarness({
    users: [
      { id: '1', email: 'a@example.test', first_name: 'A', last_name: 'One', status: 'active', email_verified_at: new Date('2026-01-01T00:00:00Z'), created_at: new Date('2026-01-01T00:00:00Z'), role: 'patient' },
      { id: '2', email: 'b@example.test', first_name: 'B', last_name: 'Two', status: 'active', email_verified_at: new Date('2026-01-02T00:00:00Z'), created_at: new Date('2026-01-02T00:00:00Z'), role: 'patient' },
      { id: '3', email: 'c@example.test', first_name: 'C', last_name: 'Three', status: 'active', email_verified_at: new Date('2026-01-03T00:00:00Z'), created_at: new Date('2026-01-03T00:00:00Z'), role: 'patient' },
    ],
  })

  const res = await makeRequest(app, 'GET', '/api/admin/patients?page=2&limit=1')
  assert.equal(res.status, 200)
  assert.equal(res.body.patients.length, 1)
  assert.equal(res.body.pagination.page, 2)
  assert.equal(res.body.pagination.limit, 1)
  assert.equal(res.body.pagination.total, 3)
  assert.equal(res.body.pagination.totalPages, 3)
})

test('GET /api/admin/patients supports search by name', async t => {
  const { app } = createHarness({
    users: [
      { id: '1', email: 'alice@example.test', first_name: 'Alice', last_name: 'Smith', status: 'active', email_verified_at: new Date('2026-01-01T00:00:00Z'), created_at: new Date('2026-01-01T00:00:00Z'), role: 'patient' },
      { id: '2', email: 'bob@example.test', first_name: 'Bob', last_name: 'Jones', status: 'active', email_verified_at: new Date('2026-01-02T00:00:00Z'), created_at: new Date('2026-01-02T00:00:00Z'), role: 'patient' },
      { id: '3', email: 'carol@example.test', first_name: 'Carol', last_name: 'Smith', status: 'active', email_verified_at: new Date('2026-01-03T00:00:00Z'), created_at: new Date('2026-01-03T00:00:00Z'), role: 'patient' },
    ],
  })

  const res = await makeRequest(app, 'GET', '/api/admin/patients?search=Smith')
  assert.equal(res.status, 200)
  assert.equal(res.body.patients.length, 2)
  assert.ok(res.body.patients.every(p => p.name.includes('Smith')))
})

test('GET /api/admin/patients supports status filter', async t => {
  const { app } = createHarness({
    users: [
      { id: '1', email: 'a@example.test', first_name: 'A', last_name: 'One', status: 'active', email_verified_at: new Date('2026-01-01T00:00:00Z'), created_at: new Date('2026-01-01T00:00:00Z'), role: 'patient' },
      { id: '2', email: 'b@example.test', first_name: 'B', last_name: 'Two', status: 'suspended', email_verified_at: new Date('2026-01-02T00:00:00Z'), created_at: new Date('2026-01-02T00:00:00Z'), role: 'patient' },
      { id: '3', email: 'c@example.test', first_name: 'C', last_name: 'Three', status: 'active', email_verified_at: new Date('2026-01-03T00:00:00Z'), created_at: new Date('2026-01-03T00:00:00Z'), role: 'patient' },
    ],
  })

  const res = await makeRequest(app, 'GET', '/api/admin/patients?status=suspended')
  assert.equal(res.status, 200)
  assert.equal(res.body.patients.length, 1)
  assert.equal(res.body.patients[0].status, 'suspended')
})

test('GET /api/admin/patients returns 400 for invalid status', async t => {
  const { app } = createHarness({ users: [] })
  const res = await makeRequest(app, 'GET', '/api/admin/patients?status=invalid')
  assert.equal(res.status, 400)
})

test('GET /api/admin/patients returns 400 for invalid page', async t => {
  const { app } = createHarness({ users: [] })
  const res = await makeRequest(app, 'GET', '/api/admin/patients?page=0')
  assert.equal(res.status, 400)
})

test('GET /api/admin/patients excludes non-patient roles', async t => {
  const { app } = createHarness({
    users: [
      { id: '1', email: 'a@example.test', first_name: 'A', last_name: 'One', status: 'active', email_verified_at: new Date('2026-01-01T00:00:00Z'), created_at: new Date('2026-01-01T00:00:00Z'), role: 'patient' },
      { id: '2', email: 'b@example.test', first_name: 'B', last_name: 'Two', status: 'active', email_verified_at: new Date('2026-01-02T00:00:00Z'), created_at: new Date('2026-01-02T00:00:00Z'), role: 'admin' },
      { id: '3', email: 'c@example.test', first_name: 'C', last_name: 'Three', status: 'active', email_verified_at: new Date('2026-01-03T00:00:00Z'), created_at: new Date('2026-01-03T00:00:00Z'), role: 'super_admin' },
      { id: '4', email: 'd@example.test', first_name: 'D', last_name: 'Four', status: 'active', email_verified_at: new Date('2026-01-04T00:00:00Z'), created_at: new Date('2026-01-04T00:00:00Z'), role: 'doctor' },
    ],
  })

  const res = await makeRequest(app, 'GET', '/api/admin/patients')
  assert.equal(res.status, 200)
  assert.equal(res.body.patients.length, 1)
  assert.equal(res.body.patients[0].id, '1')
})

test('GET /api/admin/patients/stats returns patient count metrics', async t => {
  const { app } = createHarness({
    users: [
      { id: '1', email: 'a@example.test', first_name: 'A', last_name: 'One', status: 'active', email_verified_at: new Date(), created_at: new Date(), role: 'patient' },
      { id: '2', email: 'b@example.test', first_name: 'B', last_name: 'Two', status: 'suspended', email_verified_at: null, created_at: new Date(), role: 'patient' },
      { id: '3', email: 'c@example.test', first_name: 'C', last_name: 'Three', status: 'inactive', email_verified_at: new Date(), created_at: new Date(), role: 'patient' },
    ],
  })

  const res = await makeRequest(app, 'GET', '/api/admin/patients/stats')
  assert.equal(res.status, 200)
  assert.equal(res.body.stats.total, 3)
  assert.equal(res.body.stats.active, 1)
  assert.equal(res.body.stats.inactive, 1)
  assert.equal(res.body.stats.suspended, 1)
  assert.equal(res.body.stats.verified, 2)
})

test('PATCH /api/admin/patients/:patientId/status updates account status', async t => {
  const { app } = createHarness({
    users: [
      { id: '10', email: 'test@example.test', first_name: 'John', last_name: 'Doe', status: 'active', email_verified_at: new Date(), created_at: new Date(), role: 'patient' },
    ],
  })

  const res = await makeRequest(app, 'PATCH', '/api/admin/patients/10/status', {
    status: 'suspended',
    reason: 'Policy violation',
  })
  assert.equal(res.status, 200)
  assert.equal(res.body.patient.status, 'suspended')
})
