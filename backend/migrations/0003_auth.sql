-- =============================================================================
-- Carepoint - authentication schema (migration 0003)
-- =============================================================================
-- WHAT THIS DOES, IN PLAIN LANGUAGE:
--   Adds the database structures needed for real authentication:
--     * server-side login sessions;
--     * email and phone verification codes;
--     * password-reset records created only after an OTP is verified;
--     * admin email-code login challenges;
--     * optional authenticator-app (TOTP) two-factor authentication for
--       patients and doctors, including one-time recovery codes;
--     * authentication/security audit events;
--     * administrator-managed doctor invitations.
--
--   It does NOT create an administrator account, a password, a session, or any
--   production secret. The initial Super Admin must be created separately by a
--   controlled bootstrap process after this migration is applied.
--
-- HOW TO RUN THIS MIGRATION:
--   Use the application role, carepoint_app, against the carepoint database:
--
--     psql -U carepoint_app -d carepoint -f backend/migrations/0003_auth.sql
--
--   (The file contains its own BEGIN/COMMIT, so the whole file runs as a single
--   transaction. If any statement fails, every change is undone and the database
--   is left untouched.)
--
-- PREREQUISITE:
--   Migration 0001 must already be applied, and 0002 is expected to be applied
--   as part of the normal project sequence. This migration itself depends on the
--   existing `users` and `schema_migrations` tables.
--
-- FAIL-CLOSED PREFLIGHT (IMPORTANT):
--   This migration deliberately uses no `CREATE ... IF NOT EXISTS` and no
--   `ADD COLUMN IF NOT EXISTS`. Before changing anything it refuses to run if:
--     * 0003_auth is already recorded in schema_migrations;
--     * any target column already exists on users;
--     * any target table or index name already exists; or
--     * any target constraint name already exists on users.
--
--   This prevents migration 0003 from silently adopting an incompatible object
--   that existed before it ran. It also means a 0003 ledger row is written only
--   after every 0003 object was created by this migration. This migration is
--   intentionally single-run; use the rollback before re-applying it.
--
--   If a conflict is reported, inspect the object first. A leftover from a
--   failed/manual 0003 attempt may need to be removed deliberately; do not drop
--   unrelated objects merely to force this migration through.
--
-- SCOPE AND DELIBERATE EXCLUSIONS:
--   * Login identifiers are email + password only. Phone is collected for a
--     patient account, but is not a login ID or a password-recovery channel.
--   * Public registration is patient-only. Doctor accounts are created through
--     the `doctor_invitations` flow below. No public admin registration exists.
--   * The existing `admin` role is the Super Admin. No `super_admin` role is
--     introduced.
--   * Admin login requires an email-code challenge on every login. The schema
--     records the challenge and the completed two-factor time; application
--     authorization must enforce both.
--   * Patients and doctors may optionally enroll an authenticator app (TOTP).
--   * Password recovery is email-only. Phone verification does not enable
--     phone-based password recovery.
--   * Sessions are server-side and are referenced by an HttpOnly cookie. Only
--     hashes of session tokens and CSRF tokens are stored here.
--   * Password changes must NOT revoke other active sessions. There is
--     deliberately no trigger or foreign-key action that does that. Password
--     resets must not revoke other active sessions either.
--   * This migration deliberately does NOT add automatic account lockout after
--     failed logins, failed-login counters, or "locked_until" columns.
--   * This migration deliberately does NOT add active-session listing or
--     session/device management fields or endpoints. Sessions have no IP address
--     or user-agent columns.
--   * This migration deliberately does NOT bake in a session-length policy. The
--     application supplies `expires_at` from approved configuration.
--   * This migration does NOT add payment, consultation-fee, salary, financial,
--     doctor-certificate, or doctor-verification columns or tables.
--
-- PASSWORD POLICY (application-enforced; not a database constraint):
--   The database stores only password hashes, so it cannot validate plaintext
--   password strength. The backend must enforce the approved policy for every
--   password creation and replacement flow:
--     * minimum 8 characters (never silently raised to 12);
--     * at least one uppercase letter, one lowercase letter, one number, and
--       one special character;
--     * reject common, easily guessed, and known weak passwords;
--     * use Argon2id with a unique per-user salt;
--     * apply the same validator to registration, doctor-invitation acceptance,
--       password changes, password resets, and the initial admin bootstrap;
--     * never store, log, or place plaintext passwords in audit metadata.
--
--   Password changes and password resets must not revoke other sessions.
--
-- OTP STORAGE (application-enforced):
--   `auth_verification_codes` stores a 32-byte HMAC-SHA-256 digest in
--   `code_hmac`, never a plaintext OTP. The application must derive it using a
--   server-side secret:
--
--     Secret name: AUTH_OTP_HMAC_SECRET
--     Requirement: at least 32 cryptographically random bytes, supplied by the
--                  deployment secret store. It must never be stored in the
--                  database, committed to source control, or written to logs.
--
--   The HMAC message must be canonical and must bind the OTP to its context.
--   Recommended UTF-8, NUL-separated fields (NUL is forbidden in each field):
--
--     hmac_key_version \0 user_id \0 purpose \0 channel \0 destination \0
--     expires_at_epoch_seconds \0 otp
--
--   expires_at_epoch_seconds is floor(extract(epoch from expires_at)) taken
--   from the value stored in the row. To make that deterministic:
--     * auth_verification_codes stores expires_at at whole-second precision,
--       enforced by auth_verification_codes_expiry_whole_seconds below;
--     * the application MUST insert an already-truncated expiry, then derive
--       the epoch from that same truncated value or from the stored row;
--     * the application MUST NOT derive the epoch from a higher-precision
--       in-memory timestamp (for example a driver Date carrying milliseconds).
--   Without this rule, a value within one millisecond of a second boundary can
--   hash to a different epoch at issuance and at verification, rejecting a
--   valid code.
--
--   `hmac_key_version` selects the secret from the application keyring so the
--   secret can be rotated without invalidating stored rows. Verification must
--   use a constant-time comparison. For email destinations, the application
--   must use the same normalized address (`lower(btrim(email))`) when sending
--   and when computing/verifying the HMAC. The OTP itself is short and numeric
--   (for example, 6 digits; the exact length remains application configuration).
--   HMAC with a server secret prevents an offline attacker who obtains the
--   database from recovering a short OTP by brute force. Expiry and attempt
--   limits are still enforced by the application.
--
-- TOTP RECOVERY CODE STORAGE (application-enforced):
--   `auth_totp_recovery_codes` stores the same kind of keyed digest as the OTP
--   table, never a code or an unkeyed hash:
--
--     Secret name: AUTH_OTP_HMAC_SECRET (the same keyring as OTPs)
--     Digest:      HMAC-SHA-256, 32 bytes, stored in code_hmac
--     Message:     hmac_key_version \0 user_id \0 'totp_recovery_code' \0 code
--
--   `hmac_key_version` selects the secret from the application keyring so
--   recovery codes survive a secret rotation. Because recovery codes have no
--   expiry column, a rotated key version must remain in the keyring until every
--   outstanding code has been used or reissued.
--
--   Code entropy: at least 10 characters from a 32-symbol unambiguous alphabet
--   (for example Crockford Base32, about 50 bits), generated with a CSPRNG and
--   displayed once. Keyed storage is what makes 50 bits sufficient: an attacker
--   who obtains the database cannot test candidates without the server secret.
--   Online guessing must be rate-limited by the application; the database does
--   not cap attempts.
--
--   An unkeyed hash (for example plain SHA-256) is NOT acceptable at this
--   entropy, and Argon2id is not used here because salted hashes cannot be
--   looked up by digest and would break the single-probe verification path.
--   Verification should use a constant-time comparison.
--
-- FULL-NAME REGISTRATION MAPPING (documentation only; no frontend change):
--   The existing patient registration UI submits a `fullName` field. The
--   backend should split that value into the existing `users.first_name` and
--   `users.last_name` columns (for example, at the first whitespace boundary),
--   then insert the Argon2id password hash into `users.password_hash`. This
--   migration does not alter that flow or the frontend.
--
-- DOCTOR INVITATION DESIGN:
--   `doctor_invitations` deliberately does NOT create a `users` row at invite
--   time. This avoids the existing `users.password_hash NOT NULL` and
--   `length(password_hash) >= 60` requirements. When the invited doctor accepts,
--   the backend must create the `users` row and `doctor_profiles` row in the
--   same transaction as the real Argon2id password hash. No placeholder password
--   is used and no password is generated or exposed by the invitation.
--
--   Invitation email normalization is enforced by the database:
--     * the application MUST trim leading/trailing whitespace and lower-case
--       the address before inserting it;
--     * the stored `email` must equal `lower(btrim(email))`;
--     * the same normalized address must be used when the doctor account is
--       created;
--     * the pending-invitation unique index is on the normalized `email`.
--
--   The invitation acceptance state is all-or-nothing:
--     * accepted_at and accepted_user_id are both NULL while pending/revoked;
--     * both are populated together on acceptance;
--     * accepted_user_id uses ON DELETE RESTRICT so deleting a doctor cannot
--       violate the paired state.
--
--   The inviter link is softer than the accepted-user link:
--     * invited_by_user_id becomes NULL when the inviting administrator is
--       deleted (ON DELETE SET NULL);
--     * invited_by_email snapshots the inviter's normalized address at invite
--       time, so the invitation remains explainable without the users row;
--     * accepted_user_id keeps ON DELETE RESTRICT, so the acceptance pair is
--       still guaranteed.
--
-- ROLLBACK:
--   Use backend/migrations/0003_auth_rollback.sql. It verifies that the objects
--   look like the ones created here, then drops ONLY the objects added by 0003
--   and removes this migration's ledger row. It does not touch migration 0001
--   or 0002 data.
-- =============================================================================

