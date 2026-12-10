-- =============================================================================
-- Carepoint - Phase 1: roles and account management (migration 0004)
-- =============================================================================
-- WHAT THIS DOES
--   * adds the super_admin role while preserving patient, doctor and admin;
--   * adds a terminal deleted state and an anonymization marker to users;
--   * protects anonymized accounts from PII re-introduction;
--   * adds administrator invitations, restricted to the admin role;
--   * adds doctor professional approval and qualifications;
--   * adds pending doctor professional-change requests;
--   * adds account deletion requests;
--   * adds a bookable_doctors view for booking eligibility checks.
--   * uses the existing users.status='suspended' state, revokes sessions on
--     status changes, and leaves suspension-event attribution to auth_audit_log.
--
-- APPLICATION AUTHORIZATION (not database-enforced):
--   * only an authorized Super Admin may create admin invitations or another
--     Super Admin; invited accounts remain role='admin', not super_admin;
--   * only an authorized Super Admin may approve doctor profiles and review
--     doctor professional-change requests;
--   * every doctor change request must reference that submitting doctor's own
--     profile. The database stores both references but does not equate them;
--   * enforce the relevant authorization on every application/API path.
--
-- BOOKING ENFORCEMENT (not database-enforced for all write paths):
--   Every backend path that inserts an appointment must call
--   doctor_booking_eligible() within the same database transaction as that
--   insert and reject the booking when it returns false. The function's row
--   locks protect the checked account/profile/schedule state until transaction
--   end, but the function alone cannot prevent a caller from bypassing it.
--   There is deliberately no appointment trigger and no change to the existing
--   appointment constraints or overlap behavior.
--
-- HOW TO RUN
--   psql -U carepoint_app -d carepoint ^
--     -f backend/migrations/0004_auth_roles_and_account_management.sql
--
--   The file owns its transaction. Do not use psql -1.
--
-- PREREQUISITES
--   0001_initial_schema, 0002_seed_specialties and 0003_auth must be applied.
--   0003_auth must be recorded in schema_migrations.
--
-- FAIL-CLOSED
--   This is a single-run migration. It refuses to run if 0004 is already
--   recorded, if a later migration is present, if any target object already
--   exists, or if the pre-0004 role/status constraints do not have the
--   expected definitions. The ledger row is inserted last.
--
-- ROLLBACK
--   backend/migrations/0004_auth_roles_and_account_management_rollback.sql
--
-- EXCLUSIONS
--   No payments, fees, salary, certificate verification, daily appointment
--   caps, public administrator/doctor registration, or session/device UI.
-- =============================================================================

BEGIN;

-- -----------------------------------------------------------------------------
-- 0. Preflight
--    Refuse to run unless the database is at exactly 0003 with the expected
--    pre-0004 shape and none of the 0004 objects already exist.
-- -----------------------------------------------------------------------------
DO $$
DECLARE
  conflicting_columns      text;
  conflicting_relations    text;
  conflicting_indexes      text;
  conflicting_constraints  text;
  conflicting_routines     text;
  conflicting_triggers     text;
  missing_required         text;
  missing_prerequisites   text;
  unexpected_migrations    text;
  role_definition         text;
  status_definition       text;
