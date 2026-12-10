import { withTransaction } from '../db/transaction.js'
import { SLOT_DURATION_MINUTES } from './appointmentTime.js'
import {
  formatDateValue,
  formatTimeValue,
  normalizeBigIntId,
} from './sharedAppointmentWriter.js'

function mapSlotRow(row) {
  return {
    id: row.id,
    offerId: row.offer_id,
    scheduledDate: formatDateValue(row.scheduled_date),
    scheduledTime: formatTimeValue(row.scheduled_time),
    durationMinutes: Number(row.duration_minutes),
    status: row.status,
    withdrawnAt: row.withdrawn_at ?? null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  }
}

function mapOfferRow(row, slots = []) {
  return {
    id: row.id,
    doctorId: row.doctor_id,
    patientId: row.patient_id,
    doctorFirstName: row.doctor_first_name ?? undefined,
    doctorLastName: row.doctor_last_name ?? undefined,
    patientFirstName: row.patient_first_name ?? undefined,
    patientLastName: row.patient_last_name ?? undefined,
    status: row.status,
    expiresAt: row.expires_at ?? null,
    publishedAt: row.published_at ?? null,
    withdrawnAt: row.withdrawn_at ?? null,
    expiredAt: row.expired_at ?? null,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    slots,
  }
}

async function fetchSlotsForOffers(queryable, offerIds) {
  if (offerIds.length === 0) return new Map()
  const { rows } = await queryable.query(`
    SELECT id::text AS id,
           offer_id::text AS offer_id,
           scheduled_date,
           scheduled_time,
           duration_minutes,
           status,
           withdrawn_at,
           created_at,
           updated_at
      FROM appointment_offer_slots
     WHERE offer_id = ANY($1::bigint[])
     ORDER BY scheduled_date ASC, scheduled_time ASC, id ASC
  `, [offerIds])

  const grouped = new Map()
  for (const row of rows) {
    const mapped = mapSlotRow(row)
    const list = grouped.get(mapped.offerId)
    if (list) list.push(mapped)
    else grouped.set(mapped.offerId, [mapped])
  }
  return grouped
}

async function insertSlotsOnClient(client, offerId, slots) {
  const inserted = []
  for (const slot of slots) {
    const { rows } = await client.query(`
      INSERT INTO appointment_offer_slots (
        offer_id, scheduled_date, scheduled_time, duration_minutes, status
      )
      VALUES ($1, $2::date, $3::time, $4, 'available')
      RETURNING id::text AS id,
                offer_id::text AS offer_id,
                scheduled_date,
                scheduled_time,
                duration_minutes,
                status,
                withdrawn_at,
                created_at,
                updated_at
    `, [offerId, slot.scheduledDate, slot.scheduledTime, SLOT_DURATION_MINUTES])
    inserted.push(mapSlotRow(rows[0]))
  }
  return inserted
}