BEGIN;

-- -----------------------------------------------------------------------------
-- 0. Fail-closed preflight.
--
--   No DDL below uses IF NOT EXISTS. This block makes collisions explicit
--   before anything is changed. All of these checks and the DDL that follows
--   run in the same transaction.
-- -----------------------------------------------------------------------------
DO $$
DECLARE
  conflicting_columns     text;
  conflicting_tables      text;
  conflicting_indexes     text;
  conflicting_constraints text;
BEGIN
  IF to_regclass('users') IS NULL THEN
    RAISE EXCEPTION
      'Migration 0003 refused: required table "users" does not exist. Apply migration 0001 first.';
  END IF;

  IF to_regclass('schema_migrations') IS NULL THEN
    RAISE EXCEPTION
      'Migration 0003 refused: required table "schema_migrations" does not exist. Apply migration 0001 first.';
  END IF;

  IF EXISTS (
    SELECT 1
      FROM schema_migrations
     WHERE name = '0003_auth'
  ) THEN
    RAISE EXCEPTION
      'Migration 0003 refused: 0003_auth is already recorded in schema_migrations. This migration is intentionally single-run; do not re-run it.'
      USING HINT = 'To inspect what is applied: SELECT name FROM schema_migrations ORDER BY name;';
  END IF;

  SELECT string_agg(a.attname, ', ' ORDER BY a.attname)
    INTO conflicting_columns
    FROM pg_attribute AS a
   WHERE a.attrelid = 'users'::regclass
     AND a.attnum > 0
     AND NOT a.attisdropped
     AND a.attname IN (
       'email_verified_at',
       'phone_verified_at',
       'password_changed_at',
       'totp_secret_encrypted',
       'totp_enabled_at',
       'totp_last_used_step'
     );

  IF conflicting_columns IS NOT NULL THEN
    RAISE EXCEPTION
      'Migration 0003 refused: users already has column(s) that this migration expects to create: %. This migration will not adopt or alter pre-existing columns.',
      conflicting_columns
      USING HINT = 'Inspect the existing column(s). If they are leftovers from a failed/manual 0003 attempt, remove them deliberately before retrying.';
  END IF;

  SELECT string_agg(expected.obj_name, ', ' ORDER BY expected.obj_name)
    INTO conflicting_tables
    FROM (VALUES
      ('auth_sessions'),
      ('auth_verification_codes'),
      ('auth_password_resets'),
      ('auth_totp_recovery_codes'),
      ('auth_audit_log'),
      ('doctor_invitations')
    ) AS expected(obj_name)
   WHERE to_regclass(expected.obj_name) IS NOT NULL;

  IF conflicting_tables IS NOT NULL THEN
    RAISE EXCEPTION
      'Migration 0003 refused: object(s) with names that this migration expects to create already exist: %. This migration will not adopt or alter pre-existing objects.',
      conflicting_tables
      USING HINT = 'Inspect each object. If it is a leftover from a failed/manual 0003 attempt, remove it deliberately before retrying.';
  END IF;

  SELECT string_agg(expected.index_name, ', ' ORDER BY expected.index_name)
    INTO conflicting_indexes
    FROM (VALUES
      ('auth_sessions_user_idx'),
      ('auth_sessions_active_expiry_idx'),
      ('auth_verification_codes_lookup_idx'),
      ('auth_verification_codes_active_expiry_idx'),
      ('auth_password_resets_user_idx'),
      ('auth_password_resets_active_expiry_idx'),
      ('auth_totp_recovery_codes_active_idx'),
      ('auth_audit_log_user_time_idx'),
      ('auth_audit_log_event_time_idx'),
      ('doctor_invitations_pending_email_key'),
      ('doctor_invitations_inviter_idx'),
      ('doctor_invitations_pending_expiry_idx'),
      -- Unique-constraint indexes created by the table definitions below.
      ('auth_sessions_token_hash_key'),
      ('auth_verification_codes_challenge_hash_key'),
      ('auth_password_resets_token_hash_key'),
      ('auth_totp_recovery_codes_code_hmac_key'),
      ('doctor_invitations_token_hash_key'),
      ('doctor_invitations_accepted_user_id_key')
    ) AS expected(index_name)
   WHERE to_regclass(expected.index_name) IS NOT NULL;

  IF conflicting_indexes IS NOT NULL THEN
    RAISE EXCEPTION
      'Migration 0003 refused: index name(s) that this migration expects to create already exist: %. This migration will not adopt or alter pre-existing indexes.',
      conflicting_indexes
      USING HINT = 'Inspect the existing index(es). If they are leftovers from a failed/manual 0003 attempt, remove them deliberately before retrying.';
  END IF;

  SELECT string_agg(con.conname, ', ' ORDER BY con.conname)
    INTO conflicting_constraints
    FROM pg_constraint AS con
   WHERE con.conrelid = 'users'::regclass
     AND con.conname IN (
       'users_phone_verified_requires_phone',
       'users_totp_secret_not_blank',
       'users_totp_enabled_requires_secret',
       'users_totp_last_used_step_non_negative',
       'users_totp_step_requires_secret'
     );

  IF conflicting_constraints IS NOT NULL THEN
    RAISE EXCEPTION
      'Migration 0003 refused: constraint name(s) that this migration expects to create already exist on users: %. This migration will not adopt or alter pre-existing constraints.',
      conflicting_constraints
      USING HINT = 'Inspect the existing constraint(s). If they are leftovers from a failed/manual 0003 attempt, remove them deliberately before retrying.';
  END IF;