BEGIN
  IF to_regclass('schema_migrations') IS NULL THEN
    RAISE EXCEPTION
      '0004 preflight: schema_migrations is missing; apply 0001 first';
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
      '0004 preflight: schema_migrations.name must be NOT NULL text';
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
      '0004 preflight: schema_migrations.applied_at must be NOT NULL timestamptz';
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
      '0004 preflight: schema_migrations.name must be the primary key';
  END IF;

  SELECT string_agg(required.name, ', ' ORDER BY required.name)
    INTO missing_prerequisites
    FROM (VALUES
      ('0001_initial_schema'),
      ('0002_seed_specialties'),
      ('0003_auth')
    ) AS required(name)
   WHERE NOT EXISTS (
     SELECT 1
       FROM schema_migrations AS applied
      WHERE applied.name = required.name
   );

  IF missing_prerequisites IS NOT NULL THEN
    RAISE EXCEPTION
      '0004 preflight: prerequisite migration(s) are not recorded: %',
      missing_prerequisites;
  END IF;

  SELECT string_agg(name, ', ' ORDER BY name)
    INTO unexpected_migrations
    FROM schema_migrations
   WHERE name NOT IN (
     '0001_initial_schema',
     '0002_seed_specialties',
     '0003_auth'
   );

  IF unexpected_migrations IS NOT NULL THEN
    RAISE EXCEPTION
      '0004 preflight: unexpected or later migration(s) recorded: %',
      unexpected_migrations;
  END IF;

  IF NOT (EXISTS (
    SELECT 1 FROM schema_migrations WHERE name = '0003_auth'
  )) THEN
    RAISE EXCEPTION
      '0004 preflight: 0003_auth is not recorded; apply 0003 first';
  END IF;

  IF EXISTS (
    SELECT 1
      FROM schema_migrations
     WHERE name = '0004_auth_roles_and_account_management'
  ) THEN
    RAISE EXCEPTION
      '0004 preflight: 0004 is already recorded';
  END IF;

  SELECT string_agg(required.table_name, ', ' ORDER BY required.table_name)
    INTO missing_required
    FROM (VALUES
      ('users'),
      ('doctor_profiles'),
      ('patient_profiles'),
      ('doctor_schedules'),
      ('appointments'),
      ('specialties'),
      ('auth_sessions'),
      ('auth_audit_log')
    ) AS required(table_name)
   WHERE to_regclass(required.table_name) IS NULL;

  IF missing_required IS NOT NULL THEN
    RAISE EXCEPTION
      '0004 preflight: required relation(s) missing: %',
      missing_required;
  END IF;

  SELECT pg_get_constraintdef(c.oid)
    INTO role_definition
    FROM pg_constraint AS c
   WHERE c.conrelid = 'users'::regclass
     AND c.conname = 'users_role_valid'
     AND c.contype = 'c';

  IF role_definition IS NULL THEN
    RAISE EXCEPTION
      '0004 preflight: users_role_valid constraint is missing';
  END IF;

  IF role_definition NOT LIKE '%''patient''%'
     OR role_definition NOT LIKE '%''doctor''%'
     OR role_definition NOT LIKE '%''admin''%'
     OR role_definition LIKE '%''super_admin''%' THEN
    RAISE EXCEPTION
      '0004 preflight: users_role_valid is not the expected pre-0004 definition: %',
      role_definition;
  END IF;

  SELECT pg_get_constraintdef(c.oid)
    INTO status_definition
    FROM pg_constraint AS c
   WHERE c.conrelid = 'users'::regclass
     AND c.conname = 'users_status_valid'
     AND c.contype = 'c';

  IF status_definition IS NULL THEN
    RAISE EXCEPTION
      '0004 preflight: users_status_valid constraint is missing';
  END IF;

  IF status_definition NOT LIKE '%''active''%'
     OR status_definition NOT LIKE '%''inactive''%'
     OR status_definition NOT LIKE '%''suspended''%'
     OR status_definition NOT LIKE '%''pending''%'
     OR status_definition LIKE '%''deleted''%' THEN
    RAISE EXCEPTION
      '0004 preflight: users_status_valid is not the expected pre-0004 definition: %',
      status_definition;
  END IF;

  IF EXISTS (SELECT 1 FROM users WHERE role = 'super_admin') THEN
    RAISE EXCEPTION
      '0004 preflight: super_admin rows already exist before 0004';
  END IF;

  IF EXISTS (SELECT 1 FROM users WHERE status = 'deleted') THEN
    RAISE EXCEPTION
      '0004 preflight: deleted user rows already exist before 0004';
  END IF;

  SELECT string_agg(expected.table_name || '.' || expected.column_name,
                    ', ' ORDER BY expected.table_name, expected.column_name)
    INTO conflicting_columns
    FROM (VALUES
      ('users', 'anonymized_at'),
      ('doctor_profiles', 'approval_status'),
      ('doctor_profiles', 'approved_at'),
      ('doctor_profiles', 'approved_by_user_id'),
      ('doctor_profiles', 'approval_notes'),
      ('doctor_profiles', 'qualifications')
    ) AS expected(table_name, column_name)
   WHERE EXISTS (
     SELECT 1
       FROM pg_attribute AS a
      WHERE a.attrelid = to_regclass(expected.table_name)
        AND a.attname = expected.column_name
        AND a.attnum > 0
        AND NOT a.attisdropped
   );

  IF conflicting_columns IS NOT NULL THEN
    RAISE EXCEPTION
      '0004 preflight: target column(s) already exist: %',
      conflicting_columns;
  END IF;

  SELECT string_agg(expected.relation_name, ', ' ORDER BY expected.relation_name)
    INTO conflicting_relations
    FROM (VALUES
      ('admin_invitations'),
      ('doctor_profile_change_requests'),
      ('doctor_profile_change_specialties'),
      ('account_deletion_requests'),
      ('bookable_doctors')
    ) AS expected(relation_name)
   WHERE to_regclass(expected.relation_name) IS NOT NULL;

  IF conflicting_relations IS NOT NULL THEN
    RAISE EXCEPTION
      '0004 preflight: target relation(s) already exist: %',
      conflicting_relations;
  END IF;

  SELECT string_agg(expected.index_name, ', ' ORDER BY expected.index_name)
    INTO conflicting_indexes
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
   WHERE to_regclass(expected.index_name) IS NOT NULL;

  IF conflicting_indexes IS NOT NULL THEN
    RAISE EXCEPTION
      '0004 preflight: target index(es) already exist: %',
      conflicting_indexes;
  END IF;

  SELECT string_agg(expected.table_name || '.' || expected.constraint_name,
                    ', ' ORDER BY expected.table_name, expected.constraint_name)
    INTO conflicting_constraints
    FROM (VALUES
      ('users', 'users_id_role_key'),
      ('users', 'users_anonymized_requires_deleted'),
      ('doctor_profiles', 'doctor_profiles_approved_by_user_id_fkey'),
      ('doctor_profiles', 'doctor_profiles_approval_status_valid'),
      ('doctor_profiles', 'doctor_profiles_approved_at_pair'),
      ('doctor_profiles', 'doctor_profiles_approved_at_after_creation'),
      ('doctor_profiles', 'doctor_profiles_approval_notes_not_blank'),
      ('doctor_profiles', 'doctor_profiles_qualifications_not_blank')
    ) AS expected(table_name, constraint_name)
   WHERE EXISTS (
     SELECT 1
       FROM pg_constraint AS c
      WHERE c.conrelid = to_regclass(expected.table_name)
        AND c.conname = expected.constraint_name
   );

  IF conflicting_constraints IS NOT NULL THEN
    RAISE EXCEPTION
      '0004 preflight: target constraint(s) already exist: %',
      conflicting_constraints;
  END IF;

  SELECT string_agg(expected.signature, ', ' ORDER BY expected.signature)
    INTO conflicting_routines
    FROM (VALUES
      ('prevent_deleted_user_reactivation()'),
      ('revoke_sessions_on_inactive_status()'),
      ('prevent_deleted_profile_changes()'),
      ('doctor_profile_change_patch_valid(jsonb)'),
      ('doctor_booking_eligible(bigint,bigint,date,time,integer)')
    ) AS expected(signature)
   WHERE to_regprocedure(expected.signature) IS NOT NULL;

  IF conflicting_routines IS NOT NULL THEN
    RAISE EXCEPTION
      '0004 preflight: target function(s) already exist: %',
      conflicting_routines;
  END IF;

  SELECT string_agg(expected.table_name || '.' || expected.trigger_name,
                    ', ' ORDER BY expected.table_name, expected.trigger_name)
    INTO conflicting_triggers
    FROM (VALUES
      ('users', 'users_deleted_is_terminal'),
      ('users', 'users_status_revokes_sessions'),
      ('patient_profiles', 'patient_profiles_anonymized_immutable'),
      ('doctor_profiles', 'doctor_profiles_anonymized_immutable')
    ) AS expected(table_name, trigger_name)
   WHERE EXISTS (
     SELECT 1
       FROM pg_trigger AS t
      WHERE t.tgrelid = to_regclass(expected.table_name)
        AND t.tgname = expected.trigger_name
        AND NOT t.tgisinternal
   );

  IF conflicting_triggers IS NOT NULL THEN
    RAISE EXCEPTION
      '0004 preflight: target trigger(s) already exist: %',
      conflicting_triggers;
  END IF;
