-- =============================================================================
-- Carepoint - rollback for migration 0004
-- =============================================================================
-- WHAT THIS DOES
--   Removes every object introduced by 0004 and restores the 0003 shape.
--
-- SAFETY
--   * refuses to run if 0004 is not recorded;
--   * refuses to run if a later migration is recorded;
--   * verifies schema_migrations.name and schema_migrations.applied_at exist
--     before using applied_at;
--   * verifies schema_migrations.name is the primary key;
--   * verifies every expected 0004 relation, column, constraint, index,
--     function, trigger and composite foreign key before dropping anything;
--   * refuses if 0004 contains meaningful data: super_admin users, deleted or
--     anonymized users, administrator invitations, deletion requests, doctor
--     change requests, changed doctor approval state, or administrator
--     accounts created after 0004;
--   * does not use cascading deletes.
--
-- WHAT IT DOES NOT DO
--   It never touches 0003 objects, existing appointments, patient profiles,
--   doctor profiles beyond the 0004 columns, or the 0004 ledger until last.
--
-- HOW TO RUN
--   psql -U carepoint_app -d carepoint ^
--     -f backend/migrations/0004_auth_roles_and_account_management_rollback.sql
--
--   The file owns its transaction. Do not use psql -1.
-- =============================================================================

BEGIN;

-- -----------------------------------------------------------------------------
-- 0. Verify the ledger shape before referencing applied_at.
-- -----------------------------------------------------------------------------
DO $$
BEGIN
  IF to_regclass('schema_migrations') IS NULL THEN
    RAISE EXCEPTION
      '0004 rollback: schema_migrations is missing';
  END IF;

  IF NOT (EXISTS (
    SELECT 1
      FROM pg_attribute AS a
     WHERE a.attrelid = 'schema_migrations'::regclass
       AND a.attname = 'name'
       AND a.attnum > 0
       AND NOT a.attisdropped
       AND a.attnotnull
       AND format_type(a.atttypid, a.atttypmod) = 'text'
  )) THEN
    RAISE EXCEPTION
      '0004 rollback: schema_migrations.name must be NOT NULL text';
  END IF;

  IF NOT (EXISTS (
    SELECT 1
      FROM pg_attribute AS a
     WHERE a.attrelid = 'schema_migrations'::regclass
       AND a.attname = 'applied_at'
       AND a.attnum > 0
       AND NOT a.attisdropped
       AND a.attnotnull
       AND format_type(a.atttypid, a.atttypmod) = 'timestamp with time zone'
  )) THEN
    RAISE EXCEPTION
      '0004 rollback: schema_migrations.applied_at must be NOT NULL timestamptz';
  END IF;

  IF NOT (EXISTS (
    SELECT 1
      FROM pg_constraint AS c
     WHERE c.conrelid = 'schema_migrations'::regclass
       AND c.contype = 'p'
       AND c.conkey = ARRAY[
         (SELECT a.attnum
            FROM pg_attribute AS a
           WHERE a.attrelid = 'schema_migrations'::regclass
             AND a.attname = 'name')
       ]
  )) THEN
    RAISE EXCEPTION
      '0004 rollback: schema_migrations.name must be the primary key';
  END IF;
END;
$$;

-- -----------------------------------------------------------------------------
-- 1. Ledger guards
-- -----------------------------------------------------------------------------
DO $$
DECLARE
  later_migrations text;
  migration_present boolean;
BEGIN
  SELECT string_agg(name, ', ' ORDER BY name)
    INTO later_migrations
    FROM schema_migrations
   WHERE name NOT IN (
     '0001_initial_schema',
     '0002_seed_specialties',
     '0003_auth',
     '0004_auth_roles_and_account_management'
   );

  IF later_migrations IS NOT NULL THEN
    RAISE EXCEPTION
      '0004 rollback refused: later migration(s) recorded: %',
      later_migrations;
  END IF;

  SELECT EXISTS (
    SELECT 1
      FROM schema_migrations
     WHERE name = '0004_auth_roles_and_account_management'
  )
    INTO migration_present;

  IF NOT migration_present THEN
    RAISE EXCEPTION
      '0004 rollback refused: 0004 is not recorded';
  END IF;
