/** Run work on one checked-out PostgreSQL client and always release it. */
export async function withTransaction(pool, work) {
  if (!pool || typeof pool.connect !== 'function') {
    throw new TypeError('A PostgreSQL pool with connect() is required.')
  }
  if (typeof work !== 'function') {
    throw new TypeError('Transaction work must be a function.')
  }

  const client = await pool.connect()
  let primaryError = null
  let rollbackError = null

  try {
    await client.query('BEGIN')
    const result = await work(client)
    await client.query('COMMIT')
    return result
  } catch (error) {
    primaryError = error
    try {
      await client.query('ROLLBACK')
    } catch (errorDuringRollback) {
      rollbackError = errorDuringRollback
    }
    throw error
  } finally {
    try {
      // Passing a rollback failure tells node-postgres to discard a potentially
      // unusable client instead of returning it to the pool.
      if (rollbackError) client.release(rollbackError)
      else client.release()
    } catch (releaseError) {
      if (!primaryError) throw releaseError
    }
  }
}