END;
$$;

-- -----------------------------------------------------------------------------
-- 1. Roles and terminal deletion state
--    Multiple super_admin accounts are allowed; there is deliberately no
--    single-super-admin unique index. Creating a super_admin is not exposed
--    through admin_invitations. Only an authorized Super Admin with completed
--    two-factor authentication may create another; PostgreSQL cannot see 2FA
--    state, so that rule is enforced by the application/CLI.
-- -----------------------------------------------------------------------------
ALTER TABLE users
  DROP CONSTRAINT users_role_valid;

ALTER TABLE users
  ADD CONSTRAINT users_role_valid
  CHECK (role IN ('patient', 'doctor', 'admin', 'super_admin'));

ALTER TABLE users
  DROP CONSTRAINT users_status_valid;

ALTER TABLE users
  ADD CONSTRAINT users_status_valid
  CHECK (status IN ('active', 'inactive', 'suspended', 'pending', 'deleted'));

-- Supports the composite foreign keys that keep role snapshots honest.
ALTER TABLE users
  ADD CONSTRAINT users_id_role_key UNIQUE (id, role);

ALTER TABLE users
  ADD COLUMN anonymized_at TIMESTAMPTZ;

ALTER TABLE users
  ADD CONSTRAINT users_anonymized_requires_deleted
  CHECK (anonymized_at IS NULL OR status = 'deleted');

CREATE INDEX users_anonymized_idx
  ON users (anonymized_at)
  WHERE anonymized_at IS NOT NULL;

CREATE INDEX users_status_idx
  ON users (status, role);

