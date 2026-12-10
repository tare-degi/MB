import test from 'node:test'
import assert from 'node:assert/strict'
import pg from 'pg'
import { createPatientAppointmentRepository } from '../patientAppointmentRepository.js'
import { createAuditService } from '../auditService.js'

// ----- Secure environment handling (approved design) -----
import { createAuthRepository } from '../authRepository.js'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseEnv } from 'node:util' // Node ≥ 20

const __filename = fileURLToPath(import.meta.url)
const __dirname = path.dirname(__filename)
const envPath = path.resolve(__dirname, '../../../.env')

if (!fs.existsSync(envPath)) {
  throw new Error(`Required .env file not found at ${envPath}`)
}

// Read the .env file *as‑is* and parse it – no trimming, no modification.
const rawEnv = fs.readFileSync(envPath, { encoding: 'utf8' })
const parsedEnv = parseEnv(rawEnv)
const pgPassword = parsedEnv.PGPASSWORD

// Reject missing, empty, or whitespace‑only passwords.
if (
  pgPassword === undefined ||
  pgPassword === '' ||
  /^\s+$/.test(pgPassword)
) {
  throw new Error('PGPASSWORD is missing, empty, or whitespace‑only in .env')
}

const { Pool } = pg
// Explicit connection configuration – approved settings.
const pool = new Pool({
  host: '127.0.0.1',
  port: 5432,
  user: 'carepoint_app',
  database: 'carepoint_migration_test',
  password: pgPassword, // exact value from .env
})

