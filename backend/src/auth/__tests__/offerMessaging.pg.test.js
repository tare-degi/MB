import test from 'node:test'
import assert from 'node:assert/strict'
import { pool, closePool } from '../../db/pool.js'
import { createAuthRepository } from '../authRepository.js'
import { createAuditService } from '../auditService.js'
import { createPatientNotificationRepository } from '../patientNotificationRepository.js'
import { createPatientNotificationService } from '../patientNotificationService.js'
import { createOfferRepository } from '../offerRepository.js'
import { createOfferService } from '../offerService.js'
import { createOfferMessageCrypto, loadOfferMessageKeyring } from '../offerMessageCrypto.js'
import { createOfferMessageRepository } from '../offerMessageRepository.js'
import { createOfferMessageService, OfferMessageError } from '../offerMessageService.js'

await test('PostgreSQL integration (carepoint_migration_test): Stage 4 encrypted messaging, concurrency, and lifecycle access', async () => {
  const dbCheck = await pool.query('SELECT current_database() AS db')
  assert.equal(dbCheck.rows[0].db, 'carepoint_migration_test')

  const suffix = `${Date.now()}_${Math.floor(Math.random() * 10000)}`
  const createdUserIds = []

  try {
    const insertUser = async (email, role) => {
      const { rows } = await pool.query(`
        INSERT INTO users (email, password_hash, first_name, last_name, role, status)
        VALUES ($1, repeat('x', 60), 'Stage4', 'Tester', $2, 'active')
        RETURNING id::text AS id
      `, [email, role])
      createdUserIds.push(rows[0].id)
      return rows[0].id
    }

    const doctorId = await insertUser(`s4_doc_${suffix}@test.local`, 'doctor')
    await pool.query(`
      INSERT INTO doctor_profiles (user_id, approval_status, approved_at, directory_status)
      VALUES ($1, 'approved', now(), 'available')
    `, [doctorId])

    const patientAId = await insertUser(`s4_pat_a_${suffix}@test.local`, 'patient')
    const patientOtherId = await insertUser(`s4_pat_other_${suffix}@test.local`, 'patient')
    const doctorOtherId = await insertUser(`s4_doc_other_${suffix}@test.local`, 'doctor')

    const authRepo = createAuthRepository({ pool })
    const auditService = createAuditService({ repository: authRepo })
    const notifService = createPatientNotificationService({
      repository: createPatientNotificationRepository({ pool }),
    })
    const offerService = createOfferService({
      repository: createOfferRepository({ pool }),
      patientNotificationService: notifService,
      auditService,
    })

    const keyring = loadOfferMessageKeyring(process.env)
    const msgCrypto = createOfferMessageCrypto({ keyring })
    const msgService = createOfferMessageService({
      repository: createOfferMessageRepository({ pool }),
      crypto: msgCrypto,
    })

    const draft = await offerService.createOffer({
      doctorId,
      patientId: patientAId,
      slots: [{ scheduledDate: '2026-12-25', scheduledTime: '10:00' }],
    })

    // 1. Draft offer blocks messaging
    await assert.rejects(
      msgService.sendMessage({ offerId: draft.id, senderUserId: doctorId, body: 'Draft note' }),
      err => err instanceof OfferMessageError && err.status === 409 && err.code === 'offer_draft'
    )
    await assert.rejects(
      msgService.listMessages({ offerId: draft.id, userId: doctorId }),
      err => err instanceof OfferMessageError && err.status === 409 && err.code === 'offer_draft'
    )

    // 2. Publish offer -> concurrent first-message sends create 1 conversation and 2 messages
    await offerService.publishOffer({ doctorId, offerId: draft.id })

    const [m1, m2] = await Promise.all([
      msgService.sendMessage({ offerId: draft.id, senderUserId: doctorId, body: 'Hello from Doctor' }),
      msgService.sendMessage({ offerId: draft.id, senderUserId: patientAId, body: 'Hello from Patient' }),
    ])
    assert.equal(m1.conversationId, m2.conversationId)

    const { rows: convRows } = await pool.query(
      'SELECT id::text AS id FROM offer_conversations WHERE offer_id = $1',
      [draft.id]
    )
    assert.equal(convRows.length, 1)

    // 3. Verify DB stores ciphertext (not plaintext)
    const { rows: rawMsgs } = await pool.query(
      'SELECT ciphertext, iv, auth_tag, key_version FROM offer_messages WHERE conversation_id = $1',
      [convRows[0].id]
    )
    assert.equal(rawMsgs.length, 2)
    for (const row of rawMsgs) {
      assert.equal(row.iv.length, 12)
      assert.equal(row.auth_tag.length, 16)
      assert.equal(row.ciphertext.toString('utf8').includes('Hello from'), false)
    }

    // 4. Unauthorized users get 404
    await assert.rejects(
      msgService.listMessages({ offerId: draft.id, userId: patientOtherId }),
      err => err instanceof OfferMessageError && err.status === 404
    )
    await assert.rejects(
      msgService.sendMessage({ offerId: draft.id, senderUserId: doctorOtherId, body: 'Intruder' }),
      err => err instanceof OfferMessageError && err.status === 404
    )

    // 5. Withdraw offer -> existing conversation remains accessible & writable
    await offerService.withdrawOffer({ doctorId, offerId: draft.id })
    await msgService.sendMessage({ offerId: draft.id, senderUserId: patientAId, body: 'After withdrawal' })

    const afterWithdraw = await msgService.listMessages({ offerId: draft.id, userId: doctorId })
    assert.equal(afterWithdraw.messages.length, 3)
    assert.equal(afterWithdraw.messages[2].body, 'After withdrawal')

    // 6. Simulate expired offer -> conversation still accessible
    await pool.query(`
      UPDATE appointment_offers
         SET status = 'expired', withdrawn_at = NULL, expired_at = now()
       WHERE id = $1
    `, [draft.id])

    const afterExpire = await msgService.listMessages({ offerId: draft.id, userId: patientAId })
    assert.equal(afterExpire.messages.length, 3)
  } finally {
    if (createdUserIds.length > 0) {
      await pool.query('DELETE FROM auth_audit_log WHERE user_id = ANY($1::bigint[])', [createdUserIds])
      await pool.query('DELETE FROM patient_notifications WHERE patient_id = ANY($1::bigint[])', [createdUserIds])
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