-- -----------------------------------------------------------------------------
-- 2. Anonymized accounts are terminal and PII cannot be reintroduced
--    The users trigger:
--      * only permits active/pending/etc -> deleted, never the reverse;
--      * requires the exact tombstone email, names and null phone at deletion;
--      * requires the password hash to change at deletion;
--      * freezes email, names, phone, password hash and role afterwards.
--    The profile triggers make patient/doctor profile rows immutable once the
--    owning user is deleted or anonymized. Anonymization must therefore clear
--    profile PII first, then update users in the same transaction.
--    A separate AFTER trigger revokes every active session whenever a user
--    leaves the active state, including suspension and deletion.
-- -----------------------------------------------------------------------------
CREATE FUNCTION prevent_deleted_user_reactivation()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF TG_OP = 'INSERT' THEN
    IF NEW.status = 'deleted' THEN
      RAISE EXCEPTION
        'deleted users must be created by anonymizing an existing user';
    END IF;
    RETURN NEW;
  END IF;

  IF OLD.status = 'deleted' THEN
    IF NEW.status <> 'deleted' THEN
      RAISE EXCEPTION
        'users.id=% cannot leave the deleted state', OLD.id;
    END IF;

    IF NEW.anonymized_at IS NULL THEN
      RAISE EXCEPTION
        'users.id=% must keep anonymized_at set while deleted', OLD.id;
    END IF;

    IF NEW.email IS DISTINCT FROM OLD.email
       OR NEW.first_name IS DISTINCT FROM OLD.first_name
       OR NEW.last_name IS DISTINCT FROM OLD.last_name
       OR NEW.phone IS DISTINCT FROM OLD.phone
       OR NEW.password_hash IS DISTINCT FROM OLD.password_hash
       OR NEW.role IS DISTINCT FROM OLD.role THEN
      RAISE EXCEPTION
        'users.id=% is anonymized; PII and role are immutable', OLD.id;
    END IF;

    RETURN NEW;
  END IF;

  IF NEW.status = 'deleted' THEN
    IF NEW.anonymized_at IS NULL THEN
      RAISE EXCEPTION
        'users.id=% deletion requires anonymized_at', OLD.id;
    END IF;

    IF NEW.email IS DISTINCT FROM
       ('deleted+' || NEW.id::text || '@carepoint.invalid') THEN
      RAISE EXCEPTION
        'users.id=% deletion requires the tombstone email', OLD.id;
    END IF;

    IF NEW.first_name <> 'Deleted' OR NEW.last_name <> 'User' THEN
      RAISE EXCEPTION
        'users.id=% deletion requires the Deleted User placeholder names', OLD.id;
    END IF;

    IF NEW.phone IS NOT NULL THEN
      RAISE EXCEPTION
        'users.id=% deletion requires phone to be NULL', OLD.id;
    END IF;

    IF NEW.password_hash IS NOT DISTINCT FROM OLD.password_hash THEN
      RAISE EXCEPTION
        'users.id=% deletion requires the password hash to change', OLD.id;
    END IF;

    IF NEW.role IS DISTINCT FROM OLD.role THEN
      RAISE EXCEPTION
        'users.id=% deletion must not change the role', OLD.id;
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

CREATE TRIGGER users_deleted_is_terminal
  BEFORE INSERT OR UPDATE ON users
  FOR EACH ROW
  EXECUTE FUNCTION prevent_deleted_user_reactivation();

CREATE FUNCTION revoke_sessions_on_inactive_status()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF NEW.status IS DISTINCT FROM OLD.status
     AND NEW.status <> 'active' THEN
    UPDATE auth_sessions
       SET revoked_at = now()
     WHERE user_id = NEW.id
       AND revoked_at IS NULL;
  END IF;

  RETURN NULL;
END;
$$;

CREATE TRIGGER users_status_revokes_sessions
  AFTER UPDATE OF status ON users
  FOR EACH ROW
  EXECUTE FUNCTION revoke_sessions_on_inactive_status();

CREATE FUNCTION prevent_deleted_profile_changes()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  owner_status        text;
  owner_anonymized_at timestamptz;
BEGIN
  SELECT u.status, u.anonymized_at
    INTO owner_status, owner_anonymized_at
    FROM users AS u
   WHERE u.id = NEW.user_id;

  IF owner_status = 'deleted' OR owner_anonymized_at IS NOT NULL THEN
    RAISE EXCEPTION
      'profiles of anonymized users are immutable (users.id=%)', NEW.user_id;
  END IF;

  IF TG_OP = 'UPDATE' AND OLD.user_id IS DISTINCT FROM NEW.user_id THEN
    SELECT u.status, u.anonymized_at
      INTO owner_status, owner_anonymized_at
      FROM users AS u
     WHERE u.id = OLD.user_id;

    IF owner_status = 'deleted' OR owner_anonymized_at IS NOT NULL THEN
      RAISE EXCEPTION
        'profiles of anonymized users cannot be moved (users.id=%)', OLD.user_id;
    END IF;
  END IF;

  RETURN NEW;
END;
$$;

CREATE TRIGGER patient_profiles_anonymized_immutable
  BEFORE INSERT OR UPDATE ON patient_profiles
  FOR EACH ROW
  EXECUTE FUNCTION prevent_deleted_profile_changes();

CREATE TRIGGER doctor_profiles_anonymized_immutable
  BEFORE INSERT OR UPDATE ON doctor_profiles
  FOR EACH ROW
  EXECUTE FUNCTION prevent_deleted_profile_changes();

-- -----------------------------------------------------------------------------
-- 3. Doctor professional approval and qualifications
-- -----------------------------------------------------------------------------
ALTER TABLE doctor_profiles
  ADD COLUMN approval_status TEXT NOT NULL DEFAULT 'pending',
  ADD COLUMN approved_at TIMESTAMPTZ,
  ADD COLUMN approved_by_user_id BIGINT,
  ADD COLUMN approval_notes TEXT,
  ADD COLUMN qualifications TEXT;