/** Parameterized, transaction-safe repository for Stage 2 Appointment Offers. */
export function createOfferRepository({ pool } = {}) {
  if (!pool || typeof pool.query !== 'function' || typeof pool.connect !== 'function') {
    throw new TypeError('A PostgreSQL pool with query() and connect() is required.')
  }

  return Object.freeze({
    async createOffer({ doctorId, patientId, expiresAt = null, slots = [], afterCreate = null }) {
      const normalizedDoctorId = normalizeBigIntId(doctorId, 'Doctor ID')
      const normalizedPatientId = normalizeBigIntId(patientId, 'Patient ID')

      try {
        return await withTransaction(pool, async client => {
          const { rows: doctorRows } = await client.query(`
            SELECT u.id::text AS id
              FROM users AS u
              JOIN doctor_profiles AS dp ON dp.user_id = u.id
             WHERE u.id = $1
               AND u.role = 'doctor'
               AND u.status = 'active'
               AND dp.approval_status = 'approved'
             LIMIT 1
          `, [normalizedDoctorId])
          if (doctorRows.length === 0) {
            return { status: 'doctor_ineligible' }
          }

          const { rows: patientRows } = await client.query(`
            SELECT id::text AS id
              FROM users
             WHERE id = $1
               AND role = 'patient'
               AND status = 'active'
             LIMIT 1
          `, [normalizedPatientId])
          if (patientRows.length === 0) {
            return { status: 'patient_ineligible' }
          }

          const { rows: offerRows } = await client.query(`
            INSERT INTO appointment_offers (doctor_id, patient_id, status, expires_at)
            VALUES ($1, $2, 'draft', $3::timestamptz)
            RETURNING id::text AS id,
                      doctor_id::text AS doctor_id,
                      patient_id::text AS patient_id,
                      status,
                      expires_at,
                      published_at,
                      withdrawn_at,
                      expired_at,
                      created_at,
                      updated_at
          `, [normalizedDoctorId, normalizedPatientId, expiresAt])

          const insertedSlots = slots.length > 0
            ? await insertSlotsOnClient(client, offerRows[0].id, slots)
            : []
          const offer = mapOfferRow(offerRows[0], insertedSlots)

          if (typeof afterCreate === 'function') {
            await afterCreate(offer, client)
          }

          return { status: 'created', offer }
        })
      } catch (error) {
        if (error?.code === '23505' && error?.constraint === 'appointment_offers_one_active_per_pair_idx') {
          return { status: 'active_offer_exists' }
        }
        if (error?.code === '23505' && error?.constraint === 'appointment_offer_slots_unique_time_per_offer') {
          return { status: 'duplicate_slot' }
        }
        throw error
      }
    },

    async addSlotsToDraftOffer({ doctorId, offerId, slots }) {
      const normalizedDoctorId = normalizeBigIntId(doctorId, 'Doctor ID')
      const normalizedOfferId = normalizeBigIntId(offerId, 'Offer ID')

      try {
        return await withTransaction(pool, async client => {
          const { rows: offerRows } = await client.query(`
            SELECT id::text AS id,
                   doctor_id::text AS doctor_id,
                   patient_id::text AS patient_id,
                   status,
                   expires_at,
                   published_at,
                   withdrawn_at,
                   expired_at,
                   created_at,
                   updated_at
              FROM appointment_offers
             WHERE id = $1
               AND doctor_id = $2
               FOR UPDATE
          `, [normalizedOfferId, normalizedDoctorId])

          if (offerRows.length === 0) return { status: 'not_found' }
          if (offerRows[0].status !== 'draft') return { status: 'not_draft' }

          await insertSlotsOnClient(client, normalizedOfferId, slots)
          const { rows: updatedRows } = await client.query(`
            UPDATE appointment_offers
               SET updated_at = now()
             WHERE id = $1
            RETURNING id::text AS id,
                      doctor_id::text AS doctor_id,
                      patient_id::text AS patient_id,
                      status,
                      expires_at,
                      published_at,
                      withdrawn_at,
                      expired_at,
                      created_at,
                      updated_at
          `, [normalizedOfferId])

          const slotMap = await fetchSlotsForOffers(client, [normalizedOfferId])
          return {
            status: 'updated',
            offer: mapOfferRow(updatedRows[0], slotMap.get(normalizedOfferId) ?? []),
          }
        })
      } catch (error) {
        if (error?.code === '23505' && error?.constraint === 'appointment_offer_slots_unique_time_per_offer') {
          return { status: 'duplicate_slot' }
        }
        throw error
      }
    },

    async publishOffer({ doctorId, offerId, afterPublish = null }) {
      const normalizedDoctorId = normalizeBigIntId(doctorId, 'Doctor ID')
      const normalizedOfferId = normalizeBigIntId(offerId, 'Offer ID')

      return withTransaction(pool, async client => {
        const { rows: offerRows } = await client.query(`
          SELECT id::text AS id,
                 doctor_id::text AS doctor_id,
                 patient_id::text AS patient_id,
                 status,
                 expires_at,
                 published_at,
                 withdrawn_at,
                 expired_at,
                 created_at,
                 updated_at
            FROM appointment_offers
           WHERE id = $1
             AND doctor_id = $2
             FOR UPDATE
        `, [normalizedOfferId, normalizedDoctorId])

        if (offerRows.length === 0) return { status: 'not_found' }
        const existing = offerRows[0]
        if (existing.status !== 'draft') {
          return { status: 'invalid_status', currentStatus: existing.status }
        }
        if (existing.expires_at !== null && new Date(existing.expires_at).getTime() <= Date.now()) {
          return { status: 'offer_expired' }
        }

        const { rows: countRows } = await client.query(`
          SELECT COUNT(*)::int AS count
            FROM appointment_offer_slots
           WHERE offer_id = $1
             AND status = 'available'
        `, [normalizedOfferId])
        if (countRows[0].count < 1) {
          return { status: 'no_available_slots' }
        }

        const { rows: updatedRows } = await client.query(`
          UPDATE appointment_offers
             SET status = 'published',
                 published_at = now(),
                 updated_at = now()
           WHERE id = $1
          RETURNING id::text AS id,
                    doctor_id::text AS doctor_id,
                    patient_id::text AS patient_id,
                    status,
                    expires_at,
                    published_at,
                    withdrawn_at,
                    expired_at,
                    created_at,
                    updated_at
        `, [normalizedOfferId])

        const slotMap = await fetchSlotsForOffers(client, [normalizedOfferId])
        const offer = mapOfferRow(updatedRows[0], slotMap.get(normalizedOfferId) ?? [])

        if (typeof afterPublish === 'function') {
          await afterPublish(offer, client)
        }

        return { status: 'published', offer }
      })
    },

    async withdrawOffer({ doctorId, offerId, afterWithdraw = null }) {
      const normalizedDoctorId = normalizeBigIntId(doctorId, 'Doctor ID')
      const normalizedOfferId = normalizeBigIntId(offerId, 'Offer ID')

      return withTransaction(pool, async client => {
        const { rows: offerRows } = await client.query(`
          SELECT id::text AS id,
                 doctor_id::text AS doctor_id,
                 patient_id::text AS patient_id,
                 status
            FROM appointment_offers
           WHERE id = $1
             AND doctor_id = $2
             FOR UPDATE
        `, [normalizedOfferId, normalizedDoctorId])

        if (offerRows.length === 0) return { status: 'not_found' }
        const previousStatus = offerRows[0].status
        if (previousStatus !== 'draft' && previousStatus !== 'published') {
          return { status: 'invalid_status', currentStatus: previousStatus }
        }

        const { rows: updatedRows } = await client.query(`
          UPDATE appointment_offers
             SET status = 'withdrawn',
                 withdrawn_at = now(),
                 updated_at = now()
           WHERE id = $1
          RETURNING id::text AS id,
                    doctor_id::text AS doctor_id,
                    patient_id::text AS patient_id,
                    status,
                    expires_at,
                    published_at,
                    withdrawn_at,
                    expired_at,
                    created_at,
                    updated_at
        `, [normalizedOfferId])

        await client.query(`
          UPDATE appointment_offer_slots
             SET status = 'withdrawn',
                 withdrawn_at = now(),
                 updated_at = now()
           WHERE offer_id = $1
             AND status = 'available'
        `, [normalizedOfferId])

        const slotMap = await fetchSlotsForOffers(client, [normalizedOfferId])
        const offer = mapOfferRow(updatedRows[0], slotMap.get(normalizedOfferId) ?? [])

        if (typeof afterWithdraw === 'function') {
          await afterWithdraw(offer, previousStatus, client)
        }

        return { status: 'withdrawn', offer }
      })
    },

    async listDoctorOffers(doctorId, { status = null } = {}) {
      const normalizedDoctorId = normalizeBigIntId(doctorId, 'Doctor ID')
      const params = [normalizedDoctorId]
      let sql = `
        SELECT o.id::text AS id,
               o.doctor_id::text AS doctor_id,
               o.patient_id::text AS patient_id,
               u.first_name AS patient_first_name,
               u.last_name AS patient_last_name,
               o.status,
               o.expires_at,
               o.published_at,
               o.withdrawn_at,
               o.expired_at,
               o.created_at,
               o.updated_at
          FROM appointment_offers AS o
          JOIN users AS u ON u.id = o.patient_id
         WHERE o.doctor_id = $1
      `
      if (status) {
        params.push(status)
        sql += ` AND o.status = $2`
      }
      sql += ' ORDER BY o.created_at DESC, o.id DESC'

      const { rows } = await pool.query(sql, params)
      const slotMap = await fetchSlotsForOffers(pool, rows.map(r => r.id))
      return rows.map(r => mapOfferRow(r, slotMap.get(r.id) ?? []))
    },

    async getDoctorOffer(doctorId, offerId) {
      const normalizedDoctorId = normalizeBigIntId(doctorId, 'Doctor ID')
      const normalizedOfferId = normalizeBigIntId(offerId, 'Offer ID')
      const { rows } = await pool.query(`
        SELECT o.id::text AS id,
               o.doctor_id::text AS doctor_id,
               o.patient_id::text AS patient_id,
               u.first_name AS patient_first_name,
               u.last_name AS patient_last_name,
               o.status,
               o.expires_at,
               o.published_at,
               o.withdrawn_at,
               o.expired_at,
               o.created_at,
               o.updated_at
          FROM appointment_offers AS o
          JOIN users AS u ON u.id = o.patient_id
         WHERE o.id = $1
           AND o.doctor_id = $2
         LIMIT 1
      `, [normalizedOfferId, normalizedDoctorId])
      if (rows.length === 0) return null
      const slotMap = await fetchSlotsForOffers(pool, [normalizedOfferId])
      return mapOfferRow(rows[0], slotMap.get(normalizedOfferId) ?? [])
    },

    async listPatientOffers(patientId) {
      const normalizedPatientId = normalizeBigIntId(patientId, 'Patient ID')
      const { rows } = await pool.query(`
        SELECT o.id::text AS id,
               o.doctor_id::text AS doctor_id,
               o.patient_id::text AS patient_id,
               u.first_name AS doctor_first_name,
               u.last_name AS doctor_last_name,
               o.status,
               o.expires_at,
               o.published_at,
               o.withdrawn_at,
               o.expired_at,
               o.created_at,
               o.updated_at
          FROM appointment_offers AS o
          JOIN users AS u ON u.id = o.doctor_id
         WHERE o.patient_id = $1
           AND o.status <> 'draft'
         ORDER BY o.published_at DESC NULLS LAST, o.created_at DESC, o.id DESC
      `, [normalizedPatientId])
      const slotMap = await fetchSlotsForOffers(pool, rows.map(r => r.id))
      return rows.map(r => mapOfferRow(r, slotMap.get(r.id) ?? []))
    },

    async getPatientOffer(patientId, offerId) {
      const normalizedPatientId = normalizeBigIntId(patientId, 'Patient ID')
      const normalizedOfferId = normalizeBigIntId(offerId, 'Offer ID')
      const { rows } = await pool.query(`
        SELECT o.id::text AS id,
               o.doctor_id::text AS doctor_id,
               o.patient_id::text AS patient_id,
               u.first_name AS doctor_first_name,
               u.last_name AS doctor_last_name,
               o.status,
               o.expires_at,
               o.published_at,
               o.withdrawn_at,
               o.expired_at,
               o.created_at,
               o.updated_at
          FROM appointment_offers AS o
          JOIN users AS u ON u.id = o.doctor_id
         WHERE o.id = $1
           AND o.patient_id = $2
           AND o.status <> 'draft'
         LIMIT 1
      `, [normalizedOfferId, normalizedPatientId])
      if (rows.length === 0) return null
      const slotMap = await fetchSlotsForOffers(pool, [normalizedOfferId])
      return mapOfferRow(rows[0], slotMap.get(normalizedOfferId) ?? [])
    },

    async searchActivePatients(doctorId, { pattern, limit = 20 } = {}) {
      const normalizedDoctorId = normalizeBigIntId(doctorId, 'Doctor ID')
      const safeLimit = Math.max(1, Math.min(50, Number.isInteger(limit) ? limit : 20))

      const { rows: doctorRows } = await pool.query(`
        SELECT u.id::text AS id
          FROM users AS u
          JOIN doctor_profiles AS dp ON dp.user_id = u.id
         WHERE u.id = $1
           AND u.role = 'doctor'
           AND u.status = 'active'
           AND u.email_verified_at IS NOT NULL
           AND dp.approval_status = 'approved'
         LIMIT 1
      `, [normalizedDoctorId])

      if (doctorRows.length === 0) return null

      const { rows } = await pool.query(`
        SELECT u.id::text AS id,
               u.first_name,
               u.last_name
          FROM users AS u
         WHERE u.role = 'patient'
           AND u.status = 'active'
           AND u.email_verified_at IS NOT NULL
           AND u.anonymized_at IS NULL
           AND (u.first_name || ' ' || u.last_name) ILIKE $1 ESCAPE '\\'
         ORDER BY u.last_name ASC, u.first_name ASC, u.id ASC
         LIMIT $2
      `, [pattern, safeLimit])

      return rows.map(row => ({
        id: row.id,
        firstName: row.first_name,
        lastName: row.last_name,
      }))
    },
  })
}

export default createOfferRepository
