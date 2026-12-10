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

/**
 * Admin-scoped, read-only patient queries. Returns only patient-role accounts
 * (never doctors, admins, or super admins). Results are safe to surface to an
 * administrator: password hashes and other sensitive columns are never selected.
 */
export function createPatientAdminRepository({ pool } = {}) {
  if (!pool || typeof pool.query !== 'function') throw new TypeError('A PostgreSQL pool is required.')

  return Object.freeze({
    async listPatients({ limit, offset, search, status, sortBy, sortOrder } = {}) {
      const params = []
      let paramIndex = 1

      const whereClauses = ['u.role = $1']
      params.push('patient')

      if (search) {
        paramIndex += 1
        const term = search.trim()
        whereClauses.push(`(
          lower(u.email) LIKE lower($${paramIndex})
          OR lower(u.first_name || ' ' || u.last_name) LIKE lower($${paramIndex})
          OR (u.phone IS NOT NULL AND lower(u.phone) LIKE lower($${paramIndex}))
          OR u.id::text = $${paramIndex + 1}
        )`)
        params.push(`%${term}%`)
        params.push(term)
        paramIndex += 1
      }

      if (status && status !== 'all' && status !== 'ALL') {
        paramIndex += 1
        whereClauses.push(`u.status = $${paramIndex}`)
        params.push(status.toLowerCase())
      }

      const whereSql = whereClauses.join(' AND ')

      const countResult = await pool.query(
        `SELECT COUNT(*)::text AS total FROM users AS u WHERE ${whereSql}`,
        params
      )
      const total = Number(countResult.rows[0]?.total || 0)

      let orderClause = 'u.created_at DESC, u.id DESC'
      const direction = String(sortOrder).toLowerCase() === 'asc' ? 'ASC' : 'DESC'
      if (sortBy === 'name') {
        orderClause = `u.first_name ${direction}, u.last_name ${direction}, u.id ${direction}`
      } else if (sortBy === 'email') {
        orderClause = `u.email ${direction}, u.id ${direction}`
      } else if (sortBy === 'status') {
        orderClause = `u.status ${direction}, u.created_at DESC`
      } else if (sortBy === 'createdAt') {
        orderClause = `u.created_at ${direction}, u.id ${direction}`
      }

      const pageParams = [...params, limit, offset]
      const { rows } = await pool.query(`
        SELECT u.id::text AS id,
               u.email,
               u.first_name,
               u.last_name,
               u.phone,
               u.status,
               u.email_verified_at,
               u.created_at AS account_created_at,
               p.date_of_birth,
               p.gender,
               p.address
        FROM users AS u
        LEFT JOIN patient_profiles AS p ON p.user_id = u.id
        WHERE ${whereSql}
        ORDER BY ${orderClause}
        LIMIT $${paramIndex + 1} OFFSET $${paramIndex + 2}
      `, pageParams)

      return {
        patients: rows.map(row => {
          const firstName = row.first_name || ''
          const lastName = row.last_name || ''
          const name = `${firstName} ${lastName}`.trim() || row.email
          return {
            id: row.id,
            email: row.email,
            firstName: row.first_name,
            lastName: row.last_name,
            name,
            phone: row.phone ?? null,
            status: row.status,
            emailVerified: Boolean(row.email_verified_at),
            createdAt: row.account_created_at ?? row.created_at,
            dateOfBirth: row.date_of_birth ?? null,
            gender: row.gender ?? null,
            address: row.address ?? null,
          }
        }),
        total,
      }
    },

    async getPatientStats({ queryable } = {}) {
      const db = queryable || pool
      const { rows } = await db.query(`
        SELECT
          COUNT(*)::int AS total,
          COUNT(*) FILTER (WHERE u.status = 'active')::int AS active,
          COUNT(*) FILTER (WHERE u.status = 'inactive')::int AS inactive,
          COUNT(*) FILTER (WHERE u.status = 'suspended')::int AS suspended,
          COUNT(*) FILTER (WHERE u.email_verified_at IS NOT NULL)::int AS verified,
          COUNT(*) FILTER (WHERE u.created_at >= NOW() - INTERVAL '30 days')::int AS new_this_month
        FROM users u
        WHERE u.role = 'patient' AND u.status <> 'deleted'
      `)
      const row = rows[0] || {}
      return {
        total: Number(row.total || 0),
        active: Number(row.active || 0),
        inactive: Number(row.inactive || 0),
        suspended: Number(row.suspended || 0),
        verified: Number(row.verified || 0),
        newThisMonth: Number(row.new_this_month || 0),
      }
    },

    async findPatientProfile(userId, { queryable } = {}) {
      const db = queryable || pool
      const normalizedId = normalizeUserId(userId)
      const { rows } = await db.query(`
        SELECT u.id::text AS id,
               u.email,
               u.first_name,
               u.last_name,
               u.phone,
               u.status,
               u.email_verified_at,
               u.created_at AS account_created_at,
               p.date_of_birth,
               p.gender,
               p.address
        FROM users AS u
        LEFT JOIN patient_profiles AS p ON p.user_id = u.id
        WHERE u.id = $1
          AND u.role = 'patient'
        LIMIT 1
      `, [normalizedId])
      const row = rows[0]
      if (!row) return null
      const firstName = row.first_name || ''
      const lastName = row.last_name || ''
      const name = `${firstName} ${lastName}`.trim() || row.email
      return {
        id: row.id,
        email: row.email,
        firstName: row.first_name,
        lastName: row.last_name,
        name,
        phone: row.phone ?? null,
        status: row.status,
        emailVerified: Boolean(row.email_verified_at),
        createdAt: row.account_created_at ?? row.created_at,
        dateOfBirth: row.date_of_birth ?? null,
        gender: row.gender ?? null,
        address: row.address ?? null,
        first_name: row.first_name,
        last_name: row.last_name,
        email_verified_at: row.email_verified_at,
        created_at: row.account_created_at ?? row.created_at,
      }
    },

    async updatePatientStatus({ userId, status }, { queryable } = {}) {
      const db = queryable || pool
      const normalizedId = normalizeUserId(userId)
      const { rows } = await db.query(`
        UPDATE users
           SET status = $1,
               updated_at = now()
         WHERE id = $2
           AND role = 'patient'
         RETURNING id::text AS id, email, first_name, last_name, phone, status, email_verified_at, created_at, updated_at
      `, [status, normalizedId])
      return rows[0] ?? null
    },

    async insertAuditEvent({ userId = null, eventType, success = true, ip = null, metadata = {} }, { queryable } = {}) {
      const db = queryable || pool
      const actorId = userId ? normalizeUserId(userId) : null
      const { rows } = await db.query(`
        INSERT INTO auth_audit_log (user_id, event_type, success, ip, metadata)
        VALUES ($1, $2, $3, $4, $5)
        RETURNING id::text AS id, user_id::text AS user_id, event_type, success, ip, metadata, created_at
      `, [actorId, eventType, success, ip, metadata])
      return rows[0]
    },

    async listPatientAppointments(userId) {
      const normalizedId = normalizeUserId(userId)
      const { rows } = await pool.query(`
        SELECT a.id::text AS id,
               a.scheduled_date,
                a.scheduled_time,
               a.duration_minutes,
                a.visit_type,
                a.consultation_mode,
                a.reason,
                a.status,
                a.reference,
                a.created_at,
                doctor.id::text AS doctor_id,
                doctor.first_name AS doctor_first_name,
                doctor.last_name AS doctor_last_name,
                dp.title AS doctor_title,
                dp.practice_location AS doctor_practice_location,
                s.name AS specialty,
                EXISTS (
                  SELECT 1 FROM doctor_reviews AS dr
                  WHERE dr.appointment_id = a.id
                ) AS reviewed
              FROM appointments AS a
              JOIN users AS doctor
                ON doctor.id = a.doctor_id
               AND doctor.role = 'doctor'
              LEFT JOIN doctor_profiles AS dp ON dp.user_id = doctor.id
              LEFT JOIN specialties AS s ON s.id = a.specialty_id
             WHERE a.patient_id = $1
             ORDER BY a.scheduled_date DESC, a.scheduled_time DESC, a.id DESC
      `, [normalizedId])
      return rows
    },
  })
}

export default createPatientAdminRepository