END
$$;

-- -----------------------------------------------------------------------------
-- 1. Additional authentication state on the existing users table.
--
--   email_verified_at / phone_verified_at
--     Proof that the address/number was verified. Password recovery uses email
--     only; phone verification does not enable phone-based recovery.
--
--   password_changed_at
--     Informational timestamp for audit. It does NOT revoke sessions.
--
--   totp_secret_encrypted / totp_enabled_at / totp_last_used_step
--     Optional authenticator-app support for patients and doctors. The secret
--     must be encrypted by the application before storage. `totp_last_used_step`
--     stores the accepted TOTP time-step so a code cannot be replayed.
--
--   The existing users.phone uniqueness index is raw-text, not normalized. This
--   migration does not change it. Application code must normalize phone numbers
--   consistently when storing, matching, and verifying them.
-- -----------------------------------------------------------------------------
ALTER TABLE users
  ADD COLUMN email_verified_at     TIMESTAMPTZ,
  ADD COLUMN phone_verified_at     TIMESTAMPTZ,
  ADD COLUMN password_changed_at   TIMESTAMPTZ,
  ADD COLUMN totp_secret_encrypted TEXT,
  ADD COLUMN totp_enabled_at       TIMESTAMPTZ,
  ADD COLUMN totp_last_used_step   BIGINT;

