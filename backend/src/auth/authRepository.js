const MAX_DATABASE_ID = 9_223_372_036_854_775_807n
const USER_ROLES = new Set(['patient', 'doctor', 'admin', 'super_admin'])
const USER_STATUSES = new Set(['active', 'inactive', 'suspended', 'pending', 'deleted'])
const DOCTOR_INVITATION_LIST_LIMIT = 50
const EMAIL_CODE_PURPOSES = new Set([
  'email_verification',
  'password_reset',
  'admin_login_2fa',
])

const USER_COLUMNS = `
  u.id::text AS id,
  u.email,
  u.password_hash,
  u.first_name,
  u.last_name,
  u.phone,
  u.role,
  u.status,
  u.email_verified_at,
  u.phone_verified_at,
  u.password_changed_at,
  u.totp_secret_encrypted,
  u.totp_enabled_at,
  u.totp_last_used_step::text AS totp_last_used_step,
  u.last_login_at
`

function normalizeDatabaseId(value, label = 'Database ID') {
  let id
  if (typeof value === 'bigint') {
    id = value
  } else if (typeof value === 'number' && Number.isSafeInteger(value)) {
    id = BigInt(value)
  } else if (typeof value === 'string' && /^\d+$/.test(value)) {
    id = BigInt(value)
  } else {
    throw new TypeError(`${label} must be a positive PostgreSQL BIGINT.`)
  }

  if (id < 1n || id > MAX_DATABASE_ID) {
    throw new TypeError(`${label} must be a positive PostgreSQL BIGINT.`)
  }
  return id.toString()
}

function normalizeEmail(email) {
  if (typeof email !== 'string' || email.includes('\0')) {
    throw new TypeError('Email must be a valid string.')
  }
  const normalized = email.replace(/^ +| +$/g, '').toLowerCase()
  if (!normalized) throw new TypeError('Email must be a valid string.')
  return normalized
}

function validateInvitationTokenHash(tokenHash, label = 'Admin invitation token hash') {
  if (typeof tokenHash !== 'string' || !/^[a-f0-9]{64}$/.test(tokenHash)) {
    throw new TypeError(`${label} must be a SHA-256 hex digest.`)
  }
}

function validateInvitationTimestamp(timestamp, label) {
  if (!(timestamp instanceof Date) || !Number.isFinite(timestamp.getTime())) {
    throw new TypeError(`${label} must be a valid Date.`)
  }
}

function getQueryable(queryable, fallback) {
  const target = queryable ?? fallback
  if (!target || typeof target.query !== 'function') {
    throw new TypeError('A PostgreSQL pool or client with query() is required.')
  }
  return target
}

function getTransactionQueryable(queryable, fallback, operation) {
  if (!queryable || queryable === fallback) {
    throw new TypeError(`${operation} requires a transaction client.`)
  }
  return getQueryable(queryable, fallback)
}

function assertEmailOnlyCode(purpose, channel, challengeHash) {
  if (!EMAIL_CODE_PURPOSES.has(purpose) || channel !== 'email') {
    throw new TypeError('Authentication verification codes must use an email purpose and channel.')
  }
  if (purpose === 'admin_login_2fa') {
    if (typeof challengeHash !== 'string' || !challengeHash.trim()) {
      throw new TypeError('Admin login verification requires a challenge hash.')
    }
  } else if (challengeHash !== null && challengeHash !== undefined) {
    throw new TypeError('Only Admin login verification may have a challenge hash.')
  }
}

/**
 * Build parameterized authentication data-access methods around an injected
 * PostgreSQL pool. Each method may receive a transaction client via `queryable`.
 */
