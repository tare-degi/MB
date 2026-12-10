import { pool } from '../db/pool.js'

const MAX_DATABASE_ID = 9_223_372_036_854_775_807n

function normalizeDoctorId(value) {
  let id
  if (typeof value === 'bigint') id = value
  else if (typeof value === 'number' && Number.isSafeInteger(value)) id = BigInt(value)
  else if (typeof value === 'string' && /^\d+$/.test(value)) id = BigInt(value)
  else throw new TypeError('Doctor ID must be a positive PostgreSQL BIGINT.')

  if (id < 1n || id > MAX_DATABASE_ID) throw new TypeError('Doctor ID must be a positive PostgreSQL BIGINT.')
  return id.toString()
}

/**
 * Admin-scoped, read-only doctor directory queries. Returns only doctor-role
 * accounts with their profile data. Safe to surface to an administrator:
 * password hashes and other sensitive columns are never selected.
 */
export function createDoctorAdminRepository({ pool } = {}) {
  if (!pool || typeof pool.query !== 'function') throw new TypeError('A PostgreSQL pool is required.')

  function mapDoctorRow(row) {
    if (!row) return null
    const name = [row.first_name, row.last_name].filter(v => typeof v === 'string' && v.trim()).join(' ')
    const hasInvitation = Boolean(row.invited_by_email || row.invitation_created_at)

    const mapped = {
      id: row.id,
      email: row.email,
      firstName: row.first_name,
      lastName: row.last_name,
      name: name || row.email,
      phone: row.phone ?? null,
      status: row.status,
      emailVerified: Boolean(row.email_verified_at),
      createdAt: row.created_at,
      profile: row.profile_id ? {
        id: row.profile_id,
        title: row.title ?? null,
        bio: row.bio ?? null,
        yearsOfExperience: row.years_of_experience ?? null,
        consultationFee: row.consultation_fee ?? null,
        practiceLocation: row.practice_location ?? null,
        clinicName: row.clinic_name ?? null,
        photoUrl: row.photo_url ?? null,
        languages: row.languages ?? [],
        directoryStatus: row.directory_status ?? null,
        approvalStatus: row.approval_status ?? null,
        approvedAt: row.approved_at ?? null,
        approvedByUserId: row.approved_by_user_id ?? null,
        qualifications: row.qualifications ?? null,
        educationHistory: row.education_history ?? null,
        submittedAt: row.submitted_at ?? null,
        approvalNotes: row.approval_notes ?? null,
      } : null,
      specialties: Array.isArray(row.specialties) ? row.specialties : [],
      invitation: hasInvitation ? {
        invitedByEmail: row.invited_by_email ?? null,
        invitedAt: row.invitation_created_at ?? null,
        acceptedAt: row.invitation_accepted_at ?? null,
      } : null,
      // Backward-compatible properties for legacy callers/tests
      first_name: row.first_name,
      last_name: row.last_name,
      email_verified_at: row.email_verified_at,
      created_at: row.created_at,
      profile_id: row.profile_id,
      directory_status: row.directory_status,
      approval_status: row.approval_status,
      approved_at: row.approved_at,
      approval_notes: row.approval_notes,
      practice_location: row.practice_location,
      clinic_name: row.clinic_name,
      years_of_experience: row.years_of_experience,
      consultation_fee: row.consultation_fee,
    }
    return mapped
  }

  return Object.freeze({
    async listDoctors({
      limit = 50,
      offset = 0,
      search = undefined,
      specialty = undefined,
      status = undefined,
      approvalStatus = undefined,
      directoryStatus = undefined,
      sortBy = 'created_at',
      sortOrder = 'desc',
    } = {}, { queryable } = {}) {
      const db = queryable || pool
      const params = []
      let paramIndex = 1

      const whereClauses = ['u.role = $1']
      params.push('doctor')

      if (search) {
        paramIndex += 1
        whereClauses.push(`(lower(u.first_name || ' ' || u.last_name) LIKE lower($${paramIndex}) OR lower(u.email) LIKE lower($${paramIndex + 1}))`)
        params.push(`%${search.trim()}%`)
        paramIndex += 1
      }

      if (status) {
        paramIndex += 1
        whereClauses.push(`u.status = $${paramIndex}`)
        params.push(status)
      }

      if (approvalStatus) {
        paramIndex += 1
        whereClauses.push(`dp.approval_status = $${paramIndex}`)
        params.push(approvalStatus)
      }

      if (directoryStatus) {
        paramIndex += 1
        whereClauses.push(`dp.directory_status = $${paramIndex}`)
        params.push(directoryStatus)
      }

      if (specialty) {
        paramIndex += 1
        whereClauses.push(`EXISTS (
          SELECT 1 FROM doctor_specialties ds_filter
          JOIN specialties s_filter ON s_filter.id = ds_filter.specialty_id
          WHERE ds_filter.doctor_id = dp.id
            AND (lower(s_filter.name) = lower($${paramIndex}) OR s_filter.id::text = $${paramIndex} OR s_filter.slug = lower($${paramIndex}))
        )`)
        params.push(specialty)
      }

      const whereSql = whereClauses.join(' AND ')

      const countResult = await db.query(
        `SELECT COUNT(*)::text AS total FROM users u
         JOIN doctor_profiles dp ON dp.user_id = u.id
         ${whereSql ? `WHERE ${whereSql}` : ''}`,
        params
      )
      const total = Number(countResult.rows[0]?.total || 0)

      const safeOrder = sortOrder?.toLowerCase() === 'asc' ? 'ASC' : 'DESC'
      let orderClause = `u.created_at ${safeOrder}, u.id ${safeOrder}`
      if (sortBy === 'name') {
        orderClause = `u.first_name ${safeOrder}, u.last_name ${safeOrder}, u.id ${safeOrder}`
      } else if (sortBy === 'status') {
        orderClause = `u.status ${safeOrder}, u.id ${safeOrder}`
      } else if (sortBy === 'approval_status' || sortBy === 'approvalStatus') {
        orderClause = `dp.approval_status ${safeOrder}, u.id ${safeOrder}`
      } else if (sortBy === 'directory_status' || sortBy === 'directoryStatus') {
        orderClause = `dp.directory_status ${safeOrder}, u.id ${safeOrder}`
      }

      const pageParams = [...params, limit, offset]
      const { rows } = await db.query(`
        SELECT u.id::text AS id,
               u.email,
               u.first_name,
               u.last_name,
               u.phone,
               u.status,
               u.email_verified_at,
               u.created_at,
               dp.id::text AS profile_id,
               dp.title,
               dp.bio,
               dp.years_of_experience,
               dp.consultation_fee,
               dp.practice_location,
               dp.clinic_name,
               dp.photo_url,
               dp.languages,
               dp.directory_status,
               dp.approval_status,
               dp.approved_at,
               dp.approved_by_user_id::text AS approved_by_user_id,
               dp.qualifications,
               dp.education_history,
               dp.submitted_at,
               dp.approval_notes,
               ds.specialties,
               di.invited_by_email,
               di.created_at AS invitation_created_at,
               di.accepted_at AS invitation_accepted_at
        FROM users u
        JOIN doctor_profiles dp ON dp.user_id = u.id
        LEFT JOIN doctor_invitations di ON di.accepted_user_id = u.id
        LEFT JOIN LATERAL (
          SELECT json_agg(
            json_build_object(
              'id', s.id::text,
              'name', s.name,
              'is_primary', ds.is_primary
            )
            ORDER BY ds.is_primary DESC, s.name ASC, s.id ASC
          ) AS specialties
          FROM doctor_specialties ds
          JOIN specialties s ON s.id = ds.specialty_id
          WHERE ds.doctor_id = dp.id
        ) ds ON true
        WHERE ${whereSql}
        ORDER BY ${orderClause}
        LIMIT $${paramIndex + 1} OFFSET $${paramIndex + 2}
      `, pageParams)

      return {
        doctors: rows.map(mapDoctorRow),
        total,
      }
    },

    async findDoctorProfile(userId, { queryable, forUpdate = false } = {}) {
      const db = queryable || pool
      const normalizedId = normalizeDoctorId(userId)
      const lockSql = forUpdate ? 'FOR UPDATE OF u, dp' : ''
      const { rows } = await db.query(`
        SELECT u.id::text AS id,
               u.email,
               u.first_name,
               u.last_name,
               u.phone,
               u.status,
               u.email_verified_at,
               u.created_at,
               dp.id::text AS profile_id,
               dp.title,
               dp.bio,
               dp.years_of_experience,
               dp.consultation_fee,
               dp.practice_location,
               dp.clinic_name,
               dp.photo_url,
               dp.languages,
               dp.directory_status,
               dp.approval_status,
               dp.approved_at,
               dp.approved_by_user_id::text AS approved_by_user_id,
               dp.qualifications,
               dp.education_history,
               dp.submitted_at,
               dp.approval_notes,
               ds.specialties,
               di.invited_by_email,
               di.created_at AS invitation_created_at,
               di.accepted_at AS invitation_accepted_at
        FROM users u
        JOIN doctor_profiles dp ON dp.user_id = u.id
        LEFT JOIN doctor_invitations di ON di.accepted_user_id = u.id
        LEFT JOIN LATERAL (
          SELECT json_agg(
            json_build_object(
              'id', s.id::text,
              'name', s.name,
              'is_primary', ds.is_primary
            )
            ORDER BY ds.is_primary DESC, s.name ASC, s.id ASC
          ) AS specialties
          FROM doctor_specialties ds
          JOIN specialties s ON s.id = ds.specialty_id
          WHERE ds.doctor_id = dp.id
        ) ds ON true
        WHERE u.id = $1
          AND u.role = 'doctor'
        ${lockSql}
        LIMIT 1
      `, [normalizedId])

      return mapDoctorRow(rows[0])
    },

    async updateDoctorStatus({ userId, status }, { queryable } = {}) {
      const db = queryable || pool
      const normalizedId = normalizeDoctorId(userId)
      const { rows } = await db.query(`
        UPDATE users
           SET status = $1,
               updated_at = now()
         WHERE id = $2
           AND role = 'doctor'
         RETURNING id::text AS id, email, status, updated_at
      `, [status, normalizedId])
      return rows[0] ?? null
    },

    async updateDoctorApproval({ userId, approvalStatus, approvalNotes = null, actorUserId = null }, { queryable } = {}) {
      const db = queryable || pool
      const normalizedId = normalizeDoctorId(userId)
      const approvedAt = approvalStatus === 'approved' ? new Date() : null
      const approvedBy = actorUserId ? normalizeDoctorId(actorUserId) : null
      const cleanNotes = typeof approvalNotes === 'string' && approvalNotes.trim() ? approvalNotes.trim() : null
      const { rows } = await db.query(`
        UPDATE doctor_profiles
           SET approval_status = $1,
               approved_at = $2,
               approved_by_user_id = $3,
               approval_notes = $4,
               updated_at = now()
         WHERE user_id = $5
         RETURNING id::text AS id,
                   user_id::text AS user_id,
                   approval_status,
                   approved_at,
                   approved_by_user_id::text AS approved_by_user_id,
                   approval_notes,
                   directory_status
      `, [approvalStatus, approvedAt, approvedBy, cleanNotes, normalizedId])
      return rows[0] ?? null
    },

    async updateDoctorDirectoryStatus({ userId, directoryStatus }, { queryable } = {}) {
      const db = queryable || pool
      const normalizedId = normalizeDoctorId(userId)
      const { rows } = await db.query(`
        UPDATE doctor_profiles
           SET directory_status = $1,
               updated_at = now()
         WHERE user_id = $2
         RETURNING id::text AS id,
                   user_id::text AS user_id,
                   directory_status
      `, [directoryStatus, normalizedId])
      return rows[0] ?? null
    },

    async insertAuditEvent({ userId = null, eventType, success = true, ip = null, metadata = {} }, { queryable } = {}) {
      const db = queryable || pool
      const actorId = userId ? normalizeDoctorId(userId) : null
      const { rows } = await db.query(`
        INSERT INTO auth_audit_log (user_id, event_type, success, ip, metadata)
        VALUES ($1, $2, $3, $4, $5)
        RETURNING id::text AS id, user_id::text AS user_id, event_type, success, ip, metadata, created_at
      `, [actorId, eventType, success, ip, metadata])
      return rows[0]
    },
  })
}

export default createDoctorAdminRepository