ALTER TABLE users
  ADD CONSTRAINT users_phone_verified_requires_phone
  CHECK (
    phone_verified_at IS NULL
    OR (phone IS NOT NULL AND length(btrim(phone)) > 0)
  );

ALTER TABLE users
  ADD CONSTRAINT users_totp_secret_not_blank
  CHECK (
    totp_secret_encrypted IS NULL
    OR length(btrim(totp_secret_encrypted)) > 0
  );

ALTER TABLE users
  ADD CONSTRAINT users_totp_enabled_requires_secret
  CHECK (
    totp_enabled_at IS NULL
    OR totp_secret_encrypted IS NOT NULL
  );

ALTER TABLE users
  ADD CONSTRAINT users_totp_last_used_step_non_negative
  CHECK (
    totp_last_used_step IS NULL
    OR totp_last_used_step >= 0
  );

ALTER TABLE users
  ADD CONSTRAINT users_totp_step_requires_secret
  CHECK (
    totp_last_used_step IS NULL
    OR totp_secret_encrypted IS NOT NULL
  );

-- -----------------------------------------------------------------------------
-- 2. auth_sessions - server-side login sessions.
--
--   A successful login creates one row. The browser receives an opaque session
--   token in a Secure, HttpOnly, SameSite cookie. Only hashes of the session
--   token and the CSRF token belong in these columns.
--
--   two_factor_at:
--     Set when the session has completed the required second factor. Admin
--     sessions MUST have this set; sessions for users without optional TOTP may
--     leave it NULL. Application authorization checks this for admins.
--
--   No IP address, user agent, last-seen timestamp, or session-listing support is
--   included here. `expires_at` is required, but the actual lifetime policy is
--   an application/configuration decision.
-- -----------------------------------------------------------------------------
CREATE TABLE auth_sessions (
  id              BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id         BIGINT      NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash      TEXT        NOT NULL UNIQUE,
  csrf_token_hash TEXT        NOT NULL,
  two_factor_at   TIMESTAMPTZ,
  expires_at      TIMESTAMPTZ NOT NULL,
  revoked_at      TIMESTAMPTZ,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),

  CONSTRAINT auth_sessions_token_hash_not_blank
    CHECK (length(btrim(token_hash)) > 0),
  CONSTRAINT auth_sessions_csrf_hash_not_blank
    CHECK (length(btrim(csrf_token_hash)) > 0),
  CONSTRAINT auth_sessions_expiry_after_creation
    CHECK (expires_at > created_at),
  CONSTRAINT auth_sessions_two_factor_after_creation
    CHECK (two_factor_at IS NULL OR two_factor_at >= created_at),
  CONSTRAINT auth_sessions_revoked_after_creation
    CHECK (revoked_at IS NULL OR revoked_at >= created_at)
);

