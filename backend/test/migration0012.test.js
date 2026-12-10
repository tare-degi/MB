import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'

const migrationUrl = new URL(
  '../migrations/0012_offer_booking_support.sql',
  import.meta.url,
)
const rollbackUrl = new URL(
  '../migrations/0012_offer_booking_support_rollback.sql',
  import.meta.url,
)

test('0012 extends offer slot status and patient notification types safely', async () => {
  const sql = await readFile(migrationUrl, 'utf8')

  assert.match(sql, /\bBEGIN\s*;/i)
  assert.match(sql, /\bCOMMIT\s*;/i)
  assert.match(sql, /'0011_appointment_offers'/)
  assert.match(sql, /'0012_offer_booking_support'/)
  assert.match(sql, /public\.schema_migrations/)
  assert.match(sql, /public\.appointment_offer_slots/)
  assert.match(sql, /public\.patient_notifications/)

  assert.match(
    sql,
    /DROP CONSTRAINT appointment_offer_slots_status_valid,\s*ADD CONSTRAINT appointment_offer_slots_status_valid\s+CHECK \(status IN \('available', 'withdrawn', 'booked'\)\)/i,
  )
  assert.match(
    sql,
    /DROP CONSTRAINT patient_notifications_type_valid,\s*ADD CONSTRAINT patient_notifications_type_valid\s+CHECK \(type IN \('appointment_rescheduled', 'offer_published', 'offer_booked'\)\)/i,
  )
  assert.match(
    sql,
    /INSERT INTO schema_migrations \(name\)\s+VALUES \('0012_offer_booking_support'\)\s+ON CONFLICT \(name\) DO NOTHING/i,
  )
  assert.doesNotMatch(sql, /\bDROP\s+(TABLE|SCHEMA|FUNCTION|TRIGGER|VIEW|INDEX)\b/i)
})

test('0012 rollback guards against live offer booking and notification data before reverting', async () => {
  const sql = await readFile(rollbackUrl, 'utf8')

  assert.match(sql, /\bBEGIN\s*;/i)
  assert.match(sql, /\bCOMMIT\s*;/i)
  assert.match(sql, /status = 'booked'/)
  assert.match(sql, /type IN \('offer_published', 'offer_booked'\)/)
  assert.match(
    sql,
    /ADD CONSTRAINT appointment_offer_slots_status_valid\s+CHECK \(status IN \('available', 'withdrawn'\)\)/i,
  )
  assert.match(
    sql,
    /ADD CONSTRAINT patient_notifications_type_valid\s+CHECK \(type IN \('appointment_rescheduled'\)\)/i,
  )
  assert.match(
    sql,
    /DELETE FROM schema_migrations\s+WHERE name = '0012_offer_booking_support'/i,
  )
})
