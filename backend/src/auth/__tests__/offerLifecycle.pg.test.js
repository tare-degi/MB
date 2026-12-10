import test from 'node:test'
import assert from 'node:assert/strict'
import { pool, closePool } from '../../db/pool.js'
import { createAuthRepository } from '../authRepository.js'
import { createAuditService } from '../auditService.js'
import { createPatientNotificationRepository } from '../patientNotificationRepository.js'
import { createPatientNotificationService } from '../patientNotificationService.js'
import { createOfferRepository } from '../offerRepository.js'
import { createOfferService, OfferError } from '../offerService.js'

await test('PostgreSQL integration (carepoint_migration_test): Stage 2 offer lifecycle, privacy, notifications, and audit', async () => {
  const dbCheck = await pool.query('SELECT current_database() AS db')
  assert.equal(dbCheck.rows[0].db, 'carepoint_migration_test')

  const suffix = `${Date.now()}_${Math.floor(Math.random() * 10000)}`
  const createdUserIds = []

  try {
    const insertUser = async (email, role, status = 'active') => {
      const { rows } = await pool.query(`
        INSERT INTO users (email, password_hash, first_name, last_name, role, status)
        VALUES ($1, repeat('x', 60), 'Test', 'User', $2, $3)
        RETURNING id::text AS id
      `, [email, role, status])
      createdUserIds.push(rows[0].id)
      return rows[0].id
    }

    const doctorId = await insertUser(`s2_doc_${suffix}@test.local`, 'doctor', 'active')
    await pool.query(`
      INSERT INTO doctor_profiles (user_id, approval_status, approved_at, directory_status)
      VALUES ($1, 'approved', now(), 'available')
    `, [doctorId])

    const otherDoctorId = await insertUser(`s2_doc2_${suffix}@test.local`, 'doctor', 'active')
    await pool.query(`
      INSERT INTO doctor_profiles (user_id, approval_status, approved_at, directory_status)
      VALUES ($1, 'approved', now(), 'available')
    `, [otherDoctorId])

    const patientAId = await insertUser(`s2_pat_a_${suffix}@test.local`, 'patient', 'active')
    const patientInactiveId = await insertUser(`s2_pat_inact_${suffix}@test.local`, 'patient', 'inactive')
    const patientOtherId = await insertUser(`s2_pat_other_${suffix}@test.local`, 'patient', 'active')

    const authRepo = createAuthRepository({ pool })
    const auditService = createAuditService({ repository: authRepo })
    const notifRepo = createPatientNotificationRepository({ pool })
    const notifService = createPatientNotificationService({ repository: notifRepo })
    const offerRepo = createOfferRepository({ pool })
    const offerService = createOfferService({
      repository: offerRepo,
      patientNotificationService: notifService,
      auditService,
    })

    // 1. Inactive patient rejected
    await assert.rejects(
      offerService.createOffer({ doctorId, patientId: patientInactiveId }),
      err => err instanceof OfferError && err.status === 404
    )

    // 2. Create draft offer for active patient (no prior consultation required)
    const draft = await offerService.createOffer({
      doctorId,
      patientId: patientAId,
      expiresAt: null,
      slots: [{ scheduledDate: '2026-12-20', scheduledTime: '09:00' }],
    })
    assert.equal(draft.status, 'draft')
    assert.equal(draft.slots.length, 1)

    // 3. Duplicate active offer returns 409 (outside failed transaction)
    await assert.rejects(
      offerService.createOffer({ doctorId, patientId: patientAId }),
      err => err instanceof OfferError && err.status === 409 && err.code === 'active_offer_exists'
    )

    // 4. Draft offer is hidden from patient
    assert.equal((await offerService.listPatientOffers(patientAId)).length, 0)
    await assert.rejects(
      offerService.getPatientOffer(patientAId, draft.id),
      err => err instanceof OfferError && err.status === 404
    )

    // 5. Add second slot to draft and publish
    const withMoreSlots = await offerService.addSlotsToDraftOffer({
      doctorId,
      offerId: draft.id,
      slots: [{ scheduledDate: '2026-12-20', scheduledTime: '10:00' }],
    })
    assert.equal(withMoreSlots.slots.length, 2)

    const published = await offerService.publishOffer({ doctorId, offerId: draft.id })
    assert.equal(published.status, 'published')

    // 6. Patient A can see published offer; unrelated Patient & Doctor get 404
    const patientView = await offerService.getPatientOffer(patientAId, draft.id)
    assert.equal(patientView.id, draft.id)
    await assert.rejects(
      offerService.getPatientOffer(patientOtherId, draft.id),
      err => err instanceof OfferError && err.status === 404
    )
    await assert.rejects(
      offerService.getDoctorOffer(otherDoctorId, draft.id),
      err => err instanceof OfferError && err.status === 404
    )

    // 7. Patient A received offer_published notification and can mark read
    const unread = await notifService.listOwnNotifications(patientAId, { unreadOnly: true })
    assert.equal(unread.length, 1)
    assert.equal(unread[0].type, 'offer_published')
    assert.equal(await notifService.countOwnUnreadNotifications(patientAId), 1)
    await notifService.markOwnNotificationRead(patientAId, unread[0].notificationId)
    assert.equal(await notifService.countOwnUnreadNotifications(patientAId), 0)

    // 8. Simulate one booked slot on the offer, then withdraw -> booked slot preserved, available slot withdrawn
    await pool.query(`
      UPDATE appointment_offer_slots
         SET status = 'booked'
       WHERE id = $1
    `, [published.slots[0].id])

    const withdrawn = await offerService.withdrawOffer({ doctorId, offerId: draft.id })
    assert.equal(withdrawn.status, 'withdrawn')
    const slotById = new Map(withdrawn.slots.map(s => [s.id, s.status]))
    assert.equal(slotById.get(published.slots[0].id), 'booked')
    assert.equal(slotById.get(published.slots[1].id), 'withdrawn')

    // 9. New offer is allowed after withdrawal
    const secondOffer = await offerService.createOffer({
      doctorId,
      patientId: patientAId,
      slots: [{ scheduledDate: '2026-12-21', scheduledTime: '11:00' }],
    })
    assert.equal(secondOffer.status, 'draft')

    // 10. Verify audit events recorded in auth_audit_log
    const { rows: auditRows } = await pool.query(`
      SELECT event_type, metadata
        FROM auth_audit_log
       WHERE metadata->>'offerId' = $1
       ORDER BY id ASC
    `, [draft.id])
    assert.deepEqual(auditRows.map(r => r.event_type), ['offer_created', 'offer_published', 'offer_withdrawn'])

    // 11. Active-patient lookup (GET /api/doctor/patients):
    //     Mark doctor email_verified_at & patientA email_verified_at, plus create verified/unverified/anonymized/admin fixtures
    await pool.query('UPDATE users SET email_verified_at = now() WHERE id = ANY($1::bigint[])', [[doctorId, patientAId, patientOtherId]])

    const insertSearchUser = async ({ email, firstName, lastName, role, status = 'active', verified = true, anonymized = false }) => {
      const { rows } = await pool.query(`
        INSERT INTO users (email, password_hash, first_name, last_name, role, status, email_verified_at, anonymized_at)
        VALUES ($1, repeat('x', 60), $2, $3, $4, $5, ${verified ? 'now()' : 'NULL'}, ${anonymized ? 'now()' : 'NULL'})
        RETURNING id::text AS id
      `, [email, firstName, lastName, role, status])
      createdUserIds.push(rows[0].id)
      return rows[0].id
    }

    const pVerifiedNoAppt = await insertSearchUser({ email: `s2_v1_${suffix}@test.local`, firstName: 'LkpAda', lastName: 'LkpZeta', role: 'patient' })
    const pVerifiedAlpha = await insertSearchUser({ email: `s2_v2_${suffix}@test.local`, firstName: 'LkpBob', lastName: 'LkpAlpha', role: 'patient' })
    await insertSearchUser({ email: `s2_unv_${suffix}@test.local`, firstName: 'LkpUnv', lastName: 'LkpBeta', role: 'patient', verified: false })
    const pAnonId = await insertSearchUser({ email: `s2_anon_${suffix}@test.local`, firstName: 'LkpAnon', lastName: 'LkpGamma', role: 'patient' })
    await pool.query(`
      UPDATE users
         SET status = 'deleted',
             anonymized_at = now(),
             email = 'deleted+' || id::text || '@carepoint.invalid',
             first_name = 'Deleted',
             last_name = 'User',
             phone = NULL,
             password_hash = repeat('y', 60)
       WHERE id = $1
    `, [pAnonId])
    await insertSearchUser({ email: `s2_inact_${suffix}@test.local`, firstName: 'LkpInact', lastName: 'LkpDelta', role: 'patient', status: 'inactive' })
    await insertSearchUser({ email: `s2_adm_${suffix}@test.local`, firstName: 'LkpAdm', lastName: 'LkpEpsilon', role: 'admin' })
    const pLiteral = await insertSearchUser({ email: `s2_lit_${suffix}@test.local`, firstName: '100%Real_User', lastName: 'Back\\Slash', role: 'patient' })

    const unapprovedDocId = await insertSearchUser({ email: `s2_unapp_${suffix}@test.local`, firstName: 'Unapp', lastName: 'Doc', role: 'doctor' })
    await pool.query("INSERT INTO doctor_profiles (user_id, approval_status) VALUES ($1, 'pending')", [unapprovedDocId])

    await assert.rejects(
      offerService.searchActivePatients(unapprovedDocId, { search: 'Lkp' }),
      err => err instanceof OfferError && err.status === 403 && err.code === 'doctor_ineligible'
    )

    const found = await offerService.searchActivePatients(doctorId, { search: 'lkp', limit: 20 })
    assert.deepEqual(found.map(p => p.id), [pVerifiedAlpha, pVerifiedNoAppt])
    for (const p of found) {
      assert.deepEqual(Object.keys(p).sort(), ['firstName', 'id', 'lastName'])
    }

    const limited = await offerService.searchActivePatients(doctorId, { search: 'lkp', limit: 1 })
    assert.equal(limited.length, 1)
    assert.equal(limited[0].id, pVerifiedAlpha)

    // Literal %, _, \ matching
    const litPct = await offerService.searchActivePatients(doctorId, { search: '100%Real' })
    assert.deepEqual(litPct.map(p => p.id), [pLiteral])
    const litUnd = await offerService.searchActivePatients(doctorId, { search: 'Real_User' })
    assert.deepEqual(litUnd.map(p => p.id), [pLiteral])
    const litSlash = await offerService.searchActivePatients(doctorId, { search: 'Back\\Slash' })
    assert.deepEqual(litSlash.map(p => p.id), [pLiteral])
  } finally {
    if (createdUserIds.length > 0) {
      await pool.query('DELETE FROM auth_audit_log WHERE user_id = ANY($1::bigint[])', [createdUserIds])
      await pool.query('DELETE FROM patient_notifications WHERE patient_id = ANY($1::bigint[])', [createdUserIds])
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
