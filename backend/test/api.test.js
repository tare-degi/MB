import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import test from 'node:test'
import createApp from '../src/app.js'

const doctorRow = {
  id: '42',
  first_name: 'Ada',
  last_name: 'Okafor',
  title: 'Dr.',
  bio: 'Primary care physician.',
  years_of_experience: 8,
  consultation_fee: '450.00',
  practice_location: 'Central Clinic',
  clinic_name: 'Carepoint Clinic',
  photo_url: null,
  languages: ['English'],
  account_status: 'active',
  approval_status: 'approved',
  directory_status: 'available',
  specialties: [
    { id: '7', name: 'Cardiology', slug: 'cardiology', isPrimary: true },
    { id: '9', name: 'Internal Medicine', slug: 'internal-medicine', isPrimary: false },
  ],
}

const specialtyRows = [
  { id: 7, name: 'Cardiology', slug: 'cardiology', description: 'Heart care' },
  { id: 9, name: 'Internal Medicine', slug: 'internal-medicine', description: 'Adult care' },
]

function fakePool({ doctors = [doctorRow], specialties = specialtyRows, error = null } = {}) {
  const calls = []
  return {
    calls,
    async query(sql, values = []) {
      calls.push({ sql, values })
      if (error) throw error
      if (/\bFROM\s+specialties\b/i.test(sql)) return { rows: specialties }
      if (/\bFROM\s+users\s+AS\s+u\b/i.test(sql)) {
        const eligibleDoctors = doctors.filter(doctor => (
          doctor.account_status === 'active'
          && doctor.approval_status === 'approved'
          && doctor.directory_status === 'available'
        ))
        if (values.length) return { rows: eligibleDoctors.filter(doctor => doctor.id === values[0]) }
        return { rows: eligibleDoctors }
      }
      throw new Error('Unexpected SQL query in fake pool')
    },
  }
}

async function withApp(app, callback) {
  const server = createServer(app)
  await new Promise((resolve, reject) => {
    server.once('error', reject)
    server.listen(0, '127.0.0.1', resolve)
  })

  try {
    const { port } = server.address()
    await callback(`http://127.0.0.1:${port}`)
  } finally {
    await new Promise((resolve, reject) => {
      server.close(error => error ? reject(error) : resolve())
    })
  }
}

test('GET /api/health returns a liveness response without invoking database checks', async () => {
  const pool = fakePool()
  let healthCheckCalls = 0
  const app = createApp({
    pool,
    checkDatabase: async () => {
      healthCheckCalls += 1
      return { connected: true }
    },
  })

  await withApp(app, async baseUrl => {
    const response = await fetch(`${baseUrl}/api/health`)
    const body = await response.json()

    assert.equal(response.status, 200)
    assert.equal(body.status, 'ok')
    assert.equal(body.service, 'carepoint-backend')
    assert.equal(Number.isNaN(Date.parse(body.timestamp)), false)
    assert.equal(healthCheckCalls, 0)
    assert.equal(pool.calls.length, 0)
  })
})

test('GET /api/health/db returns success from the injected health checker', async () => {
  const expected = { status: 'ok', connected: true, latencyMs: 2, target: { database: 'test' } }
  const app = createApp({ pool: fakePool(), checkDatabase: async () => expected })

  await withApp(app, async baseUrl => {
    const response = await fetch(`${baseUrl}/api/health/db`)
    assert.equal(response.status, 200)
    assert.deepEqual(await response.json(), expected)
  })
})

test('GET /api/health/db returns 503 when the injected health checker reports failure', async () => {
  const expected = { status: 'unavailable', connected: false, message: 'database unavailable', latencyMs: 3 }
  const app = createApp({ pool: fakePool(), checkDatabase: async () => expected })

  await withApp(app, async baseUrl => {
    const response = await fetch(`${baseUrl}/api/health/db`)
    assert.equal(response.status, 503)
    assert.deepEqual(await response.json(), expected)
  })
})

test('GET /api/specialties returns database rows as JSON', async () => {
  const pool = fakePool()
  const app = createApp({ pool, checkDatabase: async () => ({ connected: false }) })

  await withApp(app, async baseUrl => {
    const response = await fetch(`${baseUrl}/api/specialties`)
    assert.equal(response.status, 200)
    assert.deepEqual(await response.json(), specialtyRows)
    assert.equal(pool.calls.length, 1)
    assert.match(pool.calls[0].sql, /ORDER BY lower\(name\)/)
  })
})