ALTER TABLE doctor_profiles
  ADD CONSTRAINT doctor_profiles_approved_by_user_id_fkey
  FOREIGN KEY (approved_by_user_id) REFERENCES users(id) ON DELETE SET NULL;

-- Existing doctor profiles predate the approval workflow. Treat them as
-- already approved at their creation time rather than retroactively blocking
-- existing doctors. New rows created after 0004 default to pending.
UPDATE doctor_profiles
   SET approval_status = 'approved',
       approved_at = created_at
 WHERE approval_status = 'pending';

ALTER TABLE doctor_profiles
  ADD CONSTRAINT doctor_profiles_approval_status_valid
  CHECK (approval_status IN ('pending', 'approved', 'rejected'));

ALTER TABLE doctor_profiles
  ADD CONSTRAINT doctor_profiles_approved_at_pair
  CHECK ((approval_status = 'approved') = (approved_at IS NOT NULL));

ALTER TABLE doctor_profiles
  ADD CONSTRAINT doctor_profiles_approved_at_after_creation
  CHECK (approved_at IS NULL OR approved_at >= created_at);

ALTER TABLE doctor_profiles
  ADD CONSTRAINT doctor_profiles_approval_notes_not_blank
  CHECK (approval_notes IS NULL OR length(btrim(approval_notes)) > 0);

ALTER TABLE doctor_profiles
  ADD CONSTRAINT doctor_profiles_qualifications_not_blank
  CHECK (qualifications IS NULL OR length(btrim(qualifications)) > 0);

CREATE INDEX doctor_profiles_approval_status_idx
  ON doctor_profiles (approval_status);

-- -----------------------------------------------------------------------------
-- 4. Administrator invitations
--    Only the admin role can be invited. The composite FK to users(id, role)
--    makes it impossible to link an invitation to a super_admin account.
--    Creating invitations is still application-authorized: only an
--    authorized Super Admin may do so. The table does not encode the actor's
--    authorization or require invited_by_user_id to be a Super Admin.
-- -----------------------------------------------------------------------------
CREATE TABLE admin_invitations (
  id                 BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  email              TEXT        NOT NULL,
  first_name         TEXT        NOT NULL,
  last_name          TEXT        NOT NULL,
  invited_role       TEXT        NOT NULL DEFAULT 'admin',
  token_hash         TEXT        NOT NULL UNIQUE,
  invited_by_user_id BIGINT,
  invited_by_email   TEXT        NOT NULL,
  accepted_user_id   BIGINT      UNIQUE,
  expires_at         TIMESTAMPTZ NOT NULL,
  accepted_at        TIMESTAMPTZ,
  revoked_at         TIMESTAMPTZ,
  created_at         TIMESTAMPTZ NOT NULL DEFAULT now(),

  CONSTRAINT admin_invitations_email_normalized
    CHECK (email = lower(email)),
  CONSTRAINT admin_invitations_email_not_blank
    CHECK (length(btrim(email)) > 0),
  CONSTRAINT admin_invitations_first_name_not_blank
    CHECK (length(btrim(first_name)) > 0),
  CONSTRAINT admin_invitations_last_name_not_blank
    CHECK (length(btrim(last_name)) > 0),
  CONSTRAINT admin_invitations_role_admin
    CHECK (invited_role = 'admin'),
  CONSTRAINT admin_invitations_invited_by_email_normalized
    CHECK (invited_by_email = lower(invited_by_email)),
  CONSTRAINT admin_invitations_invited_by_email_not_blank
    CHECK (length(btrim(invited_by_email)) > 0),
  CONSTRAINT admin_invitations_token_hash_not_blank
    CHECK (length(btrim(token_hash)) > 0),
  CONSTRAINT admin_invitations_expiry_after_creation
    CHECK (expires_at > created_at),
  CONSTRAINT admin_invitations_accepted_after_creation
    CHECK (accepted_at IS NULL OR accepted_at >= created_at),
  CONSTRAINT admin_invitations_revoked_after_creation
    CHECK (revoked_at IS NULL OR revoked_at >= created_at),
  CONSTRAINT admin_invitations_not_accepted_and_revoked
    CHECK (NOT (accepted_at IS NOT NULL AND revoked_at IS NOT NULL)),
  CONSTRAINT admin_invitations_accepted_pair
    CHECK ((accepted_user_id IS NULL) = (accepted_at IS NULL)),

  CONSTRAINT admin_invitations_invited_by_user_id_fkey
    FOREIGN KEY (invited_by_user_id)
    REFERENCES users(id) ON DELETE SET NULL,
  CONSTRAINT admin_invitations_accepted_user_role_fkey
    FOREIGN KEY (accepted_user_id, invited_role)
    REFERENCES users(id, role) ON DELETE RESTRICT
);

