-- =============================================================================
-- Carepoint - migration 0006: Doctor professional registration support
-- =============================================================================
-- Adds the two nullable columns that Stage 2 of the two-stage Doctor
-- registration feature needs on doctor_profiles:
--
--   education_history TEXT
--       Mandatory free-text education history, submitted by the Doctor and
--       displayed to reviewing Administrators. It sits next to the existing
--       qualifications TEXT column, which keeps covering qualifications only.
--
--   submitted_at TIMESTAMPTZ (nullable)
--       Set whenever the Doctor submits (or, after an Admin rejection,
--       resubmits) the professional profile. NULL means the profile row
--       exists - Stage 1 invitation acceptance already creates one for every
--       invited Doctor - but the Doctor has not yet completed professional
--       registration. Together with approval_status this distinguishes:
--
--         submitted_at IS NULL                  -> incomplete (Stage 1 only)
--         submitted_at NOT NULL, pending        -> awaiting Admin review
--         approval_status = 'rejected'          -> Doctor may resubmit
--         approval_status = 'approved'          -> eligible per directory rules
--
-- Booking eligibility is intentionally untouched: the public directory continues
-- to require users.status = 'active' AND approval_status = 'approved' AND
-- directory_status = 'available', so every new state above stays unbookable.
--
-- HOW TO RUN
--   psql -v ON_ERROR_STOP=1 -U carepoint_app -d carepoint ^
--     -f backend/migrations/0006_doctor_registration.sql
--
--   This file owns its transaction. Do not use psql -1.
--
-- ROLLBACK
--   backend/migrations/0006_doctor_registration_rollback.sql
--
-- PREREQUISITES
--   Migrations 0001 through 0005 must be recorded, with no later migration.
--   public.doctor_profiles must exist and must not already carry the two
--   columns.
-- =============================================================================

BEGIN;

DO $$
DECLARE
  missing_prerequisites text;
  unexpected_migrations text;
  ledger_name_type text;
  ledger_applied_at_type text;
  ledger_name_not_null boolean;
  ledger_applied_at_not_null boolean;
  ledger_name_is_primary_key boolean;
  education_history_present boolean;
  submitted_at_present boolean;
BEGIN
  IF to_regclass('public.schema_migrations') IS NULL THEN
    RAISE EXCEPTION
      '0006 preflight: public.schema_migrations is missing';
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
      '0006 preflight: schema_migrations has an unexpected structure';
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
      '0006 preflight: schema_migrations.name must be the primary key';
  END IF;

  SELECT string_agg(required.name, ', ' ORDER BY required.name)
    INTO missing_prerequisites
    FROM (VALUES
      ('0001_initial_schema'),
      ('0002_seed_specialties'),
      ('0003_auth'),
      ('0004_auth_roles_and_account_management'),
      ('0005_auth_session_two_factor_ordering_fix')
    ) AS required(name)
   WHERE NOT EXISTS (
     SELECT 1
       FROM public.schema_migrations AS applied
      WHERE applied.name = required.name
   );

  IF missing_prerequisites IS NOT NULL THEN
    RAISE EXCEPTION
      '0006 preflight: prerequisite migration(s) are not recorded: %',
      missing_prerequisites;
  END IF;

  SELECT string_agg(name, ', ' ORDER BY name)
    INTO unexpected_migrations
    FROM public.schema_migrations
   WHERE name NOT IN (
      '0001_initial_schema',
      '0002_seed_specialties',
      '0003_auth',
      '0004_auth_roles_and_account_management',
      '0005_auth_session_two_factor_ordering_fix'
    );

  IF unexpected_migrations IS NOT NULL THEN
    RAISE EXCEPTION
      '0006 preflight: unexpected or later migration(s) recorded: %',
      unexpected_migrations;
  END IF;

  IF EXISTS (
    SELECT 1
      FROM public.schema_migrations
     WHERE name = '0006_doctor_registration'
  ) THEN
    RAISE EXCEPTION
      '0006 preflight: this migration is already recorded';
  END IF;

  IF to_regclass('public.doctor_profiles') IS NULL THEN
    RAISE EXCEPTION
      '0006 preflight: public.doctor_profiles is missing';
  END IF;

  SELECT EXISTS (
    SELECT 1
      FROM pg_attribute AS a
     WHERE a.attrelid = 'public.doctor_profiles'::regclass
       AND a.attname = 'education_history'
       AND a.attnum > 0
       AND NOT a.attisdropped
  )
    INTO education_history_present;

  SELECT EXISTS (
    SELECT 1
      FROM pg_attribute AS a
     WHERE a.attrelid = 'public.doctor_profiles'::regclass
       AND a.attname = 'submitted_at'
       AND a.attnum > 0
       AND NOT a.attisdropped
  )
    INTO submitted_at_present;

  IF education_history_present OR submitted_at_present THEN
    RAISE EXCEPTION
      '0006 preflight: doctor_profiles already carries the target column(s)';
  END IF;
END;
$$;

ALTER TABLE public.doctor_profiles
  ADD COLUMN education_history TEXT,
  ADD COLUMN submitted_at TIMESTAMPTZ;

INSERT INTO public.schema_migrations (name, applied_at)
VALUES ('0006_doctor_registration', now());

COMMIT;