test('GET /api/specialties returns an empty array when there are no specialties', async () => {
  const pool = fakePool({ specialties: [] })
  const app = createApp({ pool, checkDatabase: async () => ({ connected: false }) })

  await withApp(app, async baseUrl => {
    const response = await fetch(`${baseUrl}/api/specialties`)
    assert.equal(response.status, 200)
    assert.deepEqual(await response.json(), [])
    assert.equal(pool.calls.length, 1)
  })
})

test('GET /api/doctors returns the public doctor shape with every specialty', async () => {
  const pool = fakePool()
  const app = createApp({ pool, checkDatabase: async () => ({ connected: false }) })

  await withApp(app, async baseUrl => {
    const response = await fetch(`${baseUrl}/api/doctors`)
    const body = await response.json()

    assert.equal(response.status, 200)
    assert.match(pool.calls[0].sql, /u\.status = 'active'/)
    assert.match(pool.calls[0].sql, /dp\.approval_status = 'approved'/)
    assert.match(pool.calls[0].sql, /dp\.directory_status = 'available'/)
    assert.deepEqual(body, [{
      id: '42',
      firstName: 'Ada',
      lastName: 'Okafor',
      displayName: 'Dr. Ada Okafor',
      title: 'Dr.',
      specialties: doctorRow.specialties,
      primarySpecialty: { id: '7', name: 'Cardiology', slug: 'cardiology' },
      yearsOfExperience: 8,
      practiceLocation: 'Central Clinic',
      clinicName: 'Carepoint Clinic',
      consultationFee: '450.00',
      bio: 'Primary care physician.',
      photoUrl: null,
      languages: ['English'],
      directoryStatus: 'available',
    }])
    assert.equal(pool.calls.length, 1)
  })
})

test('GET /api/doctors excludes profiles that are not publicly eligible', async t => {
  const ineligibleDoctors = [
    { ...doctorRow, id: '43', approval_status: 'pending' },
    { ...doctorRow, id: '44', approval_status: 'rejected' },
    { ...doctorRow, id: '45', account_status: 'inactive' },
    { ...doctorRow, id: '46', directory_status: 'unavailable' },
    { ...doctorRow, id: '47', directory_status: 'on_leave' },
  ]
  const pool = fakePool({ doctors: [doctorRow, ...ineligibleDoctors] })
  const app = createApp({ pool, checkDatabase: async () => ({ connected: false }) })

  await withApp(app, async baseUrl => {
    const response = await fetch(`${baseUrl}/api/doctors`)
    const body = await response.json()

    assert.equal(response.status, 200)
    assert.deepEqual(body.map(doctor => doctor.id), ['42'])
  })

  for (const doctor of ineligibleDoctors) {
    await t.test(`${doctor.id} is excluded`, async () => {
      const detailPool = fakePool({ doctors: [doctor] })
      const detailApp = createApp({ pool: detailPool, checkDatabase: async () => ({ connected: false }) })

      await withApp(detailApp, async baseUrl => {
        const response = await fetch(`${baseUrl}/api/doctors/${doctor.id}`)
        assert.equal(response.status, 404)
        assert.deepEqual(await response.json(), { error: 'Doctor not found' })
        assert.match(detailPool.calls[0].sql, /u\.status = 'active'/)
        assert.match(detailPool.calls[0].sql, /dp\.approval_status = 'approved'/)
        assert.match(detailPool.calls[0].sql, /dp\.directory_status = 'available'/)
      })
    })
  }
})

test('GET /api/doctors returns an empty array when there are no doctors', async () => {
  const pool = fakePool({ doctors: [] })
  const app = createApp({ pool, checkDatabase: async () => ({ connected: false }) })

  await withApp(app, async baseUrl => {
    const response = await fetch(`${baseUrl}/api/doctors`)
    assert.equal(response.status, 200)
    assert.deepEqual(await response.json(), [])
    assert.equal(pool.calls.length, 1)
  })
})