CREATE INDEX auth_sessions_user_idx
  ON auth_sessions (user_id);
CREATE INDEX auth_sessions_active_expiry_idx
  ON auth_sessions (expires_at) WHERE revoked_at IS NULL;

-- -----------------------------------------------------------------------------
-- 3. auth_verification_codes - short-lived email/phone OTPs.
--
--   Purpose values:
--     email_verification  - prove ownership of a registered email address
--     phone_verification  - prove ownership of a registered phone number
--     password_reset      - OTP step before creating a reset record
--     admin_login_2fa     - email code required on every admin login
--
--   channel is 'email' or 'phone'. Email verification and password-reset codes
--   use 'email'; phone verification uses 'phone'; Admin login 2FA uses 'email'.
--
--   code_hmac:
--     A 32-byte HMAC-SHA-256 digest of the numeric OTP and its context. The raw
--     OTP must never be stored. See the OTP STORAGE section at the top of this
--     file for the required AUTH_OTP_HMAC_SECRET and canonical HMAC message.
--
--   hmac_key_version:
--     Selects the server-side HMAC secret from the application keyring, allowing
--     secret rotation without invalidating existing rows. Must be positive.
--
--   challenge_hash:
--     Required for admin_login_2fa. It binds the emailed code to the specific
--     login challenge returned to the browser. It is NULL for other purposes.
--     This is a random high-entropy challenge token hash, not the OTP.
--
--   attempts:
--     Per-code counter for bad guesses. The application enforces a maximum. This
--     is not an account lockout and does not lock the user account.
--
--   Codes are single-use via consumed_at. The application must invalidate older
--   unconsumed codes for the same user/purpose when issuing a new one and must
--   reject expired codes.
-- -----------------------------------------------------------------------------
CREATE TABLE auth_verification_codes (
  id               BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id          BIGINT      NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  purpose          TEXT        NOT NULL,
  channel          TEXT        NOT NULL,
  destination      TEXT        NOT NULL,
  code_hmac        BYTEA       NOT NULL,
  hmac_key_version INTEGER     NOT NULL,
  challenge_hash   TEXT        UNIQUE,
  attempts         INTEGER     NOT NULL DEFAULT 0,
  expires_at       TIMESTAMPTZ NOT NULL,
  consumed_at      TIMESTAMPTZ,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),

  CONSTRAINT auth_verification_codes_purpose_valid
    CHECK (purpose IN (
      'email_verification',
      'phone_verification',
      'password_reset',
      'admin_login_2fa'
    )),
  CONSTRAINT auth_verification_codes_channel_valid
    CHECK (channel IN ('email', 'phone')),
  CONSTRAINT auth_verification_codes_channel_matches_purpose
    CHECK (
      (purpose = 'email_verification' AND channel = 'email')
      OR (purpose = 'phone_verification' AND channel = 'phone')
      OR (purpose = 'admin_login_2fa' AND channel = 'email')
      OR (purpose = 'password_reset' AND channel = 'email')
    ),
  CONSTRAINT auth_verification_codes_destination_not_blank
    CHECK (length(btrim(destination)) > 0),
  -- Email destinations must match the normalization the HMAC contract and the
  -- per-destination rate limit both assume. Mirrors
  -- doctor_invitations_email_normalized. Phone normalization is deliberately
  -- NOT fixed here; that policy is still undecided.
  CONSTRAINT auth_verification_codes_email_destination_normalized
    CHECK (channel <> 'email' OR destination = lower(btrim(destination))),
  CONSTRAINT auth_verification_codes_code_hmac_length
    CHECK (octet_length(code_hmac) = 32),
  CONSTRAINT auth_verification_codes_hmac_key_version_positive
    CHECK (hmac_key_version > 0),
  CONSTRAINT auth_verification_codes_challenge_not_blank
    CHECK (challenge_hash IS NULL OR length(btrim(challenge_hash)) > 0),
  CONSTRAINT auth_verification_codes_challenge_only_for_admin
    CHECK ((purpose = 'admin_login_2fa') = (challenge_hash IS NOT NULL)),
  CONSTRAINT auth_verification_codes_attempts_non_negative
    CHECK (attempts >= 0),
  CONSTRAINT auth_verification_codes_expiry_after_creation
    CHECK (expires_at > created_at),
  -- The OTP HMAC binds whole-second expiry. Enforce that here so the value the
  -- application hashes can always be reproduced from the stored row.
  -- (date_trunc on timestamptz is STABLE, hence the explicit UTC round-trip.)
  CONSTRAINT auth_verification_codes_expiry_whole_seconds
    CHECK (
      expires_at = (
        date_trunc('second', expires_at AT TIME ZONE 'UTC')
        AT TIME ZONE 'UTC'
      )
    ),
  CONSTRAINT auth_verification_codes_consumed_after_creation
    CHECK (consumed_at IS NULL OR consumed_at >= created_at)
);

