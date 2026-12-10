const MAX_DATABASE_ID = 9_223_372_036_854_775_807n

function normalizeBigIntId(value, label = 'ID') {
  let id
  if (typeof value === 'bigint') id = value
  else if (typeof value === 'number' && Number.isSafeInteger(value)) id = BigInt(value)
  else if (typeof value === 'string' && /^\d+$/.test(value)) id = BigInt(value)
  else throw new TypeError(`${label} must be a positive PostgreSQL BIGINT.`)

  if (id < 1n || id > MAX_DATABASE_ID) {
    throw new TypeError(`${label} must be a positive PostgreSQL BIGINT.`)
  }
  return id.toString()
}

const ALLOWED_TYPES = new Set([
  'appointment_rescheduled',
  'offer_published',
  'offer_booked',
  'patient_registration_approved',
  'patient_registration_rejected',
])

function normalizeType(value) {
  if (typeof value !== 'string') throw new TypeError('Notification type must be a string.')
  const type = value.trim()
  if (!ALLOWED_TYPES.has(type)) throw new TypeError('Invalid patient notification type.')
  return type
}

/** Parameterized, authenticated-Patient-owned notification queries. */
export function createPatientNotificationRepository({ pool } = {}) {
  if (!pool || typeof pool.query !== 'function' || typeof pool.connect !== 'function') {
    throw new TypeError('A PostgreSQL pool with query() and connect() is required.')
  }

  return Object.freeze({
    async listOwnNotifications(userId, { unreadOnly = false, limit = 50 } = {}) {
      const normalizedUserId = normalizeBigIntId(userId, 'Patient ID')
      let sql = `
        SELECT n.id::text AS notification_id,
               n.type,
               n.title,
               n.message,
               n.appointment_id::text AS appointment_id,
               n.read_at,
               n.created_at
          FROM patient_notifications AS n
         WHERE n.patient_id = $1
      `
      const params = [normalizedUserId]

      if (unreadOnly === true) {
        sql += ' AND n.read_at IS NULL'
      }
      sql += ' ORDER BY n.created_at DESC, n.id DESC LIMIT $2'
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
      const normalizedUserId = normalizeBigIntId(userId, 'Patient ID')
      const normalizedNotificationId = normalizeBigIntId(notificationId, 'Notification ID')
      const { rows } = await pool.query(`
        UPDATE patient_notifications
           SET read_at = now()
         WHERE id = $1
           AND patient_id = $2
           AND read_at IS NULL
        RETURNING id::text AS notification_id, read_at
      `, [normalizedNotificationId, normalizedUserId])
      if (rows.length === 0) return null
      return Object.freeze({ notificationId: rows[0].notification_id, readAt: rows[0].read_at })
    },

    async markAllOwnNotificationsRead(userId) {
      const normalizedUserId = normalizeBigIntId(userId, 'Patient ID')
      const { rowCount } = await pool.query(`
        UPDATE patient_notifications
           SET read_at = now()
         WHERE patient_id = $1
           AND read_at IS NULL
      `, [normalizedUserId])
      return rowCount
    },

    async countOwnUnreadNotifications(userId) {
      const normalizedUserId = normalizeBigIntId(userId, 'Patient ID')
      const { rows } = await pool.query(`
        SELECT COUNT(*)::int AS unread_count
          FROM patient_notifications
         WHERE patient_id = $1
           AND read_at IS NULL
      `, [normalizedUserId])
      return rows[0].unread_count
    },

    async insertNotificationOnClient(
      client,
      { patientId, type, title, message, appointmentId = null, idempotencyKey }
    ) {
      if (!client || typeof client.query !== 'function') {
        throw new TypeError('A transaction client with query() is required.')
      }
      const normalizedPatientId = normalizeBigIntId(patientId, 'Patient ID')
      const normalizedType = normalizeType(type)
      const normalizedApptId = appointmentId == null
        ? null
        : normalizeBigIntId(appointmentId, 'Appointment ID')
      if (typeof idempotencyKey !== 'string' || !idempotencyKey.trim()) {
        throw new TypeError('Notification idempotencyKey must be a non-empty string.')
      }

      const { rows } = await client.query(`
        INSERT INTO patient_notifications (
          patient_id, type, title, message, appointment_id, idempotency_key
        )
        VALUES ($1, $2, $3, $4, $5, $6)
        ON CONFLICT (idempotency_key) DO NOTHING
        RETURNING id::text AS notification_id, created_at
      `, [normalizedPatientId, normalizedType, title, message, normalizedApptId, idempotencyKey.trim()])

      if (rows.length === 0) return null
      return Object.freeze({ notificationId: rows[0].notification_id, createdAt: rows[0].created_at })
    },
  })
}

export default createPatientNotificationRepository
