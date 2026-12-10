import test from 'node:test'
import assert from 'node:assert/strict'
import { createDoctorDateAvailabilityRepository } from '../doctorDateAvailabilityRepository.js'

function createMockTxPool(handler) {
  const events = []
  let releasedCount = 0
  const client = {
    async query(sql, params) {
      const trimmed = sql.trim().split(/\s+/)[0].toUpperCase()
      if (trimmed === 'BEGIN' || trimmed === 'COMMIT' || trimmed === 'ROLLBACK') {
        events.push(trimmed)
        return { rows: [] }
      }
      return handler(sql, params, events)
    },
    release() {
      releasedCount += 1
    },
  }
  return {
    events,
    getReleasedCount: () => releasedCount,
    async query(sql, params) {
      return handler(sql, params, events)
    },
    async connect() {
      return client
    },
  }
}

await test('publishOwnAvailabilities explicitly rolls back all entries on SQLSTATE 23P01 and releases client once', async () => {
  let insertCount = 0
  const pool = createMockTxPool((sql) => {
    if (sql.includes('FROM users AS u')) {
      return { rows: [{ user_id: '55', profile_id: '12' }] }
    }
    if (sql.includes('INSERT INTO doctor_date_availabilities')) {
      insertCount += 1
      if (insertCount === 1) {
        return {
          rows: [{
            id: '1',
            available_date: '2026-12-11',
            start_time: '09:00:00',
            end_time: '12:00:00',
            created_at: new Date(),
            updated_at: new Date(),
          }],
        }
      }
      const err = new Error('exclusion violation')
      err.code = '23P01'
      throw err
    }
    return { rows: [] }
  })

  const repo = createDoctorDateAvailabilityRepository({ pool })
  const result = await repo.publishOwnAvailabilities('55', [
    { availableDate: '2026-12-11', windows: [{ startTime: '09:00', endTime: '12:00' }] },
    { availableDate: '2026-12-12', windows: [{ startTime: '09:00', endTime: '12:00' }] },
  ])

  assert.deepEqual(result, {
    status: 'overlap_conflict',
    availableDate: '2026-12-12',
    startTime: '09:00',
    endTime: '12:00',
  })
  assert.deepEqual(pool.events, ['BEGIN', 'ROLLBACK'])
  assert.equal(pool.getReleasedCount(), 1)
})

await test('publishOwnAvailabilities commits normally on success', async () => {
  const pool = createMockTxPool((sql) => {
    if (sql.includes('FROM users AS u')) {
      return { rows: [{ user_id: '55', profile_id: '12' }] }
    }
    if (sql.includes('INSERT INTO doctor_date_availabilities')) {
      return {
        rows: [{
          id: '1',
          available_date: '2026-12-11',
          start_time: '09:00:00',
          end_time: '12:00:00',
          created_at: new Date(),
          updated_at: new Date(),
        }],
      }
    }
    return { rows: [] }
  })

  const repo = createDoctorDateAvailabilityRepository({ pool })
  const result = await repo.publishOwnAvailabilities('55', [
    { availableDate: '2026-12-11', windows: [{ startTime: '09:00', endTime: '12:00' }] },
  ])

  assert.equal(result.status, 'published')
  assert.equal(result.availabilities.length, 1)
  assert.deepEqual(pool.events, ['BEGIN', 'COMMIT'])
  assert.equal(pool.getReleasedCount(), 1)
})

