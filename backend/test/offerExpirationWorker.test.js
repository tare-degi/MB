import test from 'node:test'
import assert from 'node:assert/strict'
import {
  createOfferExpirationWorker,
  resolveExpirationIntervalMs,
} from '../src/workers/offerExpirationWorker.js'

test('resolveExpirationIntervalMs validates explicit and env overrides safely', () => {
  assert.equal(resolveExpirationIntervalMs(undefined, {}), 60_000)
  assert.equal(resolveExpirationIntervalMs(undefined, { OFFER_EXPIRATION_INTERVAL_MS: '' }), 60_000)
  assert.equal(resolveExpirationIntervalMs(undefined, { OFFER_EXPIRATION_INTERVAL_MS: '15000' }), 15_000)
  assert.equal(resolveExpirationIntervalMs(5000, {}), 5000)

  for (const bad of ['0', '-100', 'abc', '12.5']) {
    assert.throws(
      () => resolveExpirationIntervalMs(undefined, { OFFER_EXPIRATION_INTERVAL_MS: bad }),
      TypeError
    )
  }
  for (const badExplicit of [0, -1, 1.5, '5000', null]) {
    assert.throws(() => resolveExpirationIntervalMs(badExplicit, {}), TypeError)
  }
})

test('offerExpirationWorker prevents overlapping runs and supports idempotent start/stop with immediate run', async () => {
  let releaseQuery
  const queryStarted = new Promise(resolve => {
    releaseQuery = resolve
  })
  let resolveGate
  const gate = new Promise(resolve => {
    resolveGate = resolve
  })

  let selectCount = 0
  const fakePool = {
    async connect() {
      return {
        async query(sql) {
          if (sql === 'BEGIN' || sql === 'COMMIT' || sql === 'ROLLBACK') return { rows: [] }
          selectCount += 1
          releaseQuery()
          await gate
          return { rows: [] }
        },
        release() {},
      }
    },
  }
  const worker = createOfferExpirationWorker({
    pool: fakePool,
    auditService: { async record() {} },
    intervalMs: 60_000,
  })

  const firstRun = worker.runOnce()
  await queryStarted
  const overlapping = await worker.runOnce()
  assert.deepEqual(overlapping, { skipped: true, expiredCount: 0, failedCount: 0 })

  resolveGate()
  const firstResult = await firstRun
  assert.deepEqual(firstResult, { skipped: false, expiredCount: 0, failedCount: 0 })
  assert.equal(selectCount, 1)

  // Immediate execution on start(), idempotent start() and stop()
  let startSelects = 0
  const immediatePool = {
    async connect() {
      return {
        async query(sql) {
          if (sql.includes('FROM appointment_offers')) startSelects += 1
          return { rows: [] }
        },
        release() {},
      }
    },
  }
  const w2 = createOfferExpirationWorker({
    pool: immediatePool,
    auditService: { async record() {} },
    intervalMs: 60_000,
  })
  w2.start()
  w2.start()
  await new Promise(resolve => setTimeout(resolve, 25))
  w2.stop()
  w2.stop()
  assert.equal(startSelects, 1)
})

test('offerExpirationWorker isolates per-offer audit failures with savepoints', async () => {
  const queries = []
  const fakePool = {
    async connect() {
      return {
        async query(sql, params) {
          queries.push({ sql: sql.trim().split('\n')[0], params })
          if (sql.includes('FROM appointment_offers')) {
            return {
              rows: [
                { id: '1', doctor_id: '10', patient_id: '20', status: 'published' },
                { id: '2', doctor_id: '10', patient_id: '21', status: 'draft' },
              ],
            }
          }
          return { rows: [] }
        },
        release() {},
      }
    },
  }

  const worker = createOfferExpirationWorker({
    pool: fakePool,
    intervalMs: 60_000,
    logger: { error() {} },
    auditService: {
      async record(event) {
        if (event.metadata.offerId === '1') {
          throw new Error('Simulated audit failure for offer 1')
        }
        return { id: '99' }
      },
    },
  })

  const res = await worker.runOnce()
  assert.deepEqual(res, { skipped: false, expiredCount: 1, failedCount: 1 })
  assert.ok(queries.some(q => q.sql === 'ROLLBACK TO SAVEPOINT expire_offer'))
  assert.ok(queries.some(q => q.sql === 'RELEASE SAVEPOINT expire_offer'))
  assert.ok(queries.some(q => q.sql === 'COMMIT'))
})