CREATE INDEX auth_verification_codes_lookup_idx
  ON auth_verification_codes (user_id, purpose, created_at DESC);
CREATE INDEX auth_verification_codes_active_expiry_idx
  ON auth_verification_codes (expires_at) WHERE consumed_at IS NULL;

-- -----------------------------------------------------------------------------
-- 4. auth_password_resets - one-time reset records created only AFTER the OTP
--    step has succeeded.
--
--   The verification code itself lives in auth_verification_codes with
--   purpose = 'password_reset'. After the OTP is accepted, the backend creates a
--   row here and returns the raw reset token to the browser. Only token_hash is
--   stored. The token is single-use and has its own expiry; the application
--   supplies that expiry from approved configuration.
--
--   Completing a password reset must NOT revoke other active sessions.
-- -----------------------------------------------------------------------------
CREATE TABLE auth_password_resets (
  id          BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id     BIGINT      NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  token_hash  TEXT        NOT NULL UNIQUE,
  expires_at  TIMESTAMPTZ NOT NULL,
  consumed_at TIMESTAMPTZ,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),

  CONSTRAINT auth_password_resets_token_hash_not_blank
    CHECK (length(btrim(token_hash)) > 0),
  CONSTRAINT auth_password_resets_expiry_after_creation
    CHECK (expires_at > created_at),
  CONSTRAINT auth_password_resets_consumed_after_creation
    CHECK (consumed_at IS NULL OR consumed_at >= created_at)
);

CREATE INDEX auth_password_resets_user_idx
  ON auth_password_resets (user_id, created_at DESC);
CREATE INDEX auth_password_resets_active_expiry_idx
  ON auth_password_resets (expires_at) WHERE consumed_at IS NULL;

