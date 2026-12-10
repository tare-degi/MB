import test from 'node:test'
import assert from 'node:assert/strict'
import { pool, closePool } from '../../db/pool.js'
import { createAuthRepository } from '../authRepository.js'
import { createAuditService } from '../auditService.js'
import { createPatientNotificationRepository } from '../patientNotificationRepository.js'
import { createPatientNotificationService } from '../patientNotificationService.js'
import { createOfferRepository } from '../offerRepository.js'
import { createOfferService } from '../offerService.js'
import { createOfferBookingRepository } from '../offerBookingRepository.js'
import { createOfferBookingService, OfferBookingError } from '../offerBookingService.js'

await test('PostgreSQL integration (carepoint_migration_test): Stage 3 offer booking, concurrency, rollback, and privacy', async () => {
  const dbCheck = await pool.query('SELECT current_database() AS db')
  assert.equal(dbCheck.rows[0].db, 'carepoint_migration_test')

  const suffix = `${Date.now()}_${Math.floor(Math.random() * 10000)}`
  const createdUserIds = []

  try {
    const insertUser = async (email, role) => {
      const { rows } = await pool.query(`
        INSERT INTO users (email, password_hash, first_name, last_name, role, status)
        VALUES ($1, repeat('x', 60), 'Stage3', 'Tester', $2, 'active')
        RETURNING id::text AS id
      `, [email, role])
      createdUserIds.push(rows[0].id)
      return rows[0].id
    }

    const doctorId = await insertUser(`s3_doc_${suffix}@test.local`, 'doctor')
    await pool.query(`
      INSERT INTO doctor_profiles (user_id, approval_status, approved_at, directory_status)
      VALUES ($1, 'approved', now(), 'available')
    `, [doctorId])

    const patientAId = await insertUser(`s3_pat_a_${suffix}@test.local`, 'patient')
    const patientBId = await insertUser(`s3_pat_b_${suffix}@test.local`, 'patient')

    const authRepo = createAuthRepository({ pool })
    const auditService = createAuditService({ repository: authRepo })
    const notifRepo = createPatientNotificationRepository({ pool })
    const notifService = createPatientNotificationService({ repository: notifRepo })
    const offerService = createOfferService({
      repository: createOfferRepository({ pool }),
      patientNotificationService: notifService,
      auditService,
    })
    const bookingRepo = createOfferBookingRepository({ pool })
    const bookingService = createOfferBookingService({
      repository: bookingRepo,
      patientNotificationService: notifService,
      auditService,
    })

    // Create & publish an offer with 3 slots for Patient A
    const draft = await offerService.createOffer({
      doctorId,
      patientId: patientAId,
      slots: [
        { scheduledDate: '2026-12-22', scheduledTime: '09:00' },
        { scheduledDate: '2026-12-22', scheduledTime: '10:00' },
        { scheduledDate: '2026-12-22', scheduledTime: '11:00' },
      ],
    })
    const published = await offerService.publishOffer({ doctorId, offerId: draft.id })
    const slot1 = published.slots[0]
    const slot2 = published.slots[1]
    const slot3 = published.slots[2]

    // 1. Unauthorized patient cannot book Patient A's offer
    await assert.rejects(
      bookingService.bookOfferSlot({ patientId: patientBId, offerId: published.id, slotId: slot1.id }),
      err => err instanceof OfferBookingError && err.status === 404
    )

    // 2. Concurrent booking of slot1: two overlapping requests via Promise.all
    const results = await Promise.allSettled([
      bookingService.bookOfferSlot({ patientId: patientAId, offerId: published.id, slotId: slot1.id }),
      bookingService.bookOfferSlot({ patientId: patientAId, offerId: published.id, slotId: slot1.id }),
    ])

    const fulfilled = results.filter(r => r.status === 'fulfilled')
    const rejected = results.filter(r => r.status === 'rejected')
    assert.equal(fulfilled.length, 1, 'Expected exactly 1 concurrent winner')
    assert.equal(rejected.length, 1, 'Expected exactly 1 concurrent loser')
    assert.ok(rejected[0].reason instanceof OfferBookingError)
    assert.equal(rejected[0].reason.status, 409)
    assert.equal(rejected[0].reason.code, 'slot_unavailable')

    const winnerAppt = fulfilled[0].value
    assert.equal(winnerAppt.offerId, published.id)
    assert.equal(winnerAppt.offerSlotId, slot1.id)
    assert.equal(winnerAppt.status, 'pending')

    // 3. Verify DB state: 1 appointment, slot1='booked', 1 offer_booked audit, 1 offer_booked notification
    const { rows: apptRows } = await pool.query(
      'SELECT id::text AS id, offer_id::text AS offer_id, offer_slot_id::text AS offer_slot_id FROM appointments WHERE offer_slot_id = $1',
      [slot1.id]
    )
    assert.equal(apptRows.length, 1)
    assert.equal(apptRows[0].offer_id, published.id)

    const { rows: slot1Rows } = await pool.query(
      'SELECT status FROM appointment_offer_slots WHERE id = $1',
      [slot1.id]
    )
    assert.equal(slot1Rows[0].status, 'booked')

    const { rows: auditRows } = await pool.query(
      "SELECT id::text AS id FROM auth_audit_log WHERE event_type = 'offer_booked' AND metadata->>'slotId' = $1",
      [slot1.id]
    )
    assert.equal(auditRows.length, 1)

    const { rows: notifRows } = await pool.query(
      "SELECT id::text AS id, appointment_id::text AS appointment_id FROM patient_notifications WHERE type = 'offer_booked' AND idempotency_key = $1",
      [`offer_booked:${published.id}:${slot1.id}`]
    )
    assert.equal(notifRows.length, 1)
    assert.equal(notifRows[0].appointment_id, winnerAppt.id)

    // 4. Subsequent booking attempt for already-booked slot1 is rejected
    await assert.rejects(
      bookingService.bookOfferSlot({ patientId: patientAId, offerId: published.id, slotId: slot1.id }),
      err => err instanceof OfferBookingError && err.status === 409 && err.code === 'slot_unavailable'
    )

    // 5. Rollback atomicity: failure inside afterCreate rolls back appointment, slot status, audit, and notification
    const failingBookingService = createOfferBookingService({
      repository: bookingRepo,
      patientNotificationService: notifService,
      auditService: {
        async record() {
          throw new Error('Simulated audit failure')
        },
      },
    })

    await assert.rejects(
      failingBookingService.bookOfferSlot({ patientId: patientAId, offerId: published.id, slotId: slot2.id }),
      /Simulated audit failure/
    )

    const { rows: slot2Rows } = await pool.query(
      'SELECT status FROM appointment_offer_slots WHERE id = $1',
      [slot2.id]
    )
    assert.equal(slot2Rows[0].status, 'available')

    const { rows: slot2Appts } = await pool.query(
      'SELECT id FROM appointments WHERE offer_slot_id = $1',
      [slot2.id]
    )
    assert.equal(slot2Appts.length, 0)

    const { rows: slot2Notifs } = await pool.query(
      'SELECT id FROM patient_notifications WHERE idempotency_key = $1',
      [`offer_booked:${published.id}:${slot2.id}`]
    )
    assert.equal(slot2Notifs.length, 0)

    // 6. Withdrawn offer & slot cannot be booked
    await offerService.withdrawOffer({ doctorId, offerId: published.id })
    await assert.rejects(
      bookingService.bookOfferSlot({ patientId: patientAId, offerId: published.id, slotId: slot3.id }),
      err => err instanceof OfferBookingError && err.status === 409 && err.code === 'offer_unavailable'
    )

    // 7. Draft offer cannot be booked
    const draft2 = await offerService.createOffer({
      doctorId,
      patientId: patientAId,
      slots: [{ scheduledDate: '2026-12-23', scheduledTime: '09:00' }],
    })
    await assert.rejects(
      bookingService.bookOfferSlot({ patientId: patientAId, offerId: draft2.id, slotId: draft2.slots[0].id }),
      err => err instanceof OfferBookingError && err.status === 409 && err.code === 'offer_unavailable'
    )
  } finally {
    if (createdUserIds.length > 0) {
      await pool.query('DELETE FROM auth_audit_log WHERE user_id = ANY($1::bigint[])', [createdUserIds])
      await pool.query('DELETE FROM patient_notifications WHERE patient_id = ANY($1::bigint[])', [createdUserIds])
      await pool.query('DELETE FROM appointments WHERE patient_id = ANY($1::bigint[]) OR doctor_id = ANY($1::bigint[])', [createdUserIds])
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
