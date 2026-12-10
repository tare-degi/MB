import test from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import createApp from '../src/app.js'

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

function createRouteHarness({ role = 'patient', status = 'active' } = {}) {
  const authMiddleware = {
    authenticate(req, res, next) {
      if (role === null) {
        return res.status(401).json({ error: 'Authentication required.' })
      }
      req.auth = {
        sessionId: 'session-1',
        userId: role === 'patient' ? 'patient-77' : 'doctor-9',
        role,
        status,
      }
      next()
    },
    requireRole(roleName) {
      return (req, res, next) => {
        if (!req.auth) return res.status(401).json({ error: 'Authentication required.' })
        if (req.auth.role !== roleName) return res.status(403).json({ error: 'Access denied.' })
        next()
      }
    },
  }

  const created = []
  const service = {
    async listOwnReviews() { return [] },
    async getAverageRating() { return { reviewCount: 0, averageRating: 0 } },
    async createReview({ appointmentId, patientId, rating, comment }) {
      created.push({ appointmentId, patientId, rating, comment })
      return { status: 'created', reviewId: 'review-1', createdAt: new Date(), doctorId: 'doctor-9' }
    },
  }

  const app = createApp({
    pool: { async query() { throw new Error('route must not query the database directly') } },
    doctorReviewService: service,
    authMiddleware,
  })
  return { app, created }
}

test('POST /api/patient/reviews allows an authenticated patient to submit a review', async () => {
  const { app, created } = createRouteHarness({ role: 'patient' })
  await withApp(app, async url => {
    const response = await fetch(`${url}/api/patient/reviews`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        cookie: 'carepoint_session=valid-session',
        'x-csrf-token': 'valid-csrf',
      },
      body: JSON.stringify({ appointmentId: 'appt-42', rating: 5, comment: 'Great care.' }),
    })
    assert.equal(response.status, 201)
    const body = await response.json()
    assert.equal(body.status, 'created')
    assert.equal(body.reviewId, 'review-1')
  })
  assert.deepEqual(created, [{ appointmentId: 'appt-42', patientId: 'patient-77', rating: 5, comment: 'Great care.' }])
})

test('POST /api/patient/reviews derives patientId from session, not request body', async () => {
  const { app, created } = createRouteHarness({ role: 'patient' })
  await withApp(app, async url => {
    await fetch(`${url}/api/patient/reviews`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        cookie: 'carepoint_session=valid-session',
        'x-csrf-token': 'valid-csrf',
      },
      body: JSON.stringify({ appointmentId: 'appt-42', patientId: 'forged-patient', rating: 5, comment: 'x' }),
    })
  })
  assert.deepEqual(created, [{ appointmentId: 'appt-42', patientId: 'patient-77', rating: 5, comment: 'x' }])
})

test('POST /api/patient/reviews rejects missing appointmentId', async () => {
  const { app } = createRouteHarness({ role: 'patient' })
  await withApp(app, async url => {
    const response = await fetch(`${url}/api/patient/reviews`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        cookie: 'carepoint_session=valid-session',
        'x-csrf-token': 'valid-csrf',
      },
      body: JSON.stringify({ rating: 5 }),
    })
    assert.equal(response.status, 400)
  })
})

test('POST /api/patient/reviews rejects invalid ratings', async () => {
  const { app } = createRouteHarness({ role: 'patient' })
  await withApp(app, async url => {
    const response = await fetch(`${url}/api/patient/reviews`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        cookie: 'carepoint_session=valid-session',
        'x-csrf-token': 'valid-csrf',
      },
      body: JSON.stringify({ appointmentId: 'appt-42', rating: 0 }),
    })
    assert.equal(response.status, 400)
  })
})

test('POST /api/patient/reviews rejects unauthenticated requests', async () => {
  const { app } = createRouteHarness({ role: null })
  await withApp(app, async url => {
    const response = await fetch(`${url}/api/patient/reviews`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ appointmentId: 'appt-42', rating: 5 }),
    })
    assert.equal(response.status, 401)
  })
})

test('GET /api/doctor/reviews is read-only for doctors (no POST route)', async () => {
  const { app } = createRouteHarness({ role: 'doctor' })
  await withApp(app, async url => {
    const response = await fetch(`${url}/api/doctor/reviews`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        cookie: 'carepoint_session=valid-session',
        'x-csrf-token': 'valid-csrf',
      },
      body: JSON.stringify({ appointmentId: 'appt-42', rating: 5 }),
    })
    assert.equal(response.status, 404)
  })
})

test('doctor review route GET requires Doctor role', async () => {
  const { app } = createRouteHarness({ role: 'patient' })
  await withApp(app, async url => {
    const response = await fetch(`${url}/api/doctor/reviews`, {
      method: 'GET',
      headers: {
        cookie: 'carepoint_session=valid-session',
        'x-csrf-token': 'valid-csrf',
      },
    })
    assert.equal(response.status, 403)
  })
})