-- -----------------------------------------------------------------------------
-- 5. auth_totp_recovery_codes - optional one-time recovery codes for users who
--    enroll an authenticator app.
--
--   Only keyed digests are stored, never a code or an unkeyed hash. The scheme
--   is the same one used for OTPs:
--
--     Secret name: AUTH_OTP_HMAC_SECRET (see OTP STORAGE above)
--     Digest:      HMAC-SHA-256, 32 bytes, stored in code_hmac
--     Message:     hmac_key_version \0 user_id \0 'totp_recovery_code' \0 code
--
--   hmac_key_version selects the secret from the application keyring, exactly
--   as in auth_verification_codes, so codes survive a secret rotation. Because
--   recovery codes have no expiry column, a rotated key version must remain in
--   the keyring until every outstanding code has been used or reissued.
--
--   Code entropy: at least 10 characters from a 32-symbol unambiguous alphabet
--   (for example Crockford Base32, about 50 bits), generated with a CSPRNG and
--   displayed once. Keyed storage is what makes 50 bits sufficient: an attacker
--   holding the database cannot test candidates without the server secret.
--   Online guessing must be rate-limited by the application; the database does
--   not cap attempts.
--
--   Comparing an unkeyed hash (for example plain SHA-256) is NOT acceptable at
--   this entropy, and Argon2id is not used here because salted hashes cannot be
--   looked up by digest and would break the single-probe verification path.
--
--   Each code is single-use via used_at. This table supports recovery from a
--   lost authenticator device; it is not a session/device-management feature.
-- -----------------------------------------------------------------------------
CREATE TABLE auth_totp_recovery_codes (
  id               BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id          BIGINT      NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  code_hmac        BYTEA       NOT NULL UNIQUE,
  hmac_key_version INTEGER     NOT NULL,
  used_at          TIMESTAMPTZ,
  created_at       TIMESTAMPTZ NOT NULL DEFAULT now(),

  CONSTRAINT auth_totp_recovery_codes_hmac_length
    CHECK (octet_length(code_hmac) = 32),
  CONSTRAINT auth_totp_recovery_codes_hmac_key_version_positive
    CHECK (hmac_key_version > 0),
  CONSTRAINT auth_totp_recovery_codes_used_after_creation
    CHECK (used_at IS NULL OR used_at >= created_at)
);

CREATE INDEX auth_totp_recovery_codes_active_idx
  ON auth_totp_recovery_codes (user_id) WHERE used_at IS NULL;

-- -----------------------------------------------------------------------------
-- 6. auth_audit_log - security event trail.
--
--   user_id is the affected or acting user when known; it is NULL for events
--   such as a failed login for an unknown email address. For administrator
--   actions, the application should record the administrator as user_id and put
--   the target identity in metadata.
--
--   metadata must never contain plaintext passwords, OTPs, password hashes,
--   session tokens, reset tokens, TOTP secrets, or recovery codes. Store only
--   non-secret context such as the event reason, target email, or request ID.
-- -----------------------------------------------------------------------------
CREATE TABLE auth_audit_log (
  id         BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id    BIGINT      REFERENCES users(id) ON DELETE SET NULL,
  event_type TEXT        NOT NULL,
  success    BOOLEAN     NOT NULL,
  ip         TEXT,
  metadata   JSONB       NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),

  CONSTRAINT auth_audit_log_event_type_not_blank
    CHECK (length(btrim(event_type)) > 0),
  CONSTRAINT auth_audit_log_ip_not_blank
    CHECK (ip IS NULL OR length(btrim(ip)) > 0)
);

CREATE INDEX auth_audit_log_user_time_idx
  ON auth_audit_log (user_id, created_at DESC);
CREATE INDEX auth_audit_log_event_time_idx
  ON auth_audit_log (event_type, created_at DESC);