END;
$$;

-- -----------------------------------------------------------------------------
-- 2. Verify the complete 0004 shape and refuse to destroy meaningful data.
-- -----------------------------------------------------------------------------
DO $$
DECLARE
  applied_at_value  timestamptz;
  missing_relations text;
  mismatched_columns text;
  missing_constraints text;
  missing_indexes   text;
  missing_routines  text;
  missing_triggers  text;
  bad_fks           text;
  meaningful_data   text;
BEGIN
  SELECT applied_at
    INTO applied_at_value
    FROM schema_migrations
   WHERE name = '0004_auth_roles_and_account_management';

  IF applied_at_value IS NULL THEN
    RAISE EXCEPTION
      '0004 rollback refused: 0004 ledger row has no applied_at';
  END IF;

  SELECT string_agg(expected.relation_name, ', ' ORDER BY expected.relation_name)
    INTO missing_relations
    FROM (VALUES
      ('admin_invitations'),
      ('doctor_profile_change_requests'),
      ('doctor_profile_change_specialties'),
      ('account_deletion_requests'),
      ('bookable_doctors')
    ) AS expected(relation_name)
   WHERE to_regclass(expected.relation_name) IS NULL;

  IF missing_relations IS NOT NULL THEN
    RAISE EXCEPTION
      '0004 rollback refused: expected relation(s) missing: %',
      missing_relations;
  END IF;

  IF NOT (EXISTS (
    SELECT 1
      FROM pg_class AS c
     WHERE c.oid = 'bookable_doctors'::regclass
       AND c.relkind = 'v'
  )) THEN
    RAISE EXCEPTION
      '0004 rollback refused: bookable_doctors is not a view';
  END IF;

  SELECT string_agg(expected.table_name || '.' || expected.column_name ||
                    ' (' || expected.expected_type || ')',
                    ', ' ORDER BY expected.table_name, expected.column_name)
    INTO mismatched_columns
    FROM (VALUES
      ('users', 'anonymized_at', 'timestamp with time zone'),
      ('doctor_profiles', 'approval_status', 'text'),
      ('doctor_profiles', 'approved_at', 'timestamp with time zone'),
      ('doctor_profiles', 'approved_by_user_id', 'bigint'),
      ('doctor_profiles', 'approval_notes', 'text'),
      ('doctor_profiles', 'qualifications', 'text')
    ) AS expected(table_name, column_name, expected_type)
   WHERE NOT EXISTS (
     SELECT 1
       FROM pg_attribute AS a
      WHERE a.attrelid = to_regclass(expected.table_name)
        AND a.attname = expected.column_name
        AND a.attnum > 0
        AND NOT a.attisdropped
        AND format_type(a.atttypid, a.atttypmod) = expected.expected_type
   );

  IF mismatched_columns IS NOT NULL THEN
    RAISE EXCEPTION
      '0004 rollback refused: expected column(s) missing or wrong type: %',
      mismatched_columns;
  END IF;

  SELECT string_agg(expected.table_name || '.' || expected.constraint_name,
                    ', ' ORDER BY expected.table_name, expected.constraint_name)
    INTO missing_constraints
    FROM (VALUES
      ('users', 'users_id_role_key'),
      ('users', 'users_anonymized_requires_deleted'),
      ('doctor_profiles', 'doctor_profiles_approved_by_user_id_fkey'),
      ('doctor_profiles', 'doctor_profiles_approval_status_valid'),
      ('doctor_profiles', 'doctor_profiles_approved_at_pair'),
      ('doctor_profiles', 'doctor_profiles_approved_at_after_creation'),
      ('doctor_profiles', 'doctor_profiles_approval_notes_not_blank'),
      ('doctor_profiles', 'doctor_profiles_qualifications_not_blank'),
      ('admin_invitations', 'admin_invitations_pkey'),
      ('admin_invitations', 'admin_invitations_token_hash_key'),
      ('admin_invitations', 'admin_invitations_accepted_user_id_key'),
      ('admin_invitations', 'admin_invitations_email_normalized'),
      ('admin_invitations', 'admin_invitations_email_not_blank'),
      ('admin_invitations', 'admin_invitations_first_name_not_blank'),
      ('admin_invitations', 'admin_invitations_last_name_not_blank'),
      ('admin_invitations', 'admin_invitations_role_admin'),
      ('admin_invitations', 'admin_invitations_invited_by_email_normalized'),
      ('admin_invitations', 'admin_invitations_invited_by_email_not_blank'),
      ('admin_invitations', 'admin_invitations_token_hash_not_blank'),
      ('admin_invitations', 'admin_invitations_expiry_after_creation'),
      ('admin_invitations', 'admin_invitations_accepted_after_creation'),
      ('admin_invitations', 'admin_invitations_revoked_after_creation'),
      ('admin_invitations', 'admin_invitations_not_accepted_and_revoked'),
      ('admin_invitations', 'admin_invitations_accepted_pair'),
      ('admin_invitations', 'admin_invitations_invited_by_user_id_fkey'),
      ('admin_invitations', 'admin_invitations_accepted_user_role_fkey'),
      ('doctor_profile_change_requests', 'doctor_profile_change_requests_pkey'),
      ('doctor_profile_change_requests', 'doctor_profile_change_requests_profile_object'),
      ('doctor_profile_change_requests', 'doctor_profile_change_requests_patch_allowlist'),
      ('doctor_profile_change_requests', 'doctor_profile_change_requests_status_valid'),
      ('doctor_profile_change_requests', 'doctor_profile_change_requests_pending_shape'),
      ('doctor_profile_change_requests', 'doctor_profile_change_requests_cancelled_shape'),
      ('doctor_profile_change_requests', 'doctor_profile_change_requests_decided_shape'),
      ('doctor_profile_change_requests', 'doctor_profile_change_requests_reviewed_after_creation'),
      ('doctor_profile_change_requests', 'doctor_profile_change_requests_no_self_review'),
      ('doctor_profile_change_requests', 'doctor_profile_change_requests_notes_not_blank'),
      ('doctor_profile_change_requests', 'doctor_profile_change_requests_doctor_profile_id_fkey'),
      ('doctor_profile_change_requests', 'doctor_profile_change_requests_submitted_by_user_id_fkey'),
      ('doctor_profile_change_requests', 'doctor_profile_change_requests_reviewed_by_user_id_fkey'),
      ('doctor_profile_change_specialties', 'doctor_profile_change_specialties_pkey'),
      ('doctor_profile_change_specialties', 'doctor_profile_change_specialties_request_id_fkey'),
      ('doctor_profile_change_specialties', 'doctor_profile_change_specialties_specialty_id_fkey'),
      ('account_deletion_requests', 'account_deletion_requests_pkey'),
      ('account_deletion_requests', 'account_deletion_requests_role_valid'),
      ('account_deletion_requests', 'account_deletion_requests_status_valid'),
      ('account_deletion_requests', 'account_deletion_requests_reason_not_blank'),
      ('account_deletion_requests', 'account_deletion_requests_notes_not_blank'),
      ('account_deletion_requests', 'account_deletion_requests_pending_shape'),
      ('account_deletion_requests', 'account_deletion_requests_cancelled_shape'),
      ('account_deletion_requests', 'account_deletion_requests_decided_shape'),
      ('account_deletion_requests', 'account_deletion_requests_completed_shape'),
      ('account_deletion_requests', 'account_deletion_requests_decided_requires_reviewer'),
      ('account_deletion_requests', 'account_deletion_requests_doctor_requires_reviewer'),
      ('account_deletion_requests', 'account_deletion_requests_reviewed_after_request'),
      ('account_deletion_requests', 'account_deletion_requests_completed_after_request'),
      ('account_deletion_requests', 'account_deletion_requests_completed_after_review'),
      ('account_deletion_requests', 'account_deletion_requests_no_self_review'),
      ('account_deletion_requests', 'account_deletion_requests_user_role_fkey'),
      ('account_deletion_requests', 'account_deletion_requests_reviewed_by_user_id_fkey')
    ) AS expected(table_name, constraint_name)
   WHERE NOT EXISTS (
     SELECT 1
       FROM pg_constraint AS c
      WHERE c.conrelid = to_regclass(expected.table_name)
        AND c.conname = expected.constraint_name
   );

  IF missing_constraints IS NOT NULL THEN
    RAISE EXCEPTION
      '0004 rollback refused: expected constraint(s) missing: %',
      missing_constraints;
  END IF;

  IF NOT (EXISTS (
    SELECT 1
      FROM pg_constraint AS c
      JOIN pg_depend AS d
        ON d.classid = 'pg_constraint'::regclass
       AND d.objid = c.oid
       AND d.refclassid = 'pg_proc'::regclass
       AND d.refobjid = to_regprocedure('doctor_profile_change_patch_valid(jsonb)')
     WHERE c.conrelid = 'doctor_profile_change_requests'::regclass
       AND c.conname = 'doctor_profile_change_requests_patch_allowlist'
       AND c.contype = 'c'
  )) THEN
    RAISE EXCEPTION
      '0004 rollback refused: doctor_profile_change_requests_patch_allowlist must be a CHECK constraint using doctor_profile_change_patch_valid(jsonb)';
  END IF;

  -- The role/status constraints must still contain the 0004 additions.
  IF NOT (EXISTS (
    SELECT 1
      FROM pg_constraint AS c
     WHERE c.conrelid = 'users'::regclass
       AND c.conname = 'users_role_valid'
       AND c.contype = 'c'
       AND pg_get_constraintdef(c.oid) LIKE '%''super_admin''%'
       AND pg_get_constraintdef(c.oid) LIKE '%''patient''%'
       AND pg_get_constraintdef(c.oid) LIKE '%''doctor''%'
       AND pg_get_constraintdef(c.oid) LIKE '%''admin''%'
  )) THEN
    RAISE EXCEPTION
      '0004 rollback refused: users_role_valid lacks the 0004 role set';
  END IF;

  IF NOT (EXISTS (
    SELECT 1
      FROM pg_constraint AS c
     WHERE c.conrelid = 'users'::regclass
       AND c.conname = 'users_status_valid'
       AND c.contype = 'c'
       AND pg_get_constraintdef(c.oid) LIKE '%''deleted''%'
       AND pg_get_constraintdef(c.oid) LIKE '%''active''%'
       AND pg_get_constraintdef(c.oid) LIKE '%''inactive''%'
       AND pg_get_constraintdef(c.oid) LIKE '%''suspended''%'
       AND pg_get_constraintdef(c.oid) LIKE '%''pending''%'
  )) THEN
    RAISE EXCEPTION
      '0004 rollback refused: users_status_valid lacks the 0004 status set';
  END IF;

  -- Verify unique/composite key definitions, not only their names.
  IF NOT (EXISTS (
    SELECT 1
      FROM pg_constraint AS c
     WHERE c.conrelid = 'users'::regclass
       AND c.conname = 'users_id_role_key'
       AND c.contype = 'u'
       AND c.conkey = ARRAY[
         (SELECT a.attnum FROM pg_attribute AS a
           WHERE a.attrelid = 'users'::regclass AND a.attname = 'id'),
         (SELECT a.attnum FROM pg_attribute AS a
           WHERE a.attrelid = 'users'::regclass AND a.attname = 'role')
       ]
  )) THEN
    RAISE EXCEPTION
      '0004 rollback refused: users_id_role_key is not UNIQUE (id, role)';
  END IF;

  IF NOT (EXISTS (
    SELECT 1
      FROM pg_constraint AS c
     WHERE c.conname = 'admin_invitations_accepted_user_role_fkey'
       AND c.conrelid = 'admin_invitations'::regclass
       AND c.confrelid = 'users'::regclass
       AND c.contype = 'f'
       AND c.conkey = ARRAY[
         (SELECT a.attnum FROM pg_attribute AS a
           WHERE a.attrelid = 'admin_invitations'::regclass
             AND a.attname = 'accepted_user_id'),
         (SELECT a.attnum FROM pg_attribute AS a
           WHERE a.attrelid = 'admin_invitations'::regclass
             AND a.attname = 'invited_role')
       ]
       AND c.confkey = ARRAY[
         (SELECT a.attnum FROM pg_attribute AS a
           WHERE a.attrelid = 'users'::regclass AND a.attname = 'id'),
         (SELECT a.attnum FROM pg_attribute AS a
           WHERE a.attrelid = 'users'::regclass AND a.attname = 'role')
       ]
  )) THEN
    RAISE EXCEPTION
      '0004 rollback refused: admin invitation composite FK is not (accepted_user_id, invited_role) -> users(id, role)';
  END IF;

  IF NOT (EXISTS (
    SELECT 1
      FROM pg_constraint AS c
     WHERE c.conname = 'account_deletion_requests_user_role_fkey'
       AND c.conrelid = 'account_deletion_requests'::regclass
       AND c.confrelid = 'users'::regclass
       AND c.contype = 'f'
       AND c.conkey = ARRAY[
         (SELECT a.attnum FROM pg_attribute AS a
           WHERE a.attrelid = 'account_deletion_requests'::regclass
             AND a.attname = 'user_id'),
         (SELECT a.attnum FROM pg_attribute AS a
           WHERE a.attrelid = 'account_deletion_requests'::regclass
             AND a.attname = 'role')
       ]
       AND c.confkey = ARRAY[
         (SELECT a.attnum FROM pg_attribute AS a
           WHERE a.attrelid = 'users'::regclass AND a.attname = 'id'),
         (SELECT a.attnum FROM pg_attribute AS a
           WHERE a.attrelid = 'users'::regclass AND a.attname = 'role')
       ]
  )) THEN
    RAISE EXCEPTION
      '0004 rollback refused: deletion-request composite FK is not (user_id, role) -> users(id, role)';
  END IF;

  SELECT string_agg(expected.constraint_name, ', ' ORDER BY expected.constraint_name)
    INTO bad_fks
    FROM (VALUES
      ('admin_invitations_invited_by_user_id_fkey', 'admin_invitations', 'users', 'n'),
      ('admin_invitations_accepted_user_role_fkey', 'admin_invitations', 'users', 'r'),
      ('doctor_profiles_approved_by_user_id_fkey', 'doctor_profiles', 'users', 'n'),
      ('doctor_profile_change_requests_doctor_profile_id_fkey', 'doctor_profile_change_requests', 'doctor_profiles', 'r'),
      ('doctor_profile_change_requests_submitted_by_user_id_fkey', 'doctor_profile_change_requests', 'users', 'r'),
      ('doctor_profile_change_requests_reviewed_by_user_id_fkey', 'doctor_profile_change_requests', 'users', 'r'),
      ('doctor_profile_change_specialties_request_id_fkey', 'doctor_profile_change_specialties', 'doctor_profile_change_requests', 'r'),
      ('doctor_profile_change_specialties_specialty_id_fkey', 'doctor_profile_change_specialties', 'specialties', 'r'),
      ('account_deletion_requests_user_role_fkey', 'account_deletion_requests', 'users', 'r'),
      ('account_deletion_requests_reviewed_by_user_id_fkey', 'account_deletion_requests', 'users', 'r')
    ) AS expected(constraint_name, child_table, parent_table, delete_action)
   WHERE NOT EXISTS (
     SELECT 1
       FROM pg_constraint AS c
      WHERE c.conname = expected.constraint_name
        AND c.conrelid = to_regclass(expected.child_table)
        AND c.confrelid = to_regclass(expected.parent_table)
        AND c.contype = 'f'
        AND c.confdeltype = expected.delete_action
   );

  IF bad_fks IS NOT NULL THEN
    RAISE EXCEPTION
      '0004 rollback refused: foreign key(s) missing or with wrong delete action: %',
      bad_fks;
  END IF;

  SELECT string_agg(expected.index_name, ', ' ORDER BY expected.index_name)
    INTO missing_indexes
    FROM (VALUES
      ('users_id_role_key'),
      ('users_anonymized_idx'),
      ('users_status_idx'),
      ('doctor_profiles_approval_status_idx'),
      ('admin_invitations_pkey'),
      ('admin_invitations_token_hash_key'),
      ('admin_invitations_accepted_user_id_key'),
      ('admin_invitations_pending_email_key'),
      ('admin_invitations_inviter_idx'),
      ('admin_invitations_pending_expiry_idx'),
      ('doctor_profile_change_requests_pkey'),
      ('doctor_profile_change_requests_one_pending'),
      ('doctor_profile_change_requests_status_idx'),
      ('doctor_profile_change_specialties_pkey'),
      ('doctor_profile_change_specialties_one_primary'),
      ('doctor_profile_change_specialties_specialty_idx'),
      ('account_deletion_requests_pkey'),
      ('account_deletion_requests_open_key'),
      ('account_deletion_requests_user_time_idx'),
      ('account_deletion_requests_status_time_idx'),
      ('account_deletion_requests_user_role_idx')
    ) AS expected(index_name)
   WHERE NOT EXISTS (
     SELECT 1
       FROM pg_class AS c
      WHERE c.oid = to_regclass(expected.index_name)
        AND c.relkind = 'i'
   );

  IF missing_indexes IS NOT NULL THEN
    RAISE EXCEPTION
      '0004 rollback refused: expected index(es) missing: %',
      missing_indexes;
  END IF;

  SELECT string_agg(expected.signature, ', ' ORDER BY expected.signature)
    INTO missing_routines
    FROM (VALUES
      ('prevent_deleted_user_reactivation()'),
      ('revoke_sessions_on_inactive_status()'),
      ('prevent_deleted_profile_changes()'),
      ('doctor_profile_change_patch_valid(jsonb)'),
      ('doctor_booking_eligible(bigint,bigint,date,time,integer)')
    ) AS expected(signature)
   WHERE to_regprocedure(expected.signature) IS NULL;

  IF missing_routines IS NOT NULL THEN
    RAISE EXCEPTION
      '0004 rollback refused: expected function(s) missing: %',
      missing_routines;
  END IF;

  SELECT string_agg(expected.table_name || '.' || expected.trigger_name,
                    ', ' ORDER BY expected.table_name, expected.trigger_name)
    INTO missing_triggers
    FROM (VALUES
      ('users', 'users_deleted_is_terminal'),
      ('users', 'users_status_revokes_sessions'),
      ('patient_profiles', 'patient_profiles_anonymized_immutable'),
      ('doctor_profiles', 'doctor_profiles_anonymized_immutable')
    ) AS expected(table_name, trigger_name)
   WHERE NOT EXISTS (
     SELECT 1
       FROM pg_trigger AS t
      WHERE t.tgrelid = to_regclass(expected.table_name)
        AND t.tgname = expected.trigger_name
        AND NOT t.tgisinternal
   );

  IF missing_triggers IS NOT NULL THEN
    RAISE EXCEPTION
      '0004 rollback refused: expected trigger(s) missing: %',
      missing_triggers;
  END IF;

  -- Meaningful data guards. These run before any DROP.
  SELECT string_agg(reason, '; ' ORDER BY reason)
    INTO meaningful_data
    FROM (
      SELECT 'super_admin user(s)' AS reason
       WHERE EXISTS (SELECT 1 FROM users WHERE role = 'super_admin')

      UNION ALL

      SELECT 'deleted or anonymized user(s)'
       WHERE EXISTS (
         SELECT 1 FROM users
          WHERE status = 'deleted' OR anonymized_at IS NOT NULL
       )

      UNION ALL

      SELECT 'administrator account(s) created after 0004'
       WHERE EXISTS (
         SELECT 1 FROM users
          WHERE role = 'admin' AND created_at >= applied_at_value
       )

      UNION ALL

      SELECT 'administrator invitation row(s)'
       WHERE EXISTS (SELECT 1 FROM admin_invitations)

      UNION ALL

      SELECT 'account deletion request row(s)'
       WHERE EXISTS (SELECT 1 FROM account_deletion_requests)

      UNION ALL

      SELECT 'doctor change request row(s)'
       WHERE EXISTS (SELECT 1 FROM doctor_profile_change_requests)

      UNION ALL

      SELECT 'doctor change specialty row(s)'
       WHERE EXISTS (SELECT 1 FROM doctor_profile_change_specialties)

      UNION ALL

      SELECT 'doctor approval state changed or doctor profile created after 0004'
       WHERE EXISTS (
         SELECT 1 FROM doctor_profiles
          WHERE approval_status <> 'approved'
             OR approved_at IS DISTINCT FROM created_at
             OR approved_by_user_id IS NOT NULL
             OR approval_notes IS NOT NULL
             OR qualifications IS NOT NULL
             OR created_at >= applied_at_value
       )
    ) AS reasons;

  IF meaningful_data IS NOT NULL THEN
    RAISE EXCEPTION
      '0004 rollback refused: meaningful 0004 data exists: %',
      meaningful_data;
  END IF;
