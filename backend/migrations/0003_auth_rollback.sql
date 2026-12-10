-- =============================================================================
-- Carepoint - rollback for migration 0003 (authentication schema)
-- =============================================================================
-- WHAT THIS DOES, IN PLAIN LANGUAGE:
--   This script DROPS the authentication objects created by migration 0003:
--     * auth_sessions
--     * auth_verification_codes
--     * auth_password_resets
--     * auth_totp_recovery_codes
--     * auth_audit_log
--     * doctor_invitations
--   It also drops the authentication columns and check constraints that 0003
--   added to `users`:
--     * email_verified_at
--     * phone_verified_at
--     * password_changed_at
--     * totp_secret_encrypted
--     * totp_enabled_at
--     * totp_last_used_step
--
--   Finally, it removes the `0003_auth` row from `schema_migrations`.
--
--   Existing rows and columns from migrations 0001 and 0002 are NOT modified or
--   deleted. The existing `users` rows, profiles, specialties, schedules, and
--   appointments remain. However, the authentication state added by 0003 is
--   destroyed.
--
--   THIS IS PERMANENT DATA LOSS FOR AUTHENTICATION STATE:
--     * every active login session is deleted;
--     * every pending email/phone/2FA code and its HMAC is deleted;
--     * every password-reset record is deleted;
--     * every TOTP recovery code is deleted;
--     * every authentication/security audit event is deleted;
--     * every doctor invitation is deleted;
--     * every user's email-verification and phone-verification timestamps are
--       deleted;
--     * every stored encrypted TOTP secret and TOTP replay marker is deleted;
--     * every password-change timestamp is deleted.
--
--   If you have not taken a backup, that authentication state is gone. Take a
--   backup before running this, for example:
--
--     pg_dump -U postgres -d carepoint -Fc -f carepoint-before-auth-rollback.dump
--
-- HOW TO RUN (use the application role, against the carepoint database):
--   psql -U carepoint_app -d carepoint -f backend/migrations/0003_auth_rollback.sql
--
--   (The file contains its own BEGIN/COMMIT, so it runs as a single transaction.
--   If the guard below blocks it, or any preflight/drop fails, nothing is
--   dropped.)
--
-- SAFETY MEASURES:
--   1. A GUARD refuses to run if any migration other than 0001, 0002, and 0003
--      is recorded as applied. That prevents this rollback from removing objects
--      a later migration depends on.
--   2. A GUARD refuses to run unless 0003_auth is recorded as applied.
--   3. A PREFLIGHT verifies that every expected 0003 table, key column, user
--      column, and user constraint is present with the expected type. It also
--      verifies that doctor_invitations.invited_by_email is NOT NULL and that
--      invited_by_user_id still carries its ON DELETE SET NULL foreign key to
--      users(id). It refuses to drop anything if an object is missing or does
--      not look like the 0003 object.
--   4. No `IF EXISTS` is used on DROP/ALTER statements. A missing object fails
--      clearly instead of being silently ignored. No `DROP ... CASCADE` is used.
--   5. The forward migration is fail-closed: it refuses to run if any target
--      object already exists, and it writes its schema_migrations row only after
--      all objects were created. Therefore, under normal migration operation, a
--      0003_auth ledger row means these objects were created by 0003.
--
-- LIMITATIONS OF THE GUARDS:
--   * They only know about migrations recorded in `schema_migrations`. Objects
--     created by hand outside that ledger are invisible to the later-migration
--     guard.
--   * The shape check covers key columns and the 0003 user constraints, not every
--     attribute of every object. It is a safety check, not a full schema diff.
--   * If a DBA manually replaced an object while preserving its key column
--     names/types, the shape check may not detect that. Review the objects
--     before running a rollback on a manually altered database.
--   * It cannot protect data. If the preflight passes, the authentication state
--     is still deleted; that is the purpose of this rollback.
--   * If `schema_migrations` itself is missing, the guard query fails and the
--     whole transaction rolls back, which is the safe outcome.
-- =============================================================================

BEGIN;

-- -----------------------------------------------------------------------------
-- 0. Fail-closed preflight.
--
--   All checks run before the first DROP. If anything is later than 0003, 0003
--   is not recorded, or the expected 0003 objects are missing/mismatched, the
--   transaction aborts without deleting anything.
-- -----------------------------------------------------------------------------
DO $$
DECLARE
  later_migrations          text;
  migration_applied         boolean;
  missing_tables            text;
  mismatched_table_columns  text;
  missing_user_columns      text;
  missing_constraints       text;
  missing_invitation_guards text;
