import pg from 'pg'

const { Pool } = pg

// PostgreSQL connection settings come from the environment (see .env.example).
// In this protected test workspace, PGDATABASE is required and must never
// silently fall back to or target the live 'carepoint' database.
const database = process.env.PGDATABASE?.trim()
if (!database) {
  throw new Error('PGDATABASE is required. Refusing to fall back to a default database.')
}
if (database === 'carepoint') {
  throw new Error('Refusing to connect to the live "carepoint" database from the protected test workspace.')
}

const poolConfig = {
  host: process.env.PGHOST || 'localhost',
  port: Number.parseInt(process.env.PGPORT ?? '', 10) || 5432,
  database,
  user: process.env.PGUSER || 'carepoint_app',
  password: process.env.PGPASSWORD || undefined,
  // Fail fast when PostgreSQL is down instead of hanging health checks.
  connectionTimeoutMillis: 2000,
  idleTimeoutMillis: 10_000,
  max: 5,
}

export const pool = new Pool(poolConfig)

// Non-sensitive description of the configured target. Safe to return from a
// health endpoint: it never includes the password or a connection string.
export const databaseTarget = {
  host: poolConfig.host,
  port: poolConfig.port,
  database: poolConfig.database,
}

// Graceful shutdown hook (called from server.js): drains the pool so pooled
// connections are closed cleanly instead of being dropped.
export async function closePool() {
  await pool.end()
}