CREATE UNIQUE INDEX admin_invitations_pending_email_key
  ON admin_invitations (lower(email))
  WHERE accepted_at IS NULL AND revoked_at IS NULL;

CREATE INDEX admin_invitations_inviter_idx
  ON admin_invitations (invited_by_user_id, created_at DESC);

CREATE INDEX admin_invitations_pending_expiry_idx
  ON admin_invitations (expires_at)
  WHERE accepted_at IS NULL AND revoked_at IS NULL;

-- -----------------------------------------------------------------------------
-- 5. Doctor professional-change requests
--    Professional changes are a strict JSONB patch, not arbitrary profile JSON.
--    The database checks patch shape and foreign-key existence, but does not
--    enforce that submitted_by_user_id owns doctor_profile_id. The application
--    must authorize the doctor and enforce that ownership on every write path.
--    The only keys accepted by the database are:
--      title, bio, years_of_experience, consultation_fee, practice_location,
--      clinic_name, photo_url, languages, qualifications.
--    Specialties are stored relationally in doctor_profile_change_specialties
--    so the same uniqueness rules as doctor_specialties apply.
-- -----------------------------------------------------------------------------
CREATE FUNCTION doctor_profile_change_patch_valid(patch jsonb)
RETURNS boolean
LANGUAGE sql
IMMUTABLE
AS $$
  SELECT CASE
    WHEN patch IS NULL OR jsonb_typeof(patch) <> 'object' THEN false
    WHEN patch = '{}'::jsonb THEN false
    ELSE NOT EXISTS (
      SELECT 1
        FROM jsonb_object_keys(patch) AS key
       WHERE key NOT IN (
         'title',
         'bio',
         'years_of_experience',
         'consultation_fee',
         'practice_location',
         'clinic_name',
         'photo_url',
         'languages',
         'qualifications'
       )
    )
  END;
$$;

CREATE TABLE doctor_profile_change_requests (
  id                   BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  doctor_profile_id    BIGINT      NOT NULL,
  submitted_by_user_id BIGINT      NOT NULL,
  base_profile_updated_at TIMESTAMPTZ NOT NULL,
  proposed_profile     JSONB       NOT NULL,
  status               TEXT        NOT NULL DEFAULT 'pending',
  reviewed_by_user_id  BIGINT,
  review_notes         TEXT,
  reviewed_at          TIMESTAMPTZ,
  created_at           TIMESTAMPTZ NOT NULL DEFAULT now(),

  CONSTRAINT doctor_profile_change_requests_profile_object
    CHECK (jsonb_typeof(proposed_profile) = 'object'),
  CONSTRAINT doctor_profile_change_requests_patch_allowlist
    CHECK (doctor_profile_change_patch_valid(proposed_profile)),
  CONSTRAINT doctor_profile_change_requests_status_valid
    CHECK (status IN ('pending', 'approved', 'rejected', 'cancelled')),
  CONSTRAINT doctor_profile_change_requests_pending_shape
    CHECK (
      status <> 'pending'
      OR (reviewed_at IS NULL AND reviewed_by_user_id IS NULL)
    ),
  CONSTRAINT doctor_profile_change_requests_cancelled_shape
    CHECK (
      status <> 'cancelled'
      OR (reviewed_at IS NULL AND reviewed_by_user_id IS NULL)
    ),
  CONSTRAINT doctor_profile_change_requests_decided_shape
    CHECK (
      status NOT IN ('approved', 'rejected')
      OR (reviewed_at IS NOT NULL AND reviewed_by_user_id IS NOT NULL)
    ),
  CONSTRAINT doctor_profile_change_requests_reviewed_after_creation
    CHECK (reviewed_at IS NULL OR reviewed_at >= created_at),
  CONSTRAINT doctor_profile_change_requests_no_self_review
    CHECK (reviewed_by_user_id IS NULL OR reviewed_by_user_id <> submitted_by_user_id),
  CONSTRAINT doctor_profile_change_requests_notes_not_blank
    CHECK (review_notes IS NULL OR length(btrim(review_notes)) > 0),

  CONSTRAINT doctor_profile_change_requests_doctor_profile_id_fkey
    FOREIGN KEY (doctor_profile_id)
    REFERENCES doctor_profiles(id) ON DELETE RESTRICT,
  CONSTRAINT doctor_profile_change_requests_submitted_by_user_id_fkey
    FOREIGN KEY (submitted_by_user_id)
    REFERENCES users(id) ON DELETE RESTRICT,
  CONSTRAINT doctor_profile_change_requests_reviewed_by_user_id_fkey
    FOREIGN KEY (reviewed_by_user_id)
    REFERENCES users(id) ON DELETE RESTRICT
);

-- One open request per doctor. Cancelled and rejected requests are historical.
CREATE UNIQUE INDEX doctor_profile_change_requests_one_pending
  ON doctor_profile_change_requests (doctor_profile_id)
  WHERE status = 'pending';

CREATE INDEX doctor_profile_change_requests_status_idx
  ON doctor_profile_change_requests (status, created_at DESC);