BEGIN
  SELECT string_agg(name, ', ' ORDER BY name)
    INTO later_migrations
    FROM schema_migrations
   WHERE name NOT IN (
     '0001_initial_schema',
     '0002_seed_specialties',
     '0003_auth'
   );

  IF later_migrations IS NOT NULL THEN
    RAISE EXCEPTION
      'Rollback 0003 refused: later migrations are recorded as applied (%). '
      'Removing the authentication tables now could remove objects those '
      'migrations depend on. Roll those migrations back first, or review them '
      'before forcing this rollback.',
      later_migrations
      USING HINT = 'To inspect what is applied: SELECT name FROM schema_migrations ORDER BY name;';
  END IF;

  SELECT EXISTS (
           SELECT 1
             FROM schema_migrations
            WHERE name = '0003_auth'
         )
    INTO migration_applied;

  IF NOT migration_applied THEN
    RAISE EXCEPTION
      'Rollback 0003 refused: migration 0003_auth is not recorded as applied in schema_migrations, so there is no authentication schema to remove. Nothing was changed.'
      USING HINT = 'To inspect what is applied: SELECT name FROM schema_migrations ORDER BY name;';
  END IF;

  SELECT string_agg(expected.table_name, ', ' ORDER BY expected.table_name)
    INTO missing_tables
    FROM (VALUES
      ('auth_sessions'),
      ('auth_verification_codes'),
      ('auth_password_resets'),
      ('auth_totp_recovery_codes'),
      ('auth_audit_log'),
      ('doctor_invitations')
    ) AS expected(table_name)
   WHERE to_regclass(expected.table_name) IS NULL;

  IF missing_tables IS NOT NULL THEN
    RAISE EXCEPTION
      'Rollback 0003 refused: expected table(s) are missing: %. The database is not in the state 0003 created. Nothing was dropped.',
      missing_tables
      USING HINT = 'Inspect the schema and restore/repair it deliberately before retrying this rollback.';
  END IF;

  SELECT string_agg(
           expected.table_name || '.' || expected.column_name,
           ', '
           ORDER BY expected.table_name, expected.column_name
         )
    INTO mismatched_table_columns
    FROM (VALUES
      ('auth_sessions',            'token_hash',       'text'),
      ('auth_verification_codes',  'code_hmac',        'bytea'),
      ('auth_verification_codes',  'hmac_key_version', 'integer'),
      ('auth_password_resets',     'token_hash',       'text'),
      ('auth_totp_recovery_codes', 'code_hmac',        'bytea'),
      ('auth_totp_recovery_codes', 'hmac_key_version', 'integer'),
      ('auth_audit_log',           'event_type',       'text'),
      ('doctor_invitations',       'token_hash',       'text'),
      ('doctor_invitations',       'email',            'text'),
      ('doctor_invitations',       'accepted_at',      'timestamp with time zone'),
      ('doctor_invitations',       'accepted_user_id', 'bigint'),
      ('doctor_invitations',       'invited_by_email', 'text')
    ) AS expected(table_name, column_name, data_type)
   WHERE NOT EXISTS (
           SELECT 1
             FROM pg_attribute AS a
            WHERE a.attrelid = to_regclass(expected.table_name)
              AND a.attnum > 0
              AND NOT a.attisdropped
              AND a.attname = expected.column_name
              AND format_type(a.atttypid, a.atttypmod) = expected.data_type
         );

  IF mismatched_table_columns IS NOT NULL THEN
    RAISE EXCEPTION
      'Rollback 0003 refused: these expected key columns are missing or have a different type: %. Refusing to drop objects that may not have been created by 0003. Nothing was dropped.',
      mismatched_table_columns
      USING HINT = 'Inspect the objects. Do not force this rollback merely to remove a name collision.';
  END IF;

  SELECT string_agg(expected.column_name, ', ' ORDER BY expected.column_name)
    INTO missing_user_columns
    FROM (VALUES
      ('email_verified_at',     'timestamp with time zone'),
      ('phone_verified_at',     'timestamp with time zone'),
      ('password_changed_at',   'timestamp with time zone'),
      ('totp_secret_encrypted', 'text'),
      ('totp_enabled_at',       'timestamp with time zone'),
      ('totp_last_used_step',   'bigint')
    ) AS expected(column_name, data_type)
   WHERE NOT EXISTS (
           SELECT 1
             FROM pg_attribute AS a
            WHERE a.attrelid = 'users'::regclass
              AND a.attnum > 0
              AND NOT a.attisdropped
              AND a.attname = expected.column_name
              AND format_type(a.atttypid, a.atttypmod) = expected.data_type
         );

  IF missing_user_columns IS NOT NULL THEN
    RAISE EXCEPTION
      'Rollback 0003 refused: users column(s) expected from 0003 are missing or have a different type: %. Nothing was dropped.',
      missing_user_columns
      USING HINT = 'Inspect the users table. Do not force this rollback merely to remove a name collision.';
  END IF;

  SELECT string_agg(expected.conname, ', ' ORDER BY expected.conname)
    INTO missing_constraints
    FROM (VALUES
      ('users_phone_verified_requires_phone'),
      ('users_totp_secret_not_blank'),
      ('users_totp_enabled_requires_secret'),
      ('users_totp_last_used_step_non_negative'),
      ('users_totp_step_requires_secret')
    ) AS expected(conname)
   WHERE NOT EXISTS (
           SELECT 1
             FROM pg_constraint AS con
            WHERE con.conrelid = 'users'::regclass
              AND con.conname = expected.conname
         );

  IF missing_constraints IS NOT NULL THEN
    RAISE EXCEPTION
      'Rollback 0003 refused: users constraint(s) expected from 0003 are missing: %. Nothing was dropped.',
      missing_constraints
      USING HINT = 'Inspect the users table. Do not force this rollback merely to remove a name collision.';
  END IF;

  -- Invitation guards: the inviter snapshot must be mandatory, and the inviter
  -- link must still be the approved soft link. If either changed, this rollback
  -- refuses before dropping anything.
  SELECT string_agg(problems.problem, ', ' ORDER BY problems.problem)
    INTO missing_invitation_guards
    FROM (
           SELECT 'doctor_invitations.invited_by_email is not NOT NULL' AS problem
            WHERE NOT EXISTS (
                    SELECT 1
                      FROM pg_attribute AS a
                     WHERE a.attrelid = 'doctor_invitations'::regclass
                       AND a.attnum > 0
                       AND NOT a.attisdropped
                       AND a.attname = 'invited_by_email'
                       AND a.attnotnull
                  )
           UNION ALL
           SELECT 'doctor_invitations.invited_by_user_id is not a foreign key to users(id) with ON DELETE SET NULL' AS problem
            WHERE NOT EXISTS (
                    SELECT 1
                      FROM pg_constraint AS con
                     WHERE con.conrelid = 'doctor_invitations'::regclass
                       AND con.contype = 'f'
                       AND con.confrelid = 'users'::regclass
                       AND con.confdeltype = 'n'
                       AND con.conkey = ARRAY(
                             SELECT a.attnum
                               FROM pg_attribute AS a
                              WHERE a.attrelid = 'doctor_invitations'::regclass
                                AND a.attnum > 0
                                AND NOT a.attisdropped
                                AND a.attname = 'invited_by_user_id'
                           )
                       AND con.confkey = ARRAY(
                             SELECT a.attnum
                               FROM pg_attribute AS a
                              WHERE a.attrelid = 'users'::regclass
                                AND a.attnum > 0
                                AND NOT a.attisdropped
                                AND a.attname = 'id'
                           )
                  )
         ) AS problems(problem);

  IF missing_invitation_guards IS NOT NULL THEN
    RAISE EXCEPTION
      'Rollback 0003 refused: invitation guard(s) expected from 0003 are missing or have changed: %. Nothing was dropped.',
      missing_invitation_guards
      USING HINT = 'Inspect doctor_invitations. Do not force this rollback merely to remove a name collision.';
  END IF;
