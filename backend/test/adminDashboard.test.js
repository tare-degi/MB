import test from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import createApp from '../src/app.js'
import { createAuthMiddleware } from '../src/auth/authMiddleware.js'
import {
  AdminDashboardInputError,
  createAdminDashboardService,
} from '../src/auth/adminDashboardService.js'

const monthlyAppointments = [
  { month: '2026-06', count: 2 },
  { month: '2026-07', count: 0 },
  { month: '2026-08', count: 4 },
  { month: '2026-09', count: 1 },
  { month: '2026-10', count: 3 },
  { month: '2026-11', count: 5 },
]

const monthlyRegistrations = [
  { month: '2026-06', new_patients: 1, new_doctors: 0 },
  { month: '2026-07', new_patients: 2, new_doctors: 1 },
  { month: '2026-08', new_patients: 0, new_doctors: 0 },
  { month: '2026-09', new_patients: 3, new_doctors: 0 },
  { month: '2026-10', new_patients: 1, new_doctors: 2 },
  { month: '2026-11', new_patients: 4, new_doctors: 0 },
]

function createRepository(overrides = {}) {
  return {
    async getSummary() {
      return {
        total_patients: 12,
        total_doctors: 8,
        active_doctors: 3,
        unavailable_only_doctors: 1,
        on_leave_doctors: 1,
        pending_doctors: 2,
        total_specialties: 22,
      }
    },
    async getAppointmentStatusCounts() {
      return [
        { status: 'pending', count: 2 },
        { status: 'confirmed', count: 3 },
        { status: 'cancelled', count: 1 },
        { status: 'completed', count: 5 },
        { status: 'no_show', count: 0 },
      ]
    },
    async getMonthlyAppointments() {
      return monthlyAppointments
    },
    async getMonthlyRegistrations() {
      return monthlyRegistrations
    },
    async getPopularSpecialties() {
      return [
        { name: 'Cardiology', appointment_count: 6 },
        { name: 'Dermatology', appointment_count: 3 },
      ]
    },
    async getRecentAppointments() {
      return [{
        id: '41',
        reference: 'CP-41',
        status: 'confirmed',
        scheduled_date: '2026-11-12',
        scheduled_time: '09:30:00',
        created_at: new Date('2026-11-10T08:00:00Z'),
        patient_name: 'Ada Patient',
        doctor_name: 'Grace Doctor',
        specialty_name: 'Cardiology',
      }]
    },
    async getRecentRegistrations() {
      return [{
        id: '7',
        first_name: 'Ada',
        last_name: 'Patient',
        email: 'ada@example.test',
        role: 'patient',
        status: 'active',
        created_at: new Date('2026-11-09T08:00:00Z'),
      }]
    },
    ...overrides,
  }
}

test('dashboard service calculates metrics from repository counts', async () => {
  const service = createAdminDashboardService({
    repository: createRepository(),
    now: () => new Date('2026-11-11T12:00:00Z'),
  })

  const dashboard = await service.getDashboard()

  assert.equal(dashboard.generatedAt, '2026-11-11T12:00:00.000Z')
  assert.equal(dashboard.periodMonths, 6)
  assert.deepEqual(dashboard.summary, {
    totalPatients: 12,
    totalDoctors: 8,
    activeDoctors: 3,
    unavailableDoctors: 2,
    onLeaveDoctors: 1,
    pendingDoctors: 2,
    totalAppointments: 11,
    completedAppointments: 5,
    cancelledAppointments: 1,
    totalSpecialties: 22,
  })
  assert.deepEqual(dashboard.charts.doctorAvailability, [
    { status: 'available', label: 'Available', value: 6 },
    { status: 'unavailable', label: 'Unavailable', value: 1 },
    { status: 'on_leave', label: 'On leave', value: 1 },
  ])
  assert.deepEqual(dashboard.charts.appointmentStatus.filter(item => item.value > 0), [
    { status: 'pending', label: 'Pending', value: 2 },
    { status: 'confirmed', label: 'Confirmed', value: 3 },
    { status: 'cancelled', label: 'Cancelled', value: 1 },
    { status: 'completed', label: 'Completed', value: 5 },
  ])
  assert.equal(dashboard.charts.newPatients.reduce((sum, item) => sum + item.value, 0), 11)
  assert.equal(dashboard.charts.newDoctors.reduce((sum, item) => sum + item.value, 0), 3)
  assert.equal(dashboard.recentActivity.appointments[0].statusLabel, 'Confirmed')
  assert.equal(dashboard.recentActivity.registrations[0].name, 'Ada Patient')
})

test('dashboard service accepts a bounded custom period', async () => {
  let receivedMonths
  const service = createAdminDashboardService({
    repository: createRepository({
      async getMonthlyAppointments({ months }) {
        receivedMonths = months
        return monthlyAppointments
      },
    }),
  })

  const dashboard = await service.getDashboard({ months: '12' })

  assert.equal(receivedMonths, 12)
  assert.equal(dashboard.periodMonths, 12)
})