await test('PostgreSQL integration: afterCreate failure rolls back both appointment and audit record, and normal booking commits', async () => {
  // ---------------------------------------------------------------
  // Variables that will hold generated IDs – unchanged from original.
  // ---------------------------------------------------------------
  const suffix = `${Date.now()}_${Math.floor(Math.random() * 10000)}`
  let doctorUserId
  let doctorProfileId
  let patientUserId

  // ---------------------------------------------------------------
  // Capture the original test error using a boolean flag.
  // ---------------------------------------------------------------
  let originalError
  let testFailed = false

  try {
    // Verify we are connected to the correct database.
    const dbCheck = await pool.query('SELECT current_database() AS db')
    assert.equal(dbCheck.rows[0].db, 'carepoint_migration_test')

    // ------------------- Fixture INSERTs -----------------------
    const { rows: [doc] } = await pool.query(
      `INSERT INTO users (email, password_hash, first_name, last_name, role, status)
       VALUES ($1, repeat('x', 60), 'Doc', 'Rollback', 'doctor', 'active')
       RETURNING id::text AS id`,
      [`pg_rb_doc_${suffix}@test.local`]
    )
    doctorUserId = doc.id

    const { rows: [dp] } = await pool.query(
      `INSERT INTO doctor_profiles (user_id, approval_status, approved_at, directory_status)
       VALUES ($1, 'approved', now(), 'available')
       RETURNING id::text AS id`,
      [doctorUserId]
    )
    doctorProfileId = dp.id

    await pool.query(
      `INSERT INTO doctor_date_availabilities (doctor_id, available_date, start_time, end_time)
       VALUES ($1, '2026-12-15', '09:00', '12:00')`,
      [doctorProfileId]
    )

    const { rows: [pat] } = await pool.query(
      `INSERT INTO users (email, password_hash, first_name, last_name, role, status)
       VALUES ($1, repeat('x', 60), 'Pat', 'Rollback', 'patient', 'active')
       RETURNING id::text AS id`,
      [`pg_rb_pat_${suffix}@test.local`]
    )
    patientUserId = pat.id

    const repo = createPatientAppointmentRepository({ pool })
    const repository = createAuthRepository({ pool })
const auditService = createAuditService({ repository })

    // -----------------------------------------------------------
    // 1. Force afterCreate to fail (original scenario).
    // -----------------------------------------------------------
    await assert.rejects(
      () =>
        repo.createAppointment({
          patientId: patientUserId,
          doctorId: doctorUserId,
          scheduledDate: '2026-12-15',
          scheduledTime: '10:00',
          visitType: 'first_visit',
          consultationMode: 'in_person',
          reason: 'Rollback test',
          afterCreate: async (appointment, client) => {
            await auditService.record(
              {
                userId: patientUserId,
                eventType: 'appointment_requested',
                success: true,
                metadata: {
                  appointmentId: appointment.id,
                  doctorId: appointment.doctorId,
                  scheduledDate: appointment.scheduledDate,
                  scheduledTime: appointment.scheduledTime,
                  reference: appointment.reference,
                },
              },
              { queryable: client }
            )

            // Verify both rows are visible inside the same transaction.
            const inTxAppts = await client.query('SELECT id FROM appointments WHERE id = $1', [appointment.id])
            const inTxAudit = await client.query('SELECT id FROM auth_audit_log WHERE user_id = $1', [patientUserId])
            assert.equal(inTxAppts.rows.length, 1)
            assert.equal(inTxAudit.rows.length, 1)

            throw new Error('forced_afterCreate_failure')
          },
        }),
      /forced_afterCreate_failure/
    )

    // -----------------------------------------------------------
    // 2. Verify rollback – neither row should exist.
    // -----------------------------------------------------------
    const afterRbAppts = await pool.query('SELECT id FROM appointments WHERE patient_id = $1', [patientUserId])
    const afterRbAudit = await pool.query('SELECT id FROM auth_audit_log WHERE user_id = $1', [patientUserId])
    assert.equal(afterRbAppts.rows.length, 0)
    assert.equal(afterRbAudit.rows.length, 0)

    // -----------------------------------------------------------
    // 3. Normal booking – should commit both rows atomically.
    // -----------------------------------------------------------
    const created = await repo.createAppointment({
      patientId: patientUserId,
      doctorId: doctorUserId,
      scheduledDate: '2026-12-15',
      scheduledTime: '10:00',
      visitType: 'first_visit',
      consultationMode: 'in_person',
      reason: 'Valid booking test',
      afterCreate: async (appointment, client) => {
        await auditService.record(
          {
            userId: patientUserId,
            eventType: 'appointment_requested',
            success: true,
            metadata: {
              appointmentId: appointment.id,
              doctorId: appointment.doctorId,
              scheduledDate: appointment.scheduledDate,
              scheduledTime: appointment.scheduledTime,
              reference: appointment.reference,
            },
          },
          { queryable: client }
        )
      },
    })
    assert.equal(created.status, 'created')

    const committedAppts = await pool.query('SELECT id, status FROM appointments WHERE patient_id = $1', [patientUserId])
    const committedAudit = await pool.query('SELECT id, event_type FROM auth_audit_log WHERE user_id = $1', [patientUserId])
    assert.equal(committedAppts.rows.length, 1)
    assert.equal(committedAppts.rows[0].status, 'pending')
    assert.equal(committedAudit.rows.length, 1)
    assert.equal(committedAudit.rows[0].event_type, 'appointment_requested')
  } catch (e) {
    // Mark the test as failed and store the error.
    testFailed = true
    originalError = e
  } finally {
    // -----------------------------------------------------------
    // Cleanup – each DELETE runs independently, preserving order.
    // -----------------------------------------------------------
    const cleanupErrors = []

    if (patientUserId || doctorUserId) {
      // auth_audit_log
      try {
        await pool.query(
          'DELETE FROM auth_audit_log WHERE user_id = ANY($1::bigint[])',
          [[patientUserId, doctorUserId].filter(Boolean)]
        )
      } catch (e) {
        cleanupErrors.push(e)
      }

      // appointments
      try {
        await pool.query(
          'DELETE FROM appointments WHERE patient_id = $1 OR doctor_id = $2',
          [patientUserId ?? 0, doctorUserId ?? 0]
        )
      } catch (e) {
        cleanupErrors.push(e)
      }

      // doctor‑related tables (optional)
      if (doctorProfileId) {
        try {
          await pool.query('DELETE FROM doctor_date_availabilities WHERE doctor_id = $1', [doctorProfileId])
        } catch (e) {
          cleanupErrors.push(e)
        }
        try {
          await pool.query('DELETE FROM doctor_profiles WHERE id = $1', [doctorProfileId])
        } catch (e) {
          cleanupErrors.push(e)
        }
      }

      // users
      try {
        await pool.query(
          'DELETE FROM users WHERE id = ANY($1::bigint[])',
          [[patientUserId, doctorUserId].filter(Boolean)]
        )
      } catch (e) {
        cleanupErrors.push(e)
      }
    }

    // Always close the pool, even if cleanup already failed.
    try {
      await pool.end()
    } catch (e) {
      cleanupErrors.push(e)
    }

    // -----------------------------------------------------------
    // Re‑throw the appropriate error(s).
    // -----------------------------------------------------------
    if (testFailed && cleanupErrors.length) {
      const agg = new AggregateError(
        [...cleanupErrors, originalError],
        'Test failure plus fixture‑cleanup errors'
      )
      agg.testError = originalError
      throw agg
    } else if (testFailed) {
      throw originalError
    } else if (cleanupErrors.length) {
      throw new AggregateError(cleanupErrors, 'Fixture‑cleanup errors (test itself passed)')
    }
    // If we reach here everything succeeded.
  }
})