END;
$$;

-- -----------------------------------------------------------------------------
-- 3. Drop 0004 objects in dependency order.
-- -----------------------------------------------------------------------------

-- View first: it depends on doctor_profiles 0004 columns.
DROP VIEW bookable_doctors;

-- Triggers before their functions, columns and tables.
DROP TRIGGER users_deleted_is_terminal ON users;
DROP TRIGGER users_status_revokes_sessions ON users;
DROP TRIGGER patient_profiles_anonymized_immutable ON patient_profiles;
DROP TRIGGER doctor_profiles_anonymized_immutable ON doctor_profiles;

DROP FUNCTION doctor_booking_eligible(bigint, bigint, date, time, integer);
DROP FUNCTION prevent_deleted_user_reactivation();
DROP FUNCTION revoke_sessions_on_inactive_status();
DROP FUNCTION prevent_deleted_profile_changes();

-- Child tables before parents; all 0004 tables before users(id, role) key.
DROP TABLE doctor_profile_change_specialties;
DROP TABLE doctor_profile_change_requests;
DROP TABLE account_deletion_requests;
DROP TABLE admin_invitations;

-- The patch validator is referenced by a CHECK constraint on the table just
-- dropped, so remove it only after that dependent constraint is gone.
DROP FUNCTION doctor_profile_change_patch_valid(jsonb);

