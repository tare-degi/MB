import { pool, databaseTarget } from './pool.js'

// Maps driver error codes to short, safe explanations. Raw driver errors can
// contain connection details, so only these generic strings are ever returned.
const SAFE_REASONS = {
  ECONNREFUSED: 'database is not accepting connections (is PostgreSQL running?)',
  ENOENT: 'database host or socket could not be found',
  ECONNRESET: 'connection was reset by the database',
  ETIMEDOUT: 'connection timed out',
  EAI_AGAIN: 'database host could not be resolved',
  ENOTFOUND: 'database host could not be resolved',
  '28P01': 'authentication failed (check PGUSER and PGPASSWORD)',
  '28000': 'authentication failed (check PGUSER and PGPASSWORD)',
  '3D000': 'database does not exist (check PGDATABASE)',
}

function safeReason(error) {
  if (!error) return 'could not reach the database'
  if (SAFE_REASONS[error.code]) return SAFE_REASONS[error.code]
  // Both the client ("timeout expired") and the pool ("Connection terminated
  // due to connection timeout") report connection timeouts without a code.
  if (typeof error.message === 'string' && /timeout/i.test(error.message)) {
    return 'connection timed out'
  }
  // Unknown failures fall back to a generic message (no internals leaked).
  return 'could not reach the database'
}

// Short PostgreSQL connectivity probe. Never throws, always releases its
// client back to the pool, and never exposes credentials or raw errors.
export async function checkDatabase() {
  const startedAt = Date.now()
  let client
  try {
    client = await pool.connect()
    await client.query('SELECT 1')
    return {
      status: 'ok',
      connected: true,
      latencyMs: Date.now() - startedAt,
      target: databaseTarget,
    }
  } catch (error) {
    return {
      status: 'unavailable',
      connected: false,
      message: safeReason(error),
      latencyMs: Date.now() - startedAt,
      target: databaseTarget,
    }
  } finally {
    client?.release()
  }
}
