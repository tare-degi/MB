import { withTransaction } from '../db/transaction.js'

const MAX_DATABASE_ID = 9_223_372_036_854_775_807n

function normalizeUserId(value) {
  let id
  if (typeof value === 'bigint') id = value
  else if (typeof value === 'number' && Number.isSafeInteger(value)) id = BigInt(value)
  else if (typeof value === 'string' && /^\d+$/.test(value)) id = BigInt(value)
  else throw new TypeError('User ID must be a positive PostgreSQL BIGINT.')

  if (id < 1n || id > MAX_DATABASE_ID) throw new TypeError('User ID must be a positive PostgreSQL BIGINT.')
  return id.toString()
}

const ALLOWED_TYPES = new Set([
  'appointment_confirmed',
  'appointment_rejected',
  'appointment_completed',
  'appointment_rescheduled',
  'appointment_cancelled',
  'profile_approved',
  'profile_rejected',
  'system',
])

function normalizeType(value) {
  if (typeof value !== 'string') throw new TypeError('Notification type must be a string.')
  const type = value.trim()
  if (!ALLOWED_TYPES.has(type)) throw new TypeError('Invalid notification type.')
  return type
}

/** Parameterized, authenticated-Doctor-owned notification queries. */
export function createDoctorNotificationRepository({ pool } = {}) {
  if (!pool || typeof pool.query !== 'function' || typeof pool.connect !== 'function') {
    throw new TypeError('A PostgreSQL pool with query() and connect() is required.')
  }

  return Object.freeze({
    async listOwnNotifications(userId, { unreadOnly = false, limit = 50 } = {}) {
      const normalizedUserId = normalizeUserId(userId)
      let sql = `
        SELECT n.id::text AS notification_id,
               n.type,
               n.title,
               n.message,
               n.appointment_id::text AS appointment_id,
               n.read_at,
               n.created_at
          FROM doctor_notifications AS n
         WHERE n.doctor_id = $1
      `
      const params = [normalizedUserId]
      let paramIndex = 2

      if (unreadOnly === true) {
        sql += ` AND n.read_at IS NULL`
      }
      sql += ` ORDER BY n.created_at DESC LIMIT $${paramIndex}`
      params.push(Math.max(1, Math.min(100, Number.isInteger(limit) ? limit : 50)))

      const { rows } = await pool.query(sql, params)
      return rows.map(row => ({
        notificationId: row.notification_id,
        type: row.type,
        title: row.title,
        message: row.message,
        appointmentId: row.appointment_id ?? null,
        readAt: row.read_at ?? null,
        createdAt: row.created_at,
        isRead: row.read_at !== null,
      }))
    },

    async markOwnNotificationRead(userId, notificationId) {
      const normalizedUserId = normalizeUserId(userId)
      const { rows } = await pool.query(`
        UPDATE doctor_notifications
           SET read_at = now()
         WHERE id = $1
           AND doctor_id = $2
           AND read_at IS NULL
        RETURNING id::text AS notification_id, read_at
      `, [notificationId, normalizedUserId])
      if (rows.length === 0) return null
      return Object.freeze({ notificationId: rows[0].notification_id, readAt: rows[0].read_at })
    },

    async markAllOwnNotificationsRead(userId) {
      const normalizedUserId = normalizeUserId(userId)
      const { rowCount } = await pool.query(`
        UPDATE doctor_notifications
           SET read_at = now()
         WHERE doctor_id = $1
           AND read_at IS NULL
      `, [normalizedUserId])
      return rowCount
    },

    async countOwnUnreadNotifications(userId) {
      const normalizedUserId = normalizeUserId(userId)
      const { rows } = await pool.query(`
        SELECT COUNT(*)::int AS unread_count
          FROM doctor_notifications
         WHERE doctor_id = $1
           AND read_at IS NULL
      `, [normalizedUserId])
      return rows[0].unread_count
    },

    async insertNotification({ doctorId, type, title, message, appointmentId = null }) {
      const normalizedDoctorId = normalizeUserId(doctorId)
      const normalizedType = normalizeType(type)
      const { rows } = await pool.query(`
        INSERT INTO doctor_notifications (doctor_id, type, title, message, appointment_id)
        VALUES ($1, $2, $3, $4, $5)
        RETURNING id::text AS notification_id, created_at
      `, [normalizedDoctorId, normalizedType, title, message, appointmentId])
      return Object.freeze({ notificationId: rows[0].notification_id, createdAt: rows[0].created_at })
    },

    async insertNotificationOnClient({ client, doctorId, type, title, message, appointmentId = null }) {
      const normalizedDoctorId = normalizeUserId(doctorId)
      const normalizedType = normalizeType(type)
      const { rows } = await client.query(`
        INSERT INTO doctor_notifications (doctor_id, type, title, message, appointment_id)
        VALUES ($1, $2, $3, $4, $5)
        RETURNING id::text AS notification_id, created_at
      `, [normalizedDoctorId, normalizedType, title, message, appointmentId])
      return Object.freeze({ notificationId: rows[0].notification_id, createdAt: rows[0].created_at })
    },
  })
}

export default createDoctorNotificationRepository