-- Users additions.
DROP INDEX users_anonymized_idx;
DROP INDEX users_status_idx;

ALTER TABLE users
  DROP CONSTRAINT users_anonymized_requires_deleted;

ALTER TABLE users
  DROP COLUMN anonymized_at;

ALTER TABLE users
  DROP CONSTRAINT users_status_valid;

ALTER TABLE users
  ADD CONSTRAINT users_status_valid
  CHECK (status IN ('active', 'inactive', 'suspended', 'pending'));

ALTER TABLE users
  DROP CONSTRAINT users_role_valid;

ALTER TABLE users
  ADD CONSTRAINT users_role_valid
  CHECK (role IN ('patient', 'doctor', 'admin'));

ALTER TABLE users
  DROP CONSTRAINT users_id_role_key;

-- Doctor profile additions.
DROP INDEX doctor_profiles_approval_status_idx;

ALTER TABLE doctor_profiles
  DROP CONSTRAINT doctor_profiles_approval_status_valid;

ALTER TABLE doctor_profiles
  DROP CONSTRAINT doctor_profiles_approved_at_pair;

ALTER TABLE doctor_profiles
  DROP CONSTRAINT doctor_profiles_approved_at_after_creation;

ALTER TABLE doctor_profiles
  DROP CONSTRAINT doctor_profiles_approval_notes_not_blank;

ALTER TABLE doctor_profiles
  DROP CONSTRAINT doctor_profiles_qualifications_not_blank;

ALTER TABLE doctor_profiles
  DROP CONSTRAINT doctor_profiles_approved_by_user_id_fkey;

ALTER TABLE doctor_profiles
  DROP COLUMN qualifications;

ALTER TABLE doctor_profiles
  DROP COLUMN approval_notes;

ALTER TABLE doctor_profiles
  DROP COLUMN approved_by_user_id;

ALTER TABLE doctor_profiles
  DROP COLUMN approved_at;

ALTER TABLE doctor_profiles
  DROP COLUMN approval_status;

-- Ledger last.
DELETE FROM schema_migrations
 WHERE name = '0004_auth_roles_and_account_management';

COMMIT;