CREATE TABLE doctor_profile_change_specialties (
  request_id   BIGINT  NOT NULL,
  specialty_id BIGINT  NOT NULL,
  is_primary   BOOLEAN NOT NULL DEFAULT false,

  CONSTRAINT doctor_profile_change_specialties_request_id_fkey
    FOREIGN KEY (request_id)
    REFERENCES doctor_profile_change_requests(id) ON DELETE RESTRICT,
  CONSTRAINT doctor_profile_change_specialties_specialty_id_fkey
    FOREIGN KEY (specialty_id)
    REFERENCES specialties(id) ON DELETE RESTRICT,

  PRIMARY KEY (request_id, specialty_id)
);

CREATE UNIQUE INDEX doctor_profile_change_specialties_one_primary
  ON doctor_profile_change_specialties (request_id)
  WHERE is_primary;

CREATE INDEX doctor_profile_change_specialties_specialty_idx
  ON doctor_profile_change_specialties (specialty_id);

-- -----------------------------------------------------------------------------
-- 6. Account deletion requests
--    The role column is a snapshot and must equal users.role at all times via
--    the composite FK. Completed requests keep the role; the users row remains
--    as an anonymized tombstone because appointments use ON DELETE RESTRICT.
-- -----------------------------------------------------------------------------
CREATE TABLE account_deletion_requests (
  id                  BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id             BIGINT      NOT NULL,
  role                TEXT        NOT NULL,
  status              TEXT        NOT NULL DEFAULT 'pending',
  reason              TEXT,
  reviewed_by_user_id BIGINT,
  review_notes        TEXT,
  reviewed_at         TIMESTAMPTZ,
  completed_at        TIMESTAMPTZ,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at          TIMESTAMPTZ NOT NULL DEFAULT now(),

  CONSTRAINT account_deletion_requests_role_valid
    CHECK (role IN ('patient', 'doctor')),
  CONSTRAINT account_deletion_requests_status_valid
    CHECK (status IN ('pending', 'cancelled', 'approved', 'rejected', 'completed')),
  CONSTRAINT account_deletion_requests_reason_not_blank
    CHECK (reason IS NULL OR length(btrim(reason)) > 0),
  CONSTRAINT account_deletion_requests_notes_not_blank
    CHECK (review_notes IS NULL OR length(btrim(review_notes)) > 0),

  CONSTRAINT account_deletion_requests_pending_shape
    CHECK (
      status <> 'pending'
      OR (
        reviewed_at IS NULL
        AND reviewed_by_user_id IS NULL
        AND completed_at IS NULL
      )
    ),
  CONSTRAINT account_deletion_requests_cancelled_shape
    CHECK (
      status <> 'cancelled'
      OR (
        reviewed_at IS NULL
        AND reviewed_by_user_id IS NULL
        AND completed_at IS NULL
      )
    ),
  CONSTRAINT account_deletion_requests_decided_shape
    CHECK (
      status NOT IN ('approved', 'rejected')
      OR (reviewed_at IS NOT NULL AND completed_at IS NULL)
    ),
  CONSTRAINT account_deletion_requests_completed_shape
    CHECK (
      status <> 'completed'
      OR (reviewed_at IS NOT NULL AND completed_at IS NOT NULL)
    ),
  CONSTRAINT account_deletion_requests_decided_requires_reviewer
    CHECK (
      status NOT IN ('approved', 'rejected')
      OR reviewed_by_user_id IS NOT NULL
    ),
  CONSTRAINT account_deletion_requests_doctor_requires_reviewer
    CHECK (status <> 'completed' OR role <> 'doctor' OR reviewed_by_user_id IS NOT NULL),
  CONSTRAINT account_deletion_requests_reviewed_after_request
    CHECK (reviewed_at IS NULL OR reviewed_at >= created_at),
  CONSTRAINT account_deletion_requests_completed_after_request
    CHECK (completed_at IS NULL OR completed_at >= created_at),
  CONSTRAINT account_deletion_requests_completed_after_review
    CHECK (
      completed_at IS NULL
      OR reviewed_at IS NULL
      OR completed_at >= reviewed_at
    ),
  CONSTRAINT account_deletion_requests_no_self_review
    CHECK (reviewed_by_user_id IS NULL OR reviewed_by_user_id <> user_id),

  CONSTRAINT account_deletion_requests_user_role_fkey
    FOREIGN KEY (user_id, role)
    REFERENCES users(id, role) ON DELETE RESTRICT,
  CONSTRAINT account_deletion_requests_reviewed_by_user_id_fkey
    FOREIGN KEY (reviewed_by_user_id)
    REFERENCES users(id) ON DELETE RESTRICT
);

-- At most one open request per user. Cancelled, rejected and completed rows are
-- historical and do not block a later request.
CREATE UNIQUE INDEX account_deletion_requests_open_key
  ON account_deletion_requests (user_id)
  WHERE status IN ('pending', 'approved');

