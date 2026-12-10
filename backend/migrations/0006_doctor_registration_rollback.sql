-- =============================================================================
-- Carepoint - rollback for migration 0006
-- =============================================================================
-- WHAT THIS DOES
--   Drops the education_history and submitted_at columns that 0006 added to
--   public.doctor_profiles and removes the 0006 ledger row. Nothing else is
--   touched.
--
-- SAFETY
--   * refuses to run if 0006 is not recorded;
--   * refuses to run if a later migration is recorded;
--   * verifies schema_migrations.name and schema_migrations.applied_at exist
--     before using applied_at;
--   * verifies schema_migrations.name is the primary key;
--   * verifies both target columns exist with their expected types before
--     dropping anything;
--   * refuses to run when a Doctor has already stored professional
--     registration data (education_history or submitted_at is set), because
--     dropping the columns would silently destroy that submission;
--   * does not use cascading deletes.
--
-- WHAT IT DOES NOT DO
--   It never touches 0001-0005 objects, users, specialties, doctor_specialties,
--   or appointment-related data.
--
-- HOW TO RUN
--   psql -v ON_ERROR_STOP=1 -U carepoint_app -d carepoint ^
--     -f backend/migrations/0006_doctor_registration_rollback.sql
--
--   This file owns its transaction. Do not use psql -1.
-- =============================================================================

BEGIN;

-- -----------------------------------------------------------------------------
-- 0. Verify the ledger shape before referencing applied_at.
-- -----------------------------------------------------------------------------
DO $$
DECLARE
  ledger_name_type text;
  ledger_applied_at_type text;
  ledger_name_not_null boolean;
  ledger_applied_at_not_null boolean;
  ledger_name_is_primary_key boolean;
BEGIN
  IF to_regclass('public.schema_migrations') IS NULL THEN
    RAISE EXCEPTION
      '0006 rollback: public.schema_migrations is missing';
  END IF;

  SELECT format_type(a.atttypid, a.atttypmod), a.attnotnull
    INTO ledger_name_type, ledger_name_not_null
   FROM pg_attribute AS a
   WHERE a.attrelid = 'public.schema_migrations'::regclass
    AND a.attname = 'name'
    AND a.attnum > 0
    AND NOT a.attisdropped;

  SELECT format_type(a.atttypid, a.atttypmod), a.attnotnull
    INTO ledger_applied_at_type, ledger_applied_at_not_null
   FROM pg_attribute AS a
   WHERE a.attrelid = 'public.schema_migrations'::regclass
    AND a.attname = 'applied_at'
    AND a.attnum > 0
    AND NOT a.attisdropped;

  IF ledger_name_type IS DISTINCT FROM 'text'
     OR ledger_name_not_null IS DISTINCT FROM true
     OR ledger_applied_at_type IS DISTINCT FROM 'timestamp with time zone'
     OR ledger_applied_at_not_null IS DISTINCT FROM true THEN
    RAISE EXCEPTION
      '0006 rollback: schema_migrations has an unexpected structure';
  END IF;

  SELECT EXISTS (
    SELECT 1
      FROM pg_constraint AS c
     WHERE c.conrelid = 'public.schema_migrations'::regclass
       AND c.contype = 'p'
       AND c.conkey = ARRAY[
         (SELECT a.attnum
            FROM pg_attribute AS a
           WHERE a.attrelid = 'public.schema_migrations'::regclass
             AND a.attname = 'name')
       ]
  )
    INTO ledger_name_is_primary_key;

  IF NOT ledger_name_is_primary_key THEN
    RAISE EXCEPTION
      '0006 rollback: schema_migrations.name must be the primary key';
  END IF;
END;
$$;

-- -----------------------------------------------------------------------------
-- 1. Verify prerequisites and the absence of later migrations.
-- -----------------------------------------------------------------------------
DO $$
DECLARE
  unexpected_migrations text;
BEGIN
  IF NOT EXISTS (
    SELECT 1
      FROM public.schema_migrations
     WHERE name = '0006_doctor_registration'
  ) THEN
    RAISE EXCEPTION
      '0006 rollback: migration 0006 is not recorded';
  END IF;

  SELECT string_agg(name, ', ' ORDER BY name)
    INTO unexpected_migrations
    FROM public.schema_migrations
   WHERE name NOT IN (
      '0001_initial_schema',
      '0002_seed_specialties',
      '0003_auth',
      '0004_auth_roles_and_account_management',
      '0005_auth_session_two_factor_ordering_fix',
      '0006_doctor_registration'
    );

  IF unexpected_migrations IS NOT NULL THEN
    RAISE EXCEPTION
      '0006 rollback: later or unknown migration(s) are recorded: %',
      unexpected_migrations;
  END IF;
END;
$$;

-- -----------------------------------------------------------------------------
-- 2. Verify the target columns exist with the expected types and that no
--    Doctor has stored professional registration data yet.
-- -----------------------------------------------------------------------------
DO $$
DECLARE
  education_history_type text;
  submitted_at_type text;
  submissions_present bigint;
BEGIN
  IF to_regclass('public.doctor_profiles') IS NULL THEN
    RAISE EXCEPTION
      '0006 rollback: public.doctor_profiles is missing';
  END IF;

  SELECT format_type(a.atttypid, a.atttypmod)
    INTO education_history_type
   FROM pg_attribute AS a
   WHERE a.attrelid = 'public.doctor_profiles'::regclass
    AND a.attname = 'education_history'
    AND a.attnum > 0
    AND NOT a.attisdropped;

  SELECT format_type(a.atttypid, a.atttypmod)
    INTO submitted_at_type
   FROM pg_attribute AS a
   WHERE a.attrelid = 'public.doctor_profiles'::regclass
    AND a.attname = 'submitted_at'
    AND a.attnum > 0
    AND NOT a.attisdropped;

  IF education_history_type IS DISTINCT FROM 'text'
     OR submitted_at_type IS DISTINCT FROM 'timestamp with time zone' THEN
    RAISE EXCEPTION
      '0006 rollback: doctor_profiles target columns are missing or have an unexpected structure';
  END IF;

  SELECT count(*)
    INTO submissions_present
    FROM public.doctor_profiles
   WHERE education_history IS NOT NULL
      OR submitted_at IS NOT NULL;

  IF submissions_present > 0 THEN
    RAISE EXCEPTION
      '0006 rollback: % doctor_profiles row(s) hold professional registration data; dropping the columns would be destructive',
      submissions_present;
  END IF;
END;
$$;

ALTER TABLE public.doctor_profiles
  DROP COLUMN education_history,
  DROP COLUMN submitted_at;

DELETE FROM public.schema_migrations
 WHERE name = '0006_doctor_registration';

COMMIT;
