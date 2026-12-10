import test from 'node:test'
import assert from 'node:assert/strict'
import { withTransaction } from '../src/db/transaction.js'

function fakePool({ failOn, failure = new Error(`${failOn} failed`) } = {}) {
  const calls = []
  const releaseCalls = []
  const client = {
    async query(sql) {
      calls.push(sql)
      if (sql === failOn) throw failure
      return { rows: [] }
    },
    release(error) { releaseCalls.push(error) },
  }
  return {
    calls,
    releaseCalls,
    pool: { async connect() { return client } },
  }
}

test('commits successful work and releases the client', async () => {
  const fake = fakePool()
  const result = await withTransaction(fake.pool, async (client) => {
    await client.query('SELECT 1')
    return 'done'
  })
  assert.equal(result, 'done')
  assert.deepEqual(fake.calls, ['BEGIN', 'SELECT 1', 'COMMIT'])
  assert.deepEqual(fake.releaseCalls, [undefined])
})

test('rolls back after work query failure and preserves the query error', async () => {
  const failure = new Error('query failed')
  const fake = fakePool({ failOn: 'SELECT broken', failure })
  await assert.rejects(withTransaction(fake.pool, (client) => client.query('SELECT broken')), failure)
  assert.deepEqual(fake.calls, ['BEGIN', 'SELECT broken', 'ROLLBACK'])
  assert.deepEqual(fake.releaseCalls, [undefined])
})

test('rolls back after commit failure and releases the client', async () => {
  const failure = new Error('commit failed')
  const fake = fakePool({ failOn: 'COMMIT', failure })
  await assert.rejects(withTransaction(fake.pool, async () => 'result'), failure)
  assert.deepEqual(fake.calls, ['BEGIN', 'COMMIT', 'ROLLBACK'])
  assert.deepEqual(fake.releaseCalls, [undefined])
})

test('preserves the original error and discards the client if rollback also fails', async () => {
  const original = new Error('work failed')
  const rollback = new Error('rollback failed')
  const fake = fakePool()
  const query = fake.pool.connect
  fake.pool.connect = async () => {
    const client = await query.call(fake.pool)
    const baseQuery = client.query
    client.query = async (sql) => {
      if (sql === 'ROLLBACK') throw rollback
      if (sql === 'SELECT broken') throw original
      return baseQuery(sql)
    }
    return client
  }
  await assert.rejects(withTransaction(fake.pool, (client) => client.query('SELECT broken')), original)
  assert.deepEqual(fake.calls, ['BEGIN'])
  assert.deepEqual(fake.releaseCalls, [rollback])
})

test('releases the client if BEGIN fails', async () => {
  const failure = new Error('begin failed')
  const fake = fakePool({ failOn: 'BEGIN', failure })
  await assert.rejects(withTransaction(fake.pool, async () => {}), failure)
  assert.deepEqual(fake.calls, ['BEGIN', 'ROLLBACK'])
  assert.deepEqual(fake.releaseCalls, [undefined])
})

test('requires a pool and callback', async () => {
  await assert.rejects(withTransaction({}, async () => {}), /pool with connect/)
  await assert.rejects(withTransaction({ connect() {} }, null), /work must be a function/)
})