test('dashboard service rejects invalid periods', async () => {
  const service = createAdminDashboardService({
    repository: createRepository(),
  })

  for (const months of ['0', '25', '-1', '1.5', 'abc', '']) {
    await assert.rejects(
      () => service.getDashboard({ months }),
      AdminDashboardInputError,
    )
  }
})

test('dashboard service reports zero totals when there are no appointments', async () => {
  const service = createAdminDashboardService({
    repository: createRepository({
      async getAppointmentStatusCounts() {
        return []
      },
    }),
  })

  const dashboard = await service.getDashboard()

  assert.equal(dashboard.summary.totalAppointments, 0)
  assert.equal(dashboard.summary.completedAppointments, 0)
  assert.equal(dashboard.summary.cancelledAppointments, 0)
})

async function withApp(app, callback) {
  const server = createServer(app)
  await new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', () => resolve())
  })
  try {
    await callback(`http://127.0.0.1:${server.address().port}`)
  } finally {
    await new Promise(resolve => server.close(resolve))
  }
}

function createHarness({ role = 'admin', dashboardError } = {}) {
  const calls = []
  const authMiddleware = createAuthMiddleware({
    sessionService: {
      async getSession(token) {
        if (token !== 'valid-session') return null
        return {
          id: 'session-1',
          userId: '99',
          role,
          status: 'active',
          emailVerifiedAt: role === 'doctor' ? new Date() : null,
          twoFactorAt: role === 'admin' || role === 'super_admin' ? new Date() : null,
        }
      },
      async validateCsrfToken() { return true },
    },
  })

  const adminDashboardService = {
    async getDashboard(input) {
      calls.push(input)
      if (dashboardError) throw dashboardError
      return {
        generatedAt: '2026-11-11T12:00:00.000Z',
        periodMonths: 6,
        summary: { totalPatients: 0 },
        charts: {},
        recentActivity: {},
      }
    },
  }

  const app = createApp({
    pool: { async query() { throw new Error('route test must not query the database') } },
    adminDashboardService,
    authMiddleware,
  })

  return { app, calls }
}

test('dashboard route requires an authenticated administrator', async () => {
  const { app } = createHarness()
  await withApp(app, async baseUrl => {
    const response = await fetch(`${baseUrl}/api/admin/dashboard`)
    assert.equal(response.status, 401)
  })
})

test('dashboard route rejects non-admin roles', async () => {
  const { app } = createHarness({ role: 'doctor' })
  await withApp(app, async baseUrl => {
    const response = await fetch(`${baseUrl}/api/admin/dashboard`, {
      headers: { cookie: 'carepoint_session=valid-session' },
    })
    assert.equal(response.status, 403)
  })
})

test('dashboard route returns live dashboard data for an admin', async () => {
  const { app, calls } = createHarness()
  await withApp(app, async baseUrl => {
    const response = await fetch(`${baseUrl}/api/admin/dashboard?months=6`, {
      headers: { cookie: 'carepoint_session=valid-session' },
    })
    assert.equal(response.status, 200)
    const body = await response.json()
    assert.equal(body.dashboard.periodMonths, 6)
    assert.deepEqual(calls, [{ months: '6' }])
  })
})

test('dashboard route allows super admins and forwards the requested period', async () => {
  const { app, calls } = createHarness({ role: 'super_admin' })
  await withApp(app, async baseUrl => {
    const response = await fetch(`${baseUrl}/api/admin/dashboard?months=12`, {
      headers: { cookie: 'carepoint_session=valid-session' },
    })
    assert.equal(response.status, 200)
    assert.deepEqual(calls, [{ months: '12' }])
  })
})

test('dashboard route rejects unsupported query parameters', async () => {
  const { app, calls } = createHarness()
  await withApp(app, async baseUrl => {
    const response = await fetch(`${baseUrl}/api/admin/dashboard?range=year`, {
      headers: { cookie: 'carepoint_session=valid-session' },
    })
    assert.equal(response.status, 400)
    assert.equal(calls.length, 0)
  })
})

test('dashboard route maps invalid periods and service failures to safe errors', async () => {
  const invalidHarness = createHarness({
    dashboardError: new AdminDashboardInputError(),
  })
  await withApp(invalidHarness.app, async baseUrl => {
    const response = await fetch(`${baseUrl}/api/admin/dashboard?months=0`, {
      headers: { cookie: 'carepoint_session=valid-session' },
    })
    assert.equal(response.status, 400)
    assert.deepEqual(await response.json(), { error: 'Dashboard period is invalid.' })
  })

  const failureHarness = createHarness({
    dashboardError: new Error('database unavailable'),
  })
  await withApp(failureHarness.app, async baseUrl => {
    const response = await fetch(`${baseUrl}/api/admin/dashboard`, {
      headers: { cookie: 'carepoint_session=valid-session' },
    })
    assert.equal(response.status, 500)
    assert.deepEqual(await response.json(), { error: 'Dashboard data could not be retrieved.' })
  })
})
