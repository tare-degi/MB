import test from 'node:test'
import assert from 'node:assert/strict'
import { pool, closePool } from '../../db/pool.js'
import { createAuthRepository } from '../authRepository.js'
import { createAuditService } from '../auditService.js'
import { createOfferMessageCrypto, loadOfferMessageKeyring } from '../offerMessageCrypto.js'
import { createOfferMessageRepository } from '../offerMessageRepository.js'
import { createOfferMessageService } from '../offerMessageService.js'
import { createOfferExpirationWorker } from '../../workers/offerExpirationWorker.js'

await test('PostgreSQL integration (carepoint_migration_test): Stage 5 expiration worker, batching, concurrency, and savepoints', async () => {
  const dbCheck = await pool.query('SELECT current_database() AS db')
  assert.equal(dbCheck.rows[0].db, 'carepoint_migration_test')

  const suffix = `${Date.now()}_${Math.floor(Math.random() * 10000)}`
  const createdUserIds = []

  try {
    const insertUser = async (email, role) => {
      const { rows } = await pool.query(`
        INSERT INTO users (email, password_hash, first_name, last_name, role, status)
        VALUES ($1, repeat('x', 60), 'Stage5', 'Tester', $2, 'active')
        RETURNING id::text AS id
      `, [email, role])
      createdUserIds.push(rows[0].id)
      return rows[0].id
    }

    const doctorId = await insertUser(`s5_doc_${suffix}@test.local`, 'doctor')
    await pool.query(`
      INSERT INTO doctor_profiles (user_id, approval_status, approved_at, directory_status)
      VALUES ($1, 'approved', now(), 'available')
    `, [doctorId])

    const makePatient = idx => insertUser(`s5_pat_${idx}_${suffix}@test.local`, 'patient')
    const pPub = await makePatient('pub')
    const pDraft = await makePatient('draft')
    const pFuture = await makePatient('future')
    const pNull = await makePatient('null')
    const pWithdrawn = await makePatient('wd')
    const pAlreadyExp = await makePatient('exp')

    const insertOffer = async ({ patientId, status, expiresAtSql = 'NULL', expiredAtSql = 'NULL', withdrawnAtSql = 'NULL', publishedAtSql = 'NULL' }) => {
      const { rows } = await pool.query(`
        INSERT INTO appointment_offers (
          doctor_id, patient_id, status, expires_at, published_at, withdrawn_at, expired_at
        )
        VALUES ($1, $2, $3, ${expiresAtSql}, ${publishedAtSql}, ${withdrawnAtSql}, ${expiredAtSql})
        RETURNING id::text AS id
      `, [doctorId, patientId, status])
      return rows[0].id
    }

    const insertSlot = async (offerId, date, time, status = 'available') => {
      const withdrawnAtSql = status === 'withdrawn' ? 'now()' : 'NULL'
      const { rows } = await pool.query(`
        INSERT INTO appointment_offer_slots (offer_id, scheduled_date, scheduled_time, duration_minutes, status, withdrawn_at)
        VALUES ($1, $2::date, $3::time, 30, $4, ${withdrawnAtSql})
        RETURNING id::text AS id
      `, [offerId, date, time, status])
      return rows[0].id
    }

    // 1. Create test offers covering all lifecycle cases
    const pubOfferId = await insertOffer({
      patientId: pPub,
      status: 'published',
      expiresAtSql: "now() - interval '10 minutes'",
      publishedAtSql: "now() - interval '2 hours'",
    })
    const pubAvailSlotId = await insertSlot(pubOfferId, '2026-12-26', '09:00', 'available')
    const pubBookedSlotId = await insertSlot(pubOfferId, '2026-12-26', '10:00', 'booked')

    // Booked appointment referencing pubBookedSlotId must remain untouched
    const { rows: [apptRow] } = await pool.query(`
      INSERT INTO appointments (
        patient_id, doctor_id, scheduled_date, scheduled_time, duration_minutes,
        visit_type, consultation_mode, reason, status, reference, offer_id, offer_slot_id
      )
      VALUES ($1, $2, '2026-12-26'::date, '10:00'::time, 30, 'first_visit', 'in_person', 'Offer', 'pending', $3, $4, $5)
      RETURNING id::text AS id
    `, [pPub, doctorId, `CP-S5-${suffix}`, pubOfferId, pubBookedSlotId])

    // Seed an encrypted conversation message on pubOfferId before expiration
    const msgService = createOfferMessageService({
      repository: createOfferMessageRepository({ pool }),
      crypto: createOfferMessageCrypto({ keyring: loadOfferMessageKeyring(process.env) }),
    })
    await msgService.sendMessage({ offerId: pubOfferId, senderUserId: doctorId, body: 'Before expiration' })

    const draftOfferId = await insertOffer({
      patientId: pDraft,
      status: 'draft',
      expiresAtSql: "now() - interval '5 minutes'",
    })
    const draftSlotId = await insertSlot(draftOfferId, '2026-12-26', '11:00', 'available')

    const futureOfferId = await insertOffer({
      patientId: pFuture,
      status: 'published',
      expiresAtSql: "now() + interval '1 day'",
      publishedAtSql: 'now()',
    })
    const nullOfferId = await insertOffer({
      patientId: pNull,
      status: 'published',
      expiresAtSql: 'NULL',
      publishedAtSql: 'now()',
    })
    const withdrawnOfferId = await insertOffer({
      patientId: pWithdrawn,
      status: 'withdrawn',
      expiresAtSql: "now() - interval '1 hour'",
      withdrawnAtSql: "now() - interval '30 minutes'",
    })
    const alreadyExpOfferId = await insertOffer({
      patientId: pAlreadyExp,
      status: 'expired',
      expiresAtSql: "now() - interval '2 hours'",
      expiredAtSql: "now() - interval '1 hour'",
    })

    const authRepo = createAuthRepository({ pool })
    const auditService = createAuditService({ repository: authRepo })
    const worker = createOfferExpirationWorker({ pool, auditService, intervalMs: 60_000 })

    // Run worker once
    const run1 = await worker.runOnce()
    assert.deepEqual(run1, { skipped: false, expiredCount: 2, failedCount: 0 })

    // Verify published & draft expired, future/null/withdrawn/already-expired untouched
    const { rows: statusRows } = await pool.query(
      'SELECT id::text AS id, status, expired_at FROM appointment_offers WHERE id = ANY($1::bigint[])',
      [[pubOfferId, draftOfferId, futureOfferId, nullOfferId, withdrawnOfferId, alreadyExpOfferId]]
    )
    const byId = new Map(statusRows.map(r => [r.id, r]))
    assert.equal(byId.get(pubOfferId).status, 'expired')
    assert.ok(byId.get(pubOfferId).expired_at)
    assert.equal(byId.get(draftOfferId).status, 'expired')
    assert.equal(byId.get(futureOfferId).status, 'published')
    assert.equal(byId.get(nullOfferId).status, 'published')
    assert.equal(byId.get(withdrawnOfferId).status, 'withdrawn')
    assert.equal(byId.get(alreadyExpOfferId).status, 'expired')

    // Verify slots: available -> withdrawn, booked -> booked, appointment preserved
    const { rows: slotRows } = await pool.query(
      'SELECT id::text AS id, status FROM appointment_offer_slots WHERE id = ANY($1::bigint[])',
      [[pubAvailSlotId, pubBookedSlotId, draftSlotId]]
    )
    const slotById = new Map(slotRows.map(r => [r.id, r.status]))
    assert.equal(slotById.get(pubAvailSlotId), 'withdrawn')
    assert.equal(slotById.get(pubBookedSlotId), 'booked')
    assert.equal(slotById.get(draftSlotId), 'withdrawn')

    const { rows: apptAfter } = await pool.query('SELECT status FROM appointments WHERE id = $1', [apptRow.id])
    assert.equal(apptAfter[0].status, 'pending')

    // Verify exactly 1 audit event per expired offer, user_id IS NULL, 0 patient notifications
    const { rows: auditRows } = await pool.query(
      "SELECT metadata->>'offerId' AS offer_id, user_id FROM auth_audit_log WHERE event_type = 'offer_expired' AND metadata->>'offerId' = ANY($1::text[])",
      [[pubOfferId, draftOfferId, withdrawnOfferId, alreadyExpOfferId]]
    )
    assert.equal(auditRows.length, 2)
    assert.ok(auditRows.every(r => r.user_id === null))

    const { rows: notifRows } = await pool.query(
      'SELECT id FROM patient_notifications WHERE patient_id = ANY($1::bigint[])',
      [[pPub, pDraft]]
    )
    assert.equal(notifRows.length, 0)

    // Messaging still works after expiration
    await msgService.sendMessage({ offerId: pubOfferId, senderUserId: pPub, body: 'Still works after expiry' })
    const msgs = await msgService.listMessages({ offerId: pubOfferId, userId: pPub })
    assert.equal(msgs.messages.length, 2)

    // 2. Savepoint isolation + retry in PostgreSQL
    const pFail = await makePatient('fail')
    const pOk = await makePatient('ok')
    const failOfferId = await insertOffer({
      patientId: pFail,
      status: 'published',
      expiresAtSql: "now() - interval '20 minutes'",
      publishedAtSql: "now() - interval '2 hours'",
    })
    const failSlotId = await insertSlot(failOfferId, '2026-12-27', '09:00', 'available')
    const okOfferId = await insertOffer({
      patientId: pOk,
      status: 'published',
      expiresAtSql: "now() - interval '10 minutes'",
      publishedAtSql: "now() - interval '2 hours'",
    })

    const partialFailWorker = createOfferExpirationWorker({
      pool,
      intervalMs: 60_000,
      logger: { error() {} },
      auditService: {
        async record(event, opts) {
          if (event.metadata.offerId === failOfferId) {
            throw new Error('Simulated audit failure')
          }
          return auditService.record(event, opts)
        },
      },
    })

    const partialRes = await partialFailWorker.runOnce()
    assert.deepEqual(partialRes, { skipped: false, expiredCount: 1, failedCount: 1 })

    const { rows: afterPartial } = await pool.query(
      'SELECT id::text AS id, status FROM appointment_offers WHERE id = ANY($1::bigint[])',
      [[failOfferId, okOfferId]]
    )
    const partialMap = new Map(afterPartial.map(r => [r.id, r.status]))
    assert.equal(partialMap.get(failOfferId), 'published')
    assert.equal(partialMap.get(okOfferId), 'expired')

    const { rows: failSlotAfter } = await pool.query(
      'SELECT status FROM appointment_offer_slots WHERE id = $1',
      [failSlotId]
    )
    assert.equal(failSlotAfter[0].status, 'available')

    // Retry with healthy worker
    const retryRes = await worker.runOnce()
    assert.deepEqual(retryRes, { skipped: false, expiredCount: 1, failedCount: 0 })

    // 3. Batch limit of 100 and concurrent workers with 105 eligible offers
    const batchOfferIds = []
    for (let i = 0; i < 105; i += 1) {
      const patId = await makePatient(`b${i}`)
      const oid = await insertOffer({
        patientId: patId,
        status: 'draft',
        expiresAtSql: `now() - interval '${200 - i} seconds'`,
      })
      batchOfferIds.push(oid)
    }

    const batch1 = await worker.runOnce()
    assert.deepEqual(batch1, { skipped: false, expiredCount: 100, failedCount: 0 })

    // Remaining 5 offers competed over by 2 concurrent workers
    const wA = createOfferExpirationWorker({ pool, auditService, intervalMs: 60_000 })
    const wB = createOfferExpirationWorker({ pool, auditService, intervalMs: 60_000 })
    const [rA, rB] = await Promise.all([wA.runOnce(), wB.runOnce()])
    assert.equal(rA.expiredCount + rB.expiredCount, 5)
    assert.equal(rA.failedCount + rB.failedCount, 0)

    const { rows: batchAuditCount } = await pool.query(
      "SELECT COUNT(*)::int AS cnt FROM auth_audit_log WHERE event_type = 'offer_expired' AND metadata->>'offerId' = ANY($1::text[])",
      [batchOfferIds]
    )
    assert.equal(batchAuditCount[0].cnt, 105)
  } finally {
    if (createdUserIds.length > 0) {
      await pool.query('DELETE FROM auth_audit_log WHERE user_id = ANY($1::bigint[]) OR (user_id IS NULL AND metadata->>\'doctorId\' = $2)', [createdUserIds, createdUserIds[0]])
      await pool.query('DELETE FROM patient_notifications WHERE patient_id = ANY($1::bigint[])', [createdUserIds])
      await pool.query('DELETE FROM appointments WHERE patient_id = ANY($1::bigint[]) OR doctor_id = ANY($1::bigint[])', [createdUserIds])
      await pool.query(`
        DELETE FROM offer_messages
         WHERE conversation_id IN (
           SELECT id FROM offer_conversations
            WHERE offer_id IN (SELECT id FROM appointment_offers WHERE doctor_id = ANY($1::bigint[]))
         )
      `, [createdUserIds])
      await pool.query(`
        DELETE FROM offer_conversations
         WHERE offer_id IN (SELECT id FROM appointment_offers WHERE doctor_id = ANY($1::bigint[]))
      `, [createdUserIds])
      await pool.query(`
        DELETE FROM appointment_offer_slots
         WHERE offer_id IN (SELECT id FROM appointment_offers WHERE doctor_id = ANY($1::bigint[]))
      `, [createdUserIds])
      await pool.query('DELETE FROM appointment_offers WHERE doctor_id = ANY($1::bigint[])', [createdUserIds])
      await pool.query('DELETE FROM doctor_profiles WHERE user_id = ANY($1::bigint[])', [createdUserIds])
      await pool.query('DELETE FROM users WHERE id = ANY($1::bigint[])', [createdUserIds])
    }
    await closePool()
  }
})