END
$$;

-- -----------------------------------------------------------------------------
-- 1. Drop the tables created by migration 0003. These are children of `users`,
--    and no new table references another new table, so any order within this set
--    is sufficient. No IF EXISTS: the preflight above has already established
--    that every table exists. No CASCADE: an unexpected dependency aborts and
--    rolls back the whole transaction.
-- -----------------------------------------------------------------------------
DROP TABLE auth_totp_recovery_codes;
DROP TABLE auth_password_resets;
DROP TABLE auth_verification_codes;
DROP TABLE auth_audit_log;
DROP TABLE auth_sessions;
DROP TABLE doctor_invitations;

-- -----------------------------------------------------------------------------
-- 2. Drop the named constraints first, then the columns they depend on. The
--    preflight above has already established that each constraint and column is
--    present. No IF EXISTS and no CASCADE.
-- -----------------------------------------------------------------------------
ALTER TABLE users DROP CONSTRAINT users_phone_verified_requires_phone;
ALTER TABLE users DROP CONSTRAINT users_totp_secret_not_blank;
ALTER TABLE users DROP CONSTRAINT users_totp_enabled_requires_secret;
ALTER TABLE users DROP CONSTRAINT users_totp_last_used_step_non_negative;
ALTER TABLE users DROP CONSTRAINT users_totp_step_requires_secret;

ALTER TABLE users
  DROP COLUMN totp_last_used_step,
  DROP COLUMN totp_enabled_at,
  DROP COLUMN totp_secret_encrypted,
  DROP COLUMN phone_verified_at,
  DROP COLUMN email_verified_at,
  DROP COLUMN password_changed_at;

-- -----------------------------------------------------------------------------
-- 3. Remove this migration's ledger row, so the ledger reflects that migration
--    0003 is no longer applied. This is the last statement in the transaction.
-- -----------------------------------------------------------------------------
DELETE FROM schema_migrations WHERE name = '0003_auth';

COMMIT;