test('GET /api/doctors/:id returns one doctor and binds the ID as a parameter', async () => {
  const pool = fakePool()
  const app = createApp({ pool, checkDatabase: async () => ({ connected: false }) })

  await withApp(app, async baseUrl => {
    const response = await fetch(`${baseUrl}/api/doctors/42`)
    const doctor = await response.json()

    assert.equal(response.status, 200)
    assert.deepStrictEqual(doctor, {
      id: '42',
      firstName: 'Ada',
      lastName: 'Okafor',
      displayName: 'Dr. Ada Okafor',
      title: 'Dr.',
      specialties: [
        { id: '7', name: 'Cardiology', slug: 'cardiology', isPrimary: true },
        { id: '9', name: 'Internal Medicine', slug: 'internal-medicine', isPrimary: false },
      ],
      primarySpecialty: { id: '7', name: 'Cardiology', slug: 'cardiology' },
      yearsOfExperience: 8,
      practiceLocation: 'Central Clinic',
      clinicName: 'Carepoint Clinic',
      consultationFee: '450.00',
      bio: 'Primary care physician.',
      photoUrl: null,
      languages: ['English'],
      directoryStatus: 'available',
    })
    assert.deepEqual(pool.calls[0].values, ['42'])
  })
})

test('GET /api/doctors/:id returns 404 when no doctor matches', async () => {
  const pool = fakePool({ doctors: [] })
  const app = createApp({ pool, checkDatabase: async () => ({ connected: false }) })

  await withApp(app, async baseUrl => {
    const response = await fetch(`${baseUrl}/api/doctors/42`)
    assert.equal(response.status, 404)
    assert.deepEqual(await response.json(), { error: 'Doctor not found' })
    assert.deepEqual(pool.calls[0].values, ['42'])
  })
})

test('GET /api/doctors/:id returns 404 without querying for invalid IDs', async t => {
  for (const id of ['0', 'nope', '9223372036854775808']) {
    await t.test(id, async () => {
      const pool = fakePool()
      const app = createApp({ pool, checkDatabase: async () => ({ connected: false }) })

      await withApp(app, async baseUrl => {
        const response = await fetch(`${baseUrl}/api/doctors/${id}`)
        assert.equal(response.status, 404)
        assert.deepEqual(await response.json(), { error: 'Doctor not found' })
        assert.equal(pool.calls.length, 0)
      })
    })
  }
})

test('database errors use the centralized generic 500 response', async t => {
  t.mock.method(console, 'error', () => {})
  const pool = fakePool({ error: new Error('simulated database failure') })
  const app = createApp({ pool, checkDatabase: async () => ({ connected: false }) })

  await withApp(app, async baseUrl => {
    const response = await fetch(`${baseUrl}/api/specialties`)
    assert.equal(response.status, 500)
    assert.deepEqual(await response.json(), { error: 'Internal Server Error' })
  })
})

test('doctor database errors use the centralized generic 500 response', async t => {
  t.mock.method(console, 'error', () => {})
  const pool = fakePool({ error: new Error('simulated doctor query failure') })
  const app = createApp({ pool, checkDatabase: async () => ({ connected: false }) })

  await withApp(app, async baseUrl => {
    const response = await fetch(`${baseUrl}/api/doctors`)
    assert.equal(response.status, 500)
    assert.deepEqual(await response.json(), { error: 'Internal Server Error' })
    assert.equal(pool.calls.length, 1)
  })
})

test('a rejected database health check uses the centralized generic 500 response', async t => {
  t.mock.method(console, 'error', () => {})
  const app = createApp({
    pool: fakePool(),
    checkDatabase: async () => {
      throw new Error('simulated health checker failure')
    },
  })

  await withApp(app, async baseUrl => {
    const response = await fetch(`${baseUrl}/api/health/db`)
    assert.equal(response.status, 500)
    assert.deepEqual(await response.json(), { error: 'Internal Server Error' })
  })
})

test('unknown routes use the JSON 404 handler', async () => {
  const app = createApp({ pool: fakePool(), checkDatabase: async () => ({ connected: false }) })

  await withApp(app, async baseUrl => {
    const response = await fetch(`${baseUrl}/api/not-a-route`)
    assert.equal(response.status, 404)
    assert.deepEqual(await response.json(), {
      error: 'Not Found',
      message: 'Cannot GET /api/not-a-route',
    })
  })
})
