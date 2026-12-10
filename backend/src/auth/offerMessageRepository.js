import { withTransaction } from '../db/transaction.js'
import { normalizeBigIntId } from './sharedAppointmentWriter.js'

/** Parameterized, transaction-safe repository for Stage 4 offer conversations and messages. */
export function createOfferMessageRepository({ pool } = {}) {
  if (!pool || typeof pool.query !== 'function' || typeof pool.connect !== 'function') {
    throw new TypeError('A PostgreSQL pool with query() and connect() is required.')
  }

  return Object.freeze({
    async listMessages({ offerId, userId, limit = 50, cursor = null }) {
      const normalizedOfferId = normalizeBigIntId(offerId, 'Offer ID')
      const normalizedUserId = normalizeBigIntId(userId, 'User ID')
      const safeLimit = Math.max(1, Math.min(100, Number.isInteger(limit) ? limit : 50))

      const { rows: offerRows } = await pool.query(`
        SELECT id::text AS id, status
          FROM appointment_offers
         WHERE id = $1
           AND (doctor_id = $2 OR patient_id = $2)
         LIMIT 1
      `, [normalizedOfferId, normalizedUserId])

      if (offerRows.length === 0) {
        return { status: 'offer_not_found' }
      }
      if (offerRows[0].status === 'draft') {
        return { status: 'draft_blocked' }
      }

      const { rows: convRows } = await pool.query(`
        SELECT id::text AS id
          FROM offer_conversations
         WHERE offer_id = $1
         LIMIT 1
      `, [normalizedOfferId])

      if (convRows.length === 0) {
        return {
          status: 'ok',
          offerId: normalizedOfferId,
          conversationId: null,
          rows: [],
          hasMore: false,
        }
      }

      const conversationId = convRows[0].id
      const params = [conversationId]
      let cursorClause = ''
      if (cursor) {
        params.push(cursor.createdAt, cursor.id)
        cursorClause = 'AND (m.created_at, m.id) > ($2::timestamptz, $3::bigint)'
      }
      params.push(safeLimit + 1)
      const limitParam = `$${params.length}`

      const { rows } = await pool.query(`
        SELECT m.id::text AS id,
               m.conversation_id::text AS conversation_id,
               m.sender_user_id::text AS sender_user_id,
               u.role AS sender_role,
               m.ciphertext,
               m.iv,
               m.auth_tag,
               m.key_version,
               m.created_at
          FROM offer_messages AS m
          JOIN users AS u ON u.id = m.sender_user_id
         WHERE m.conversation_id = $1
           ${cursorClause}
         ORDER BY m.created_at ASC, m.id ASC
         LIMIT ${limitParam}
      `, params)

      const hasMore = rows.length > safeLimit
      const pageRows = hasMore ? rows.slice(0, safeLimit) : rows

      return {
        status: 'ok',
        offerId: normalizedOfferId,
        conversationId,
        rows: pageRows,
        hasMore,
      }
    },

    async sendMessage({ offerId, senderUserId, encrypted }) {
      const normalizedOfferId = normalizeBigIntId(offerId, 'Offer ID')
      const normalizedSenderId = normalizeBigIntId(senderUserId, 'Sender User ID')

      return withTransaction(pool, async client => {
        const { rows: offerRows } = await client.query(`
          SELECT o.id::text AS id,
                 o.doctor_id::text AS doctor_id,
                 o.patient_id::text AS patient_id,
                 o.status
            FROM appointment_offers AS o
           WHERE o.id = $1
             AND (o.doctor_id = $2 OR o.patient_id = $2)
             FOR SHARE
        `, [normalizedOfferId, normalizedSenderId])

        if (offerRows.length === 0) {
          return { status: 'offer_not_found' }
        }
        const offer = offerRows[0]
        if (offer.status === 'draft') {
          return { status: 'draft_blocked' }
        }

        const { rows: convRows } = await client.query(`
          INSERT INTO offer_conversations (offer_id)
          VALUES ($1)
          ON CONFLICT (offer_id) DO UPDATE
            SET updated_at = now()
          RETURNING id::text AS id
        `, [normalizedOfferId])

        const conversationId = convRows[0].id
        const { rows: msgRows } = await client.query(`
          INSERT INTO offer_messages (
            conversation_id,
            sender_user_id,
            ciphertext,
            iv,
            auth_tag,
            key_version
          )
          VALUES ($1, $2, $3, $4, $5, $6)
          RETURNING id::text AS id,
                    created_at
        `, [
          conversationId,
          normalizedSenderId,
          encrypted.ciphertext,
          encrypted.iv,
          encrypted.authTag,
          encrypted.keyVersion,
        ])

        const senderRole = offer.doctor_id === normalizedSenderId ? 'doctor' : 'patient'
        return {
          status: 'created',
          message: {
            id: msgRows[0].id,
            conversationId,
            senderUserId: normalizedSenderId,
            senderRole,
            createdAt: msgRows[0].created_at,
          },
        }
      })
    },
  })
}

export default createOfferMessageRepository