export function createAuthRepository({ pool } = {}) {
  if (!pool || typeof pool.query !== 'function') {
    throw new TypeError('A PostgreSQL pool with query() is required.')
  }

  return Object.freeze({
    async findUserByEmail(email, { queryable, forUpdate = false } = {}) {
      const db = getQueryable(queryable, pool)
      const values = [normalizeEmail(email)]
      const lock = forUpdate ? ' FOR UPDATE OF u' : ''
      const { rows } = await db.query(`
        SELECT ${USER_COLUMNS}
          FROM users AS u
         WHERE lower(u.email) = $1
         LIMIT 1${lock}
      `, values)
      return rows[0] ?? null
    },

    async findUserById(userId, { queryable, forUpdate = false } = {}) {
      const db = getQueryable(queryable, pool)
      const values = [normalizeDatabaseId(userId, 'User ID')]
      const lock = forUpdate ? ' FOR UPDATE OF u' : ''
      const { rows } = await db.query(`
        SELECT ${USER_COLUMNS}
          FROM users AS u
         WHERE u.id = $1
         LIMIT 1${lock}
      `, values)
      return rows[0] ?? null
    },

    async updateAdminAccountStatus({ userId, previousStatus, newStatus } = {}, { queryable } = {}) {
      const db = getTransactionQueryable(queryable, pool, 'Admin account status update')
      const normalizedUserId = normalizeDatabaseId(userId, 'User ID')
      if (!['active', 'inactive'].includes(previousStatus)
        || !['active', 'inactive'].includes(newStatus)
        || previousStatus === newStatus) {
        throw new TypeError('Admin account status transition is invalid.')
      }
      const { rows } = await db.query(`
        UPDATE users
           SET status = $3
         WHERE id = $1
           AND role = 'admin'
           AND status = $2
        RETURNING id::text AS id, role, status
      `, [normalizedUserId, previousStatus, newStatus])
      return rows[0] ?? null
    },

    async findSuperAdmin({ queryable } = {}) {
      const db = getQueryable(queryable, pool)
      const { rows } = await db.query(`
        SELECT id::text AS id
          FROM users
         WHERE role = 'super_admin'
         LIMIT 1
      `)
      return rows[0] ?? null
    },

    async listAdminAccounts({ limit, offset } = {}) {
      const db = getQueryable(undefined, pool)
      if (!Number.isInteger(limit) || limit < 1 || limit > 100) {
        throw new TypeError('Admin account page size is invalid.')
      }
      if (!Number.isSafeInteger(offset) || offset < 0) {
        throw new TypeError('Admin account offset is invalid.')
      }
      const { rows } = await db.query(`
        WITH admin_accounts AS MATERIALIZED (
          SELECT id::text AS id,
                 id AS ordering_id,
                 first_name,
                 last_name,
                 email,
                 role,
                 status,
                 created_at
            FROM users
           WHERE role = 'admin'
        ),
        account_page AS (
          SELECT id, ordering_id, first_name, last_name, email, role, status, created_at
            FROM admin_accounts
           ORDER BY created_at DESC, ordering_id DESC
           LIMIT $1 OFFSET $2
        )
        SELECT (SELECT count(*)::text FROM admin_accounts) AS total,
               COALESCE(
                 json_agg(
                   json_build_object(
                     'id', account_page.id,
                     'name', concat_ws(' ', account_page.first_name, account_page.last_name),
                     'email', account_page.email,
                     'role', account_page.role,
                     'status', account_page.status,
                     'createdAt', account_page.created_at
                   )
                   ORDER BY account_page.created_at DESC, account_page.ordering_id DESC
                 ) FILTER (WHERE account_page.id IS NOT NULL),
                 '[]'::json
               ) AS accounts
          FROM (SELECT 1) AS page_anchor
          LEFT JOIN account_page ON true
      `, [limit, offset])
      return rows[0] ?? { total: '0', accounts: [] }
    },

    async insertUser({ email, passwordHash, firstName, lastName, phone = null, role, status = 'active' }, { queryable } = {}) {
      const db = getQueryable(queryable, pool)
      const normalizedEmail = normalizeEmail(email)
      if (typeof passwordHash !== 'string' || !passwordHash) throw new TypeError('Password hash is required.')
      if (typeof firstName !== 'string' || !firstName.trim()) throw new TypeError('First name is required.')
      if (typeof lastName !== 'string' || !lastName.trim()) throw new TypeError('Last name is required.')
      if (phone !== null && typeof phone !== 'string') throw new TypeError('Phone must be a string or null.')
      if (!USER_ROLES.has(role)) throw new TypeError('User role is invalid.')
      if (!USER_STATUSES.has(status)) throw new TypeError('User status is invalid.')

      const values = [normalizedEmail, passwordHash, firstName, lastName, phone, role, status]
      const { rows } = await db.query(`
        INSERT INTO users (email, password_hash, first_name, last_name, phone, role, status)
        VALUES ($1, $2, $3, $4, $5, $6, $7)
        RETURNING id::text AS id, email, first_name, last_name, phone, role, status,
                  email_verified_at, created_at
      `, values)
      return rows[0]
    },

    async insertAdminInvitation({
      email,
      firstName,
      lastName,
      tokenHash,
      invitedByUserId = null,
      invitedByEmail,
      expiresAt,
    }, { queryable } = {}) {
      const db = getQueryable(queryable, pool)
      const normalizedEmail = normalizeEmail(email)
      const normalizedInvitedByEmail = normalizeEmail(invitedByEmail)
      if (typeof firstName !== 'string' || !firstName.trim()) {
        throw new TypeError('Invitation first name is required.')
      }
      if (typeof lastName !== 'string' || !lastName.trim()) {
        throw new TypeError('Invitation last name is required.')
      }
      validateInvitationTokenHash(tokenHash)
      if (invitedByUserId !== null) {
        invitedByUserId = normalizeDatabaseId(invitedByUserId, 'Inviter user ID')
      }
      validateInvitationTimestamp(expiresAt, 'Admin invitation expiry')

      const values = [
        normalizedEmail,
        firstName,
        lastName,
        tokenHash,
        invitedByUserId,
        normalizedInvitedByEmail,
        expiresAt,
      ]
      const { rows } = await db.query(`
        INSERT INTO admin_invitations
          (email, first_name, last_name, invited_role, token_hash,
           invited_by_user_id, invited_by_email, expires_at)
        VALUES ($1, $2, $3, 'admin', $4, $5, $6, $7)
        RETURNING id::text AS id, email, first_name, last_name, invited_role,
                  invited_by_user_id::text AS invited_by_user_id,
                  invited_by_email, accepted_user_id::text AS accepted_user_id,
                  expires_at, accepted_at, revoked_at, created_at
      `, values)
      return rows[0] ?? null
    },

    async findAdminInvitationByTokenHash(tokenHash, { queryable, forUpdate = false, now } = {}) {
      const db = forUpdate
        ? getTransactionQueryable(queryable, pool, 'Locking an Admin invitation')
        : getQueryable(queryable, pool)
      validateInvitationTokenHash(tokenHash)
      if (now !== undefined) validateInvitationTimestamp(now, 'Invitation lookup time')

      const values = [tokenHash]
      const usableOnly = now !== undefined
      if (usableOnly) values.push(now)
      const usabilityFilter = usableOnly
        ? ' AND accepted_at IS NULL AND revoked_at IS NULL AND expires_at > $2'
        : ''
      const lock = forUpdate ? ' FOR UPDATE' : ''
      const { rows } = await db.query(`
        SELECT id::text AS id, email, first_name, last_name, invited_role,
               invited_by_user_id::text AS invited_by_user_id, invited_by_email,
               accepted_user_id::text AS accepted_user_id, expires_at,
               accepted_at, revoked_at, created_at
          FROM admin_invitations
         WHERE token_hash = $1${usabilityFilter}
         LIMIT 1${lock}
      `, values)
      return rows[0] ?? null
    },

    async acceptAdminInvitation(invitationId, acceptedUserId, acceptedAt = new Date(), { queryable } = {}) {
      const db = getTransactionQueryable(queryable, pool, 'Accepting an Admin invitation')
      const values = [
        normalizeDatabaseId(invitationId, 'Admin invitation ID'),
        normalizeDatabaseId(acceptedUserId, 'Accepted user ID'),
        acceptedAt,
      ]
      validateInvitationTimestamp(acceptedAt, 'Invitation acceptance time')
      const { rows } = await db.query(`
        UPDATE admin_invitations
           SET accepted_user_id = $2,
               accepted_at = $3
         WHERE id = $1
           AND accepted_at IS NULL
           AND revoked_at IS NULL
           AND expires_at > $3
        RETURNING id::text AS id, email, first_name, last_name, invited_role,
                  invited_by_user_id::text AS invited_by_user_id,
                  invited_by_email, accepted_user_id::text AS accepted_user_id,
                  expires_at, accepted_at, revoked_at, created_at
      `, values)
      return rows[0] ?? null
    },

    async revokeAdminInvitation(invitationId, revokedAt = new Date(), { queryable } = {}) {
      const db = getQueryable(queryable, pool)
      const values = [
        normalizeDatabaseId(invitationId, 'Admin invitation ID'),
        revokedAt,
      ]
      validateInvitationTimestamp(revokedAt, 'Invitation revocation time')
      const { rows } = await db.query(`
        UPDATE admin_invitations
           SET revoked_at = GREATEST($2::timestamptz, created_at)
         WHERE id = $1
           AND accepted_at IS NULL
           AND revoked_at IS NULL
        RETURNING id::text AS id, email, first_name, last_name, invited_role,
                  invited_by_user_id::text AS invited_by_user_id,
                  invited_by_email, accepted_user_id::text AS accepted_user_id,
                  expires_at, accepted_at, revoked_at, created_at
      `, values)
      return rows[0] ?? null
    },

    async expirePendingAdminInvitations(email, expiredAt = new Date(), { queryable } = {}) {
      const db = getTransactionQueryable(queryable, pool, 'Resolving expired Admin invitations')
      const values = [normalizeEmail(email), expiredAt]
      validateInvitationTimestamp(expiredAt, 'Invitation expiry resolution time')
      const { rows } = await db.query(`
        UPDATE admin_invitations
           SET revoked_at = GREATEST($2::timestamptz, created_at)
         WHERE lower(email) = $1
           AND accepted_at IS NULL
           AND revoked_at IS NULL
           AND expires_at <= $2
        RETURNING id::text AS id
      `, values)
      return rows.map((row) => row.id)
    },

    async insertDoctorInvitation({
      email,
      firstName,
      lastName,
      phone = null,
      tokenHash,
      invitedByUserId,
      invitedByEmail,
      expiresAt,
    }, { queryable } = {}) {
      const db = getTransactionQueryable(queryable, pool, 'Creating a Doctor invitation')
      const normalizedEmail = normalizeEmail(email)
      const normalizedInvitedByEmail = normalizeEmail(invitedByEmail)
      if (typeof firstName !== 'string' || !firstName.trim()) {
        throw new TypeError('Doctor invitation first name is required.')
      }
      if (typeof lastName !== 'string' || !lastName.trim()) {
        throw new TypeError('Doctor invitation last name is required.')
      }
      if (phone !== null && (typeof phone !== 'string' || !phone.trim())) {
        throw new TypeError('Doctor invitation phone must be a non-empty string or null.')
      }
      validateInvitationTokenHash(tokenHash, 'Doctor invitation token hash')
      const normalizedInvitedByUserId = normalizeDatabaseId(invitedByUserId, 'Inviter user ID')
      validateInvitationTimestamp(expiresAt, 'Doctor invitation expiry')

      const { rows } = await db.query(`
        INSERT INTO doctor_invitations
          (email, first_name, last_name, phone, token_hash,
           invited_by_user_id, invited_by_email, expires_at)
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
        RETURNING id::text AS id, email, first_name, last_name, phone,
                  invited_by_user_id::text AS invited_by_user_id,
                  invited_by_email, expires_at, accepted_at, revoked_at, created_at
      `, [
        normalizedEmail,
        firstName.trim(),
        lastName.trim(),
        phone?.trim() ?? null,
        tokenHash,
        normalizedInvitedByUserId,
        normalizedInvitedByEmail,
        expiresAt,
      ])
      return rows[0] ?? null
    },

    async findDoctorInvitationByTokenHash(tokenHash, { queryable, forUpdate = false } = {}) {
      const db = forUpdate
        ? getTransactionQueryable(queryable, pool, 'Locking a Doctor invitation')
        : getQueryable(queryable, pool)
      validateInvitationTokenHash(tokenHash, 'Doctor invitation token hash')
      const lock = forUpdate ? ' FOR UPDATE' : ''
      const { rows } = await db.query(`
        SELECT id::text AS id, email, first_name, last_name, phone, created_at, expires_at,
               accepted_user_id::text AS accepted_user_id, accepted_at, revoked_at
          FROM doctor_invitations
         WHERE token_hash = $1
         LIMIT 1${lock}
      `, [tokenHash])
      return rows[0] ?? null
    },

    async acceptDoctorInvitation(invitationId, acceptedUserId, acceptedAt = new Date(), { queryable } = {}) {
      const db = getTransactionQueryable(queryable, pool, 'Accepting a Doctor invitation')
      const values = [
        normalizeDatabaseId(invitationId, 'Doctor invitation ID'),
        normalizeDatabaseId(acceptedUserId, 'Accepted user ID'),
        acceptedAt,
      ]
      validateInvitationTimestamp(acceptedAt, 'Doctor invitation acceptance time')
      const { rows } = await db.query(`
        UPDATE doctor_invitations
           SET accepted_user_id = $2,
               accepted_at = $3
         WHERE id = $1
           AND accepted_at IS NULL
           AND accepted_user_id IS NULL
           AND revoked_at IS NULL
           AND expires_at > $3
        RETURNING id::text AS id, email, accepted_user_id::text AS accepted_user_id,
                  expires_at, accepted_at, revoked_at, created_at
      `, values)
      return rows[0] ?? null
    },

    async findPendingDoctorInvitationByEmail(email, now, { queryable } = {}) {
      const db = getQueryable(queryable, pool)
      const normalizedEmail = normalizeEmail(email)
      validateInvitationTimestamp(now, 'Doctor invitation lookup time')
      const { rows } = await db.query(`
        SELECT id::text AS id, email, first_name, last_name, phone
          FROM doctor_invitations
         WHERE email = $1
           AND accepted_at IS NULL
           AND revoked_at IS NULL
           AND expires_at > $2
         LIMIT 1
      `, [normalizedEmail, now])
      return rows[0] ?? null
    },

    async listDoctorInvitations(limit = DOCTOR_INVITATION_LIST_LIMIT, { queryable } = {}) {
      if (!Number.isSafeInteger(limit) || limit < 1 || limit > DOCTOR_INVITATION_LIST_LIMIT) {
        throw new TypeError('Doctor invitation list size is invalid.')
      }
      const db = getQueryable(queryable, pool)
      const { rows } = await db.query(`
        SELECT id::text AS id, email, first_name, last_name, phone,
               invited_by_user_id::text AS invited_by_user_id, invited_by_email,
               expires_at, accepted_at, revoked_at, created_at
          FROM doctor_invitations
         ORDER BY created_at DESC, id DESC
         LIMIT $1
      `, [limit])
      return rows
    },

    async expirePendingDoctorInvitations(email, expiredAt = new Date(), { queryable } = {}) {
      const db = getTransactionQueryable(queryable, pool, 'Resolving expired Doctor invitations')
      const values = [normalizeEmail(email), expiredAt]
      validateInvitationTimestamp(expiredAt, 'Doctor invitation expiry resolution time')
      const { rows } = await db.query(`
        UPDATE doctor_invitations
           SET revoked_at = GREATEST($2::timestamptz, created_at)
         WHERE email = $1
           AND accepted_at IS NULL
           AND revoked_at IS NULL
           AND expires_at <= $2
        RETURNING id::text AS id
      `, values)
      return rows.map(row => row.id)
    },

    async revokeDoctorInvitation(invitationId, revokedAt = new Date(), { queryable } = {}) {
      const db = getTransactionQueryable(queryable, pool, 'Revoking a Doctor invitation')
      const values = [
        normalizeDatabaseId(invitationId, 'Doctor invitation ID'),
        revokedAt,
      ]
      validateInvitationTimestamp(revokedAt, 'Doctor invitation revocation time')
      const { rows } = await db.query(`
        UPDATE doctor_invitations
           SET revoked_at = GREATEST($2::timestamptz, created_at)
         WHERE id = $1
           AND accepted_at IS NULL
           AND revoked_at IS NULL
        RETURNING id::text AS id
      `, values)
      return rows[0] ?? null
    },

    async insertPatientProfile({ userId, dateOfBirth = null, gender = null, address = null }, { queryable } = {}) {
      const db = getQueryable(queryable, pool)
      const values = [normalizeDatabaseId(userId, 'User ID'), dateOfBirth, gender, address]
      const { rows } = await db.query(`
        INSERT INTO patient_profiles (user_id, date_of_birth, gender, address)
        VALUES ($1, $2, $3, $4)
        RETURNING id::text AS id, user_id::text AS user_id, date_of_birth, gender, address
      `, values)
      return rows[0]
    },

    async insertDoctorProfile({ userId, approvalStatus = 'pending' }, { queryable } = {}) {
      const db = getQueryable(queryable, pool)
      if (approvalStatus !== 'pending') {
        throw new TypeError('New Doctor profiles must start pending approval.')
      }
      const values = [normalizeDatabaseId(userId, 'User ID'), approvalStatus]
      const { rows } = await db.query(`
        INSERT INTO doctor_profiles (user_id, approval_status)
        VALUES ($1, $2)
        RETURNING id::text AS id, user_id::text AS user_id,
                  approval_status, directory_status
      `, values)
      return rows[0] ?? null
    },

    async setEmailVerifiedAt(userId, verifiedAt, { queryable } = {}) {
      const db = getQueryable(queryable, pool)
      if (!(verifiedAt instanceof Date) || !Number.isFinite(verifiedAt.getTime())) {
        throw new TypeError('Email verification time must be a valid Date.')
      }
      const values = [normalizeDatabaseId(userId, 'User ID'), verifiedAt]
      const { rows } = await db.query(`
        UPDATE users
           SET email_verified_at = $2,
               updated_at = now()
         WHERE id = $1
        RETURNING id::text AS id, email_verified_at
      `, values)
      return rows[0] ?? null
    },

    async updatePasswordHash(userId, passwordHash, { queryable } = {}) {
      const db = getQueryable(queryable, pool)
      if (typeof passwordHash !== 'string' || !passwordHash) throw new TypeError('Password hash is required.')
      const values = [normalizeDatabaseId(userId, 'User ID'), passwordHash]
      const { rows } = await db.query(`
        UPDATE users
           SET password_hash = $2,
               password_changed_at = now(),
               updated_at = now()
         WHERE id = $1
        RETURNING id::text AS id, password_changed_at
      `, values)
      return rows[0] ?? null
    },

    async consumeActivePasswordResets(userId, consumedAt = new Date(), { queryable } = {}) {
      const db = getQueryable(queryable, pool)
      if (!(consumedAt instanceof Date) || !Number.isFinite(consumedAt.getTime())) {
        throw new TypeError('Password-reset consumption time must be a valid Date.')
      }
      const values = [normalizeDatabaseId(userId, 'User ID'), consumedAt]
      const { rows } = await db.query(`
        UPDATE auth_password_resets
           SET consumed_at = $2
         WHERE user_id = $1
           AND consumed_at IS NULL
        RETURNING id::text AS id
      `, values)
      return rows.map((row) => row.id)
    },

    async insertPasswordReset({ userId, tokenHash, expiresAt }, { queryable } = {}) {
      const db = getQueryable(queryable, pool)
      if (typeof tokenHash !== 'string' || !/^[a-f0-9]{64}$/.test(tokenHash)) {
        throw new TypeError('Password-reset token hash must be a SHA-256 hex digest.')
      }
      if (!(expiresAt instanceof Date) || !Number.isFinite(expiresAt.getTime())) {
        throw new TypeError('Password-reset expiry must be a valid Date.')
      }
      const values = [normalizeDatabaseId(userId, 'User ID'), tokenHash, expiresAt]
      const { rows } = await db.query(`
        INSERT INTO auth_password_resets (user_id, token_hash, expires_at)
        VALUES ($1, $2, $3)
        RETURNING id::text AS id, user_id::text AS user_id, expires_at,
                  consumed_at, created_at
      `, values)
      return rows[0]
    },

    async findPasswordResetByTokenHash(tokenHash, { queryable, forUpdate = false } = {}) {
      const db = getQueryable(queryable, pool)
      if (typeof tokenHash !== 'string' || !/^[a-f0-9]{64}$/.test(tokenHash)) {
        throw new TypeError('Password-reset token hash must be a SHA-256 hex digest.')
      }
      const lock = forUpdate ? ' FOR UPDATE OF r' : ''
      const { rows } = await db.query(`
        SELECT r.id::text AS id, r.user_id::text AS user_id, r.token_hash,
               r.expires_at, r.consumed_at, r.created_at,
               u.role, u.status, u.email_verified_at
          FROM auth_password_resets AS r
          JOIN users AS u ON u.id = r.user_id
         WHERE r.token_hash = $1${lock}
      `, [tokenHash])
      return rows[0] ?? null
    },

    async consumePasswordReset(resetId, consumedAt = new Date(), { queryable } = {}) {
      const db = getQueryable(queryable, pool)
      if (!(consumedAt instanceof Date) || !Number.isFinite(consumedAt.getTime())) {
        throw new TypeError('Password-reset consumption time must be a valid Date.')
      }
      const values = [normalizeDatabaseId(resetId, 'Password-reset ID'), consumedAt]
      const { rows } = await db.query(`
        UPDATE auth_password_resets
           SET consumed_at = $2
         WHERE id = $1
           AND consumed_at IS NULL
           AND expires_at > $2
        RETURNING id::text AS id, consumed_at
      `, values)
      return rows[0] ?? null
    },

    async insertVerificationCode({ userId, purpose, channel, destination, codeHmac, hmacKeyVersion, challengeHash = null, expiresAt }, { queryable } = {}) {
      const db = getQueryable(queryable, pool)
      assertEmailOnlyCode(purpose, channel, challengeHash)
      if (!Buffer.isBuffer(codeHmac) || codeHmac.length !== 32) {
        throw new TypeError('Verification code digest must be a 32-byte Buffer.')
      }
      if (!Number.isInteger(hmacKeyVersion) || hmacKeyVersion < 1 || hmacKeyVersion > 2_147_483_647) {
        throw new TypeError('HMAC key version is invalid.')
      }
      if (!(expiresAt instanceof Date) || !Number.isFinite(expiresAt.getTime())) {
        throw new TypeError('Verification code expiry must be a valid Date.')
      }
      const normalizedDestination = normalizeEmail(destination)
      const values = [
        normalizeDatabaseId(userId, 'User ID'), purpose, channel, normalizedDestination,
        codeHmac, hmacKeyVersion, challengeHash, expiresAt,
      ]
      const { rows } = await db.query(`
        INSERT INTO auth_verification_codes
          (user_id, purpose, channel, destination, code_hmac, hmac_key_version,
           challenge_hash, expires_at)
        VALUES ($1, $2, $3, $4, $5, $6, $7, $8)
        RETURNING id::text AS id, user_id::text AS user_id, purpose, channel,
                  destination, hmac_key_version, challenge_hash, expires_at,
                  consumed_at, attempts
      `, values)
      return rows[0]
    },

    async findVerificationCodes({ userId, purpose, destination, challengeHash = null }, { queryable, forUpdate = false } = {}) {
      const db = getQueryable(queryable, pool)
      assertEmailOnlyCode(purpose, 'email', challengeHash)
      const values = [normalizeDatabaseId(userId, 'User ID'), purpose, normalizeEmail(destination), challengeHash]
      const lock = forUpdate ? ' FOR UPDATE' : ''
      const { rows } = await db.query(`
        SELECT id::text AS id, user_id::text AS user_id, purpose, channel,
               destination, code_hmac, hmac_key_version, challenge_hash,
               attempts, expires_at, consumed_at, created_at
          FROM auth_verification_codes
         WHERE user_id = $1
           AND purpose = $2
           AND channel = 'email'
           AND destination = $3
           AND challenge_hash IS NOT DISTINCT FROM $4
         ORDER BY created_at DESC, id DESC${lock}
      `, values)
      return rows
    },

    async incrementVerificationCodeAttempts(codeId, { queryable } = {}) {
      const db = getQueryable(queryable, pool)
      const values = [normalizeDatabaseId(codeId, 'Verification code ID')]
      const { rows } = await db.query(`
        UPDATE auth_verification_codes
           SET attempts = attempts + 1
         WHERE id = $1
           AND consumed_at IS NULL
        RETURNING id::text AS id, attempts
      `, values)
      return rows[0] ?? null
    },

    async findAdminTwoFactorChallenge(challengeHash, { queryable, forUpdate = false } = {}) {
      const db = getQueryable(queryable, pool)
      if (typeof challengeHash !== 'string' || !/^[a-f0-9]{64}$/.test(challengeHash)) {
        throw new TypeError('Admin 2FA challenge hash must be a SHA-256 hex digest.')
      }
      const lock = forUpdate ? ' FOR UPDATE OF c, u' : ''
      const { rows } = await db.query(`
        SELECT c.id::text AS id, c.user_id::text AS user_id, c.purpose, c.channel,
               c.destination, c.code_hmac, c.hmac_key_version, c.challenge_hash,
               c.attempts, c.expires_at, c.consumed_at, c.created_at,
               u.email, u.first_name, u.last_name, u.role, u.status,
               u.email_verified_at
          FROM auth_verification_codes AS c
          JOIN users AS u ON u.id = c.user_id
         WHERE c.challenge_hash = $1
           AND c.purpose = 'admin_login_2fa'
         LIMIT 1${lock}
      `, [challengeHash])
      return rows[0] ?? null
    },

    async consumeAdminTwoFactorChallenges(userId, consumedAt = new Date(), { queryable } = {}) {
      const db = getQueryable(queryable, pool)
      if (!(consumedAt instanceof Date) || !Number.isFinite(consumedAt.getTime())) {
        throw new TypeError('Admin 2FA consumption time must be a valid Date.')
      }
      const values = [normalizeDatabaseId(userId, 'User ID'), consumedAt]
      const { rows } = await db.query(`
        UPDATE auth_verification_codes
           SET consumed_at = GREATEST($2::timestamptz, created_at)
         WHERE user_id = $1
           AND purpose = 'admin_login_2fa'
           AND consumed_at IS NULL
        RETURNING id::text AS id
      `, values)
      return rows.map((row) => row.id)
    },

    async consumeVerificationCode(codeId, consumedAt = new Date(), { queryable } = {}) {
      const db = getQueryable(queryable, pool)
      if (!(consumedAt instanceof Date) || !Number.isFinite(consumedAt.getTime())) {
        throw new TypeError('Verification consumption time must be a valid Date.')
      }
      const values = [normalizeDatabaseId(codeId, 'Verification code ID'), consumedAt]
      const { rows } = await db.query(`
        UPDATE auth_verification_codes
           SET consumed_at = $2
         WHERE id = $1
           AND consumed_at IS NULL
        RETURNING id::text AS id, consumed_at
      `, values)
      return rows[0] ?? null
    },

    async insertSession({ userId, tokenHash, csrfTokenHash, twoFactorAt = null, expiresAt }, { queryable } = {}) {
      const db = getQueryable(queryable, pool)
      if (typeof tokenHash !== 'string' || !tokenHash) throw new TypeError('Session token hash is required.')
      if (typeof csrfTokenHash !== 'string' || !csrfTokenHash) throw new TypeError('CSRF token hash is required.')
      if (!(expiresAt instanceof Date) || !Number.isFinite(expiresAt.getTime())) throw new TypeError('Session expiry must be a valid Date.')
      if (twoFactorAt !== null && (!(twoFactorAt instanceof Date) || !Number.isFinite(twoFactorAt.getTime()))) {
        throw new TypeError('Two-factor completion time must be a valid Date or null.')
      }
      const values = [normalizeDatabaseId(userId, 'User ID'), tokenHash, csrfTokenHash, twoFactorAt, expiresAt]
      const { rows } = await db.query(`
        INSERT INTO auth_sessions (user_id, token_hash, csrf_token_hash, two_factor_at, expires_at)
        VALUES ($1, $2, $3, $4, $5)
        RETURNING id::text AS id, user_id::text AS user_id, two_factor_at,
                  expires_at, revoked_at, created_at
      `, values)
      return rows[0]
    },

    async findSessionByTokenHash(tokenHash, { queryable, forUpdate = false } = {}) {
      const db = getQueryable(queryable, pool)
      if (typeof tokenHash !== 'string' || !tokenHash) throw new TypeError('Session token hash is required.')
      const lock = forUpdate ? ' FOR UPDATE OF s' : ''
      const { rows } = await db.query(`
        SELECT s.id::text AS id, s.user_id::text AS user_id, s.csrf_token_hash,
               s.two_factor_at, s.expires_at, s.revoked_at, s.created_at,
               u.email, u.first_name, u.last_name, u.role, u.status,
               u.email_verified_at
          FROM auth_sessions AS s
          JOIN users AS u ON u.id = s.user_id
         WHERE s.token_hash = $1${lock}
      `, [tokenHash])
      return rows[0] ?? null
    },

    async revokeSession(sessionId, revokedAt = new Date(), { queryable } = {}) {
      const db = getQueryable(queryable, pool)
      if (!(revokedAt instanceof Date) || !Number.isFinite(revokedAt.getTime())) {
        throw new TypeError('Session revocation time must be a valid Date.')
      }
      const values = [normalizeDatabaseId(sessionId, 'Session ID'), revokedAt]
      const { rows } = await db.query(`
        UPDATE auth_sessions
           SET revoked_at = GREATEST($2::timestamptz, created_at)
         WHERE id = $1
           AND revoked_at IS NULL
        RETURNING id::text AS id, revoked_at
      `, values)
      return rows[0] ?? null
    },

    async revokeUserSessions(userId, revokedAt = new Date(), { queryable } = {}) {
      const db = getQueryable(queryable, pool)
      if (!(revokedAt instanceof Date) || !Number.isFinite(revokedAt.getTime())) {
        throw new TypeError('Session revocation time must be a valid Date.')
      }
      const values = [normalizeDatabaseId(userId, 'User ID'), revokedAt]
      const { rows } = await db.query(`
        UPDATE auth_sessions
           SET revoked_at = GREATEST($2::timestamptz, created_at)
         WHERE user_id = $1
           AND revoked_at IS NULL
        RETURNING id::text AS id
      `, values)
      return rows.map((row) => row.id)
    },

    async insertAuditEvent({ userId = null, eventType, success, ip = null, metadata = {} }, { queryable } = {}) {
      const db = getQueryable(queryable, pool)
      if (typeof eventType !== 'string' || !eventType.trim()) throw new TypeError('Audit event type is required.')
      if (typeof success !== 'boolean') throw new TypeError('Audit success flag must be boolean.')
      if (ip !== null && typeof ip !== 'string') throw new TypeError('Audit IP must be a string or null.')
      if (!metadata || typeof metadata !== 'object' || Array.isArray(metadata)) throw new TypeError('Audit metadata must be an object.')
      const values = [
        userId === null ? null : normalizeDatabaseId(userId, 'User ID'),
        eventType,
        success,
        ip,
        metadata,
      ]
      const { rows } = await db.query(`
        INSERT INTO auth_audit_log (user_id, event_type, success, ip, metadata)
        VALUES ($1, $2, $3, $4, $5)
        RETURNING id::text AS id, user_id::text AS user_id, event_type,
                  success, ip, metadata, created_at
      `, values)
      return rows[0]
    },
  })
}
