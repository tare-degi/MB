import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'

const migrationUrl = new URL(
  '../migrations/0005_auth_session_two_factor_ordering_fix.sql',
  import.meta.url,
)

test('0005 fails closed and drops only the invalid session timestamp constraint', async () => {
  const sql = await readFile(migrationUrl, 'utf8')

  assert.match(sql, /\bBEGIN\s*;/i)
  assert.match(sql, /\bCOMMIT\s*;/i)
  assert.match(sql, /'0001_initial_schema'/)
  assert.match(sql, /'0002_seed_specialties'/)
  assert.match(sql, /'0003_auth'/)
  assert.match(sql, /'0004_auth_roles_and_account_management'/)
  assert.match(sql, /public\.schema_migrations/)
  assert.match(sql, /public\.auth_sessions/)
  assert.match(sql, /auth_sessions_two_factor_after_creation/)
  assert.match(sql, /two_factor_at IS NULL OR two_factor_at >= created_at/)
  const alterStatements = [...sql.matchAll(/\bALTER TABLE\b[\s\S]*?;/gi)]
    .map(([statement]) => statement.trim().replace(/\s+/g, ' '))
  assert.deepEqual(alterStatements, [
    'ALTER TABLE public.auth_sessions DROP CONSTRAINT auth_sessions_two_factor_after_creation;',
  ])
  assert.match(sql, /INSERT INTO public\.schema_migrations \(name, applied_at\)\s+VALUES \('0005_auth_session_two_factor_ordering_fix', now\(\)\)/i)
  assert.doesNotMatch(sql, /\bDROP\s+(TABLE|SCHEMA|FUNCTION|TRIGGER|VIEW|INDEX)\b/i)
})