CREATE INDEX account_deletion_requests_user_time_idx
  ON account_deletion_requests (user_id, created_at DESC);

CREATE INDEX account_deletion_requests_status_time_idx
  ON account_deletion_requests (status, created_at DESC);

CREATE INDEX account_deletion_requests_user_role_idx
  ON account_deletion_requests (user_id, role);

-- -----------------------------------------------------------------------------
-- 7. Booking eligibility
--    bookable_doctors is a read model. doctor_booking_eligible() is the
--    transaction-safe check: it takes FOR SHARE row locks on users,
--    doctor_profiles and the matching doctor_schedules row, then verifies:
--      * the patient and doctor accounts have the expected active roles;
--      * the doctor is approved;
--      * the directory status is available;
--      * duration is positive and does not wrap past midnight;
--      * the requested window is inside the doctor's schedule window.
--    Every appointment-writing backend path must call it in the same database
--    transaction as the appointment INSERT and reject false. Its locks protect
--    the checked rows until transaction end; the function alone does not stop
--    a writer from bypassing it. No trigger is added, and appointment
--    constraints and overlap behavior remain unchanged.
-- -----------------------------------------------------------------------------
CREATE VIEW bookable_doctors
WITH (security_invoker = true)
AS
SELECT
  u.id AS doctor_user_id,
  dp.id AS doctor_profile_id,
  u.first_name,
  u.last_name,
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
  dp.qualifications
FROM users AS u
JOIN doctor_profiles AS dp ON dp.user_id = u.id
WHERE u.role = 'doctor'
  AND u.status = 'active'
  AND dp.approval_status = 'approved'
  AND dp.directory_status = 'available';

-- PostgreSQL 15+ security_invoker views run underlying permission checks as
-- the querying role, rather than the view owner. Callers need SELECT privileges
-- on users and doctor_profiles (or must own them); this migration adds no
-- grants. Email is intentionally excluded from this directory projection.

CREATE FUNCTION doctor_booking_eligible(
  p_patient_user_id  BIGINT,
  p_doctor_user_id   BIGINT,
  p_scheduled_date   DATE,
  p_start_time       TIME,
  p_duration_minutes INTEGER
)
RETURNS boolean
LANGUAGE plpgsql
AS $$
DECLARE
  v_day_of_week  smallint;
  v_end_time     time;
  v_is_available boolean;
  v_window_start time;
  v_window_end   time;
  v_active_accounts bigint;
BEGIN
  IF p_patient_user_id IS NULL
     OR p_doctor_user_id IS NULL
     OR p_patient_user_id = p_doctor_user_id
     OR p_scheduled_date IS NULL
     OR p_start_time IS NULL
     OR p_duration_minutes IS NULL
     OR p_duration_minutes NOT BETWEEN 5 AND 480 THEN
    RETURN false;
  END IF;

  v_end_time := p_start_time + make_interval(mins => p_duration_minutes);

  -- A time+interval that wraps to the next day is not a same-day booking.
  IF v_end_time <= p_start_time THEN
    RETURN false;
  END IF;

  v_day_of_week := EXTRACT(ISODOW FROM p_scheduled_date)::smallint;

  -- Lock both accounts in a stable order, then the doctor profile and schedule.
  PERFORM 1
    FROM users AS u
   WHERE u.id IN (p_patient_user_id, p_doctor_user_id)
   ORDER BY u.id
   FOR SHARE;

  SELECT count(*)
    INTO v_active_accounts
    FROM users AS u
   WHERE u.status = 'active'
     AND (
       (u.id = p_patient_user_id AND u.role = 'patient')
       OR (u.id = p_doctor_user_id AND u.role = 'doctor')
     );

  IF v_active_accounts <> 2 THEN
    RETURN false;
  END IF;

  PERFORM 1
    FROM doctor_profiles AS dp
   WHERE dp.user_id = p_doctor_user_id
     AND dp.approval_status = 'approved'
     AND dp.directory_status = 'available'
   FOR SHARE;

  IF NOT FOUND THEN
    RETURN false;
  END IF;

  SELECT ds.is_available, ds.start_time, ds.end_time
    INTO v_is_available, v_window_start, v_window_end
    FROM doctor_schedules AS ds
    JOIN doctor_profiles AS dp ON dp.id = ds.doctor_id
   WHERE dp.user_id = p_doctor_user_id
     AND ds.day_of_week = v_day_of_week
   FOR SHARE OF ds;

  IF NOT FOUND
     OR v_is_available IS NOT TRUE
     OR v_window_start IS NULL
     OR v_window_end IS NULL
     OR v_window_start >= v_window_end THEN
    RETURN false;
  END IF;

  IF p_start_time < v_window_start OR v_end_time > v_window_end THEN
    RETURN false;
  END IF;

  RETURN true;
END;
$$;

-- -----------------------------------------------------------------------------
-- 8. Ledger
-- -----------------------------------------------------------------------------
INSERT INTO schema_migrations (name, applied_at)
VALUES ('0004_auth_roles_and_account_management', now());

COMMIT;