-- -----------------------------------------------------------------------------
-- 7. doctor_invitations - administrator-managed doctor account provisioning.
--
--   IMPORTANT: this table deliberately does NOT contain a password hash and does
--   NOT create a users row at invitation time. The existing users.password_hash
--   is NOT NULL and has a length >= 60 check. On acceptance, the backend must
--   create the users row and doctor_profiles row in the same transaction as the
--   real Argon2id password hash. No placeholder password is used and no password
--   is generated or exposed by the invitation.
--
--   The invited person supplies their own password when accepting. The admin
--   supplies identity fields only. Specialty/profile assignment remains part of
--   the existing doctor-profile workflow and is not added here.
--
--   EMAIL NORMALIZATION:
--     The application must store `lower(btrim(email))`. The check constraint
--     below rejects a non-normalized value. The same normalized address must be
--     used when creating the doctor account. The pending-invitation unique index
--     is on the normalized email, so one pending invitation exists per address.
--
--   ACCEPTANCE PAIR:
--     accepted_at and accepted_user_id are either both NULL or both populated.
--     accepted_user_id uses ON DELETE RESTRICT so deleting a doctor cannot leave
--     accepted_at populated with a NULL accepted_user_id.
--
--   INVITER IDENTITY:
--     invited_by_user_id is nullable and ON DELETE SET NULL. invited_by_email
--     snapshots the inviter's normalized address at invite time, so deleting an
--     administrator never destroys the invitation history.
--
--   Only one pending invitation per email address is allowed. The application
--   must mark an expired invitation as revoked before issuing a replacement for
--   the same email, because PostgreSQL partial indexes cannot use now().
-- -----------------------------------------------------------------------------
CREATE TABLE doctor_invitations (
  id                  BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  email               TEXT        NOT NULL,
  first_name          TEXT        NOT NULL,
  last_name           TEXT        NOT NULL,
  phone               TEXT,
  token_hash          TEXT        NOT NULL UNIQUE,
  -- The inviter may later be removed. Keep the historical identity in
  -- invited_by_email so the invitation stays explainable without the user row.
  invited_by_user_id  BIGINT      REFERENCES users(id) ON DELETE SET NULL,
  invited_by_email    TEXT        NOT NULL,
  accepted_user_id    BIGINT      UNIQUE REFERENCES users(id) ON DELETE RESTRICT,
  expires_at          TIMESTAMPTZ NOT NULL,
  accepted_at         TIMESTAMPTZ,
  revoked_at          TIMESTAMPTZ,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),

  CONSTRAINT doctor_invitations_email_not_blank
    CHECK (length(btrim(email)) > 0),
  CONSTRAINT doctor_invitations_email_normalized
    CHECK (email = lower(btrim(email))),
  CONSTRAINT doctor_invitations_invited_by_email_not_blank
    CHECK (length(btrim(invited_by_email)) > 0),
  CONSTRAINT doctor_invitations_invited_by_email_normalized
    CHECK (invited_by_email = lower(btrim(invited_by_email))),
  CONSTRAINT doctor_invitations_first_name_not_blank
    CHECK (length(btrim(first_name)) > 0),
  CONSTRAINT doctor_invitations_last_name_not_blank
    CHECK (length(btrim(last_name)) > 0),
  CONSTRAINT doctor_invitations_phone_not_blank
    CHECK (phone IS NULL OR length(btrim(phone)) > 0),
  CONSTRAINT doctor_invitations_token_hash_not_blank
    CHECK (length(btrim(token_hash)) > 0),
  CONSTRAINT doctor_invitations_expiry_after_creation
    CHECK (expires_at > created_at),
  CONSTRAINT doctor_invitations_accepted_after_creation
    CHECK (accepted_at IS NULL OR accepted_at >= created_at),
  CONSTRAINT doctor_invitations_revoked_after_creation
    CHECK (revoked_at IS NULL OR revoked_at >= created_at),
  CONSTRAINT doctor_invitations_not_accepted_and_revoked
    CHECK (accepted_at IS NULL OR revoked_at IS NULL),
  CONSTRAINT doctor_invitations_accepted_pair
    CHECK (
      (accepted_at IS NULL AND accepted_user_id IS NULL)
      OR (accepted_at IS NOT NULL AND accepted_user_id IS NOT NULL)
    )
);

CREATE UNIQUE INDEX doctor_invitations_pending_email_key
  ON doctor_invitations (email)
  WHERE accepted_at IS NULL AND revoked_at IS NULL;
CREATE INDEX doctor_invitations_inviter_idx
  ON doctor_invitations (invited_by_user_id);
CREATE INDEX doctor_invitations_pending_expiry_idx
  ON doctor_invitations (expires_at)
  WHERE accepted_at IS NULL AND revoked_at IS NULL;

-- -----------------------------------------------------------------------------
-- Record that this migration was applied. The preflight above guarantees that
-- this row is absent and that every object was created by this migration.
-- -----------------------------------------------------------------------------
INSERT INTO schema_migrations (name) VALUES ('0003_auth');

COMMIT;