await test('updateOwnAvailability locks doctor_profiles FOR UPDATE OF dp and explicitly rolls back on 23P01', async () => {
  const seenSql = []
  const pool = createMockTxPool((sql) => {
    seenSql.push(sql)
    if (sql.includes('FROM users AS u')) {
      return { rows: [{ user_id: '55', profile_id: '12' }] }
    }
    if (sql.includes('FROM doctor_date_availabilities')) {
      return {
        rows: [{
          id: '9',
          available_date: '2026-12-11',
          start_time: '09:00:00',
          end_time: '12:00:00',
        }],
      }
    }
    if (sql.includes('FROM appointments')) {
      return { rows: [] }
    }
    if (sql.includes('UPDATE doctor_date_availabilities')) {
      const err = new Error('exclusion violation')
      err.code = '23P01'
      throw err
    }
    return { rows: [] }
  })

  const repo = createDoctorDateAvailabilityRepository({ pool })
  const result = await repo.updateOwnAvailability('55', '9', { startTime: '13:00', endTime: '16:00' })

  assert.equal(seenSql[0].includes('FOR UPDATE OF dp'), true)
  assert.deepEqual(result, { status: 'overlap_conflict', availableDate: '2026-12-11' })
  assert.deepEqual(pool.events, ['BEGIN', 'ROLLBACK'])
  assert.equal(pool.getReleasedCount(), 1)
})

await test('deterministic concurrency: deleteOwnAvailability serializes on doctor_profiles lock and sees concurrent booking while independent doctors run unblocked', async () => {
  // Simulate row-level lock per doctor profile ID
  const profileLocks = new Map()
  const appointmentsByDoctor = new Map()
  let bookingCommittedResolve
  const bookingStarted = new Promise(resolve => { bookingCommittedResolve = resolve })

  const pool = {
    async query() { return { rows: [] } },
    async connect() {
      let heldProfileId = null
      return {
        async query(sql, params) {
          const trimmed = sql.trim().split(/\s+/)[0].toUpperCase()
          if (trimmed === 'BEGIN') return { rows: [] }
          if (trimmed === 'COMMIT' || trimmed === 'ROLLBACK') {
            if (heldProfileId) {
              const lock = profileLocks.get(heldProfileId)
              profileLocks.delete(heldProfileId)
              lock?.resolve()
              heldProfileId = null
            }
            return { rows: [] }
          }
          if (sql.includes('FOR UPDATE OF dp')) {
            const userId = params[0]
            const profileId = userId === '55' ? '12' : '99'
            while (profileLocks.has(profileId)) {
              await profileLocks.get(profileId).promise
            }
            let releaseLock
            const lockPromise = new Promise(r => { releaseLock = r })
            profileLocks.set(profileId, { promise: lockPromise, resolve: releaseLock })
            heldProfileId = profileId
            return { rows: [{ user_id: userId, profile_id: profileId }] }
          }
          if (sql.includes('FROM doctor_date_availabilities')) {
            return {
              rows: [{
                id: '9',
                available_date: '2026-12-11',
                start_time: '09:00:00',
                end_time: '12:00:00',
              }],
            }
          }
          if (sql.includes('FROM appointments')) {
            const doctorUserId = params[0]
            return { rows: appointmentsByDoctor.get(doctorUserId) ?? [] }
          }
          return { rows: [] }
        },
        release() {},
      }
    },
  }

  // Doctor 55 (profile 12) has an active booking in-flight holding FOR SHARE OF dp
  let releaseShareLock
  const shareLockPromise = new Promise(r => { releaseShareLock = r })
  profileLocks.set('12', { promise: shareLockPromise, resolve: releaseShareLock })

  const repo = createDoctorDateAvailabilityRepository({ pool })

  // Doctor 55 tries to delete availability while Patient booking is in-flight
  const deleteDoc55Promise = repo.deleteOwnAvailability('55', '9')

  // Independent Doctor 77 (profile 99) deletes their own availability without being blocked by Doctor 55
  const deleteDoc77Result = await repo.deleteOwnAvailability('77', '15')
  assert.deepEqual(deleteDoc77Result, { status: 'deleted', id: '15' })

  // Patient booking commits pending appointment for Doctor 55 and releases FOR SHARE OF dp
  appointmentsByDoctor.set('55', [{ scheduled_time: '10:00:00', duration_minutes: 30 }])
  profileLocks.delete('12')
  releaseShareLock()
  bookingCommittedResolve()
  await bookingStarted

  const deleteDoc55Result = await deleteDoc55Promise
  assert.deepEqual(deleteDoc55Result, {
    status: 'has_active_appointments',
    availableDate: '2026-12-11',
  })
})
