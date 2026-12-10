-- =============================================================================
-- Carepoint - migration 0005: correct Admin 2FA session timestamp ordering
-- =============================================================================
-- Removes only the invalid constraint that requires OTP verification to occur
-- at or after session creation. OTP verification necessarily precedes session
-- creation; the application continues to require verified OTP evidence and
-- rejects future-dated 2FA timestamps.
--
-- HOW TO RUN
--   psql -v ON_ERROR_STOP=1 -U carepoint_app -d carepoint ^
--     -f backend/migrations/0005_auth_session_two_factor_ordering_fix.sql
--
--   This file owns its transaction. Do not use psql -1.
--
-- PREREQUISITES
--   Migrations 0001 through 0004 must be recorded, with no later migration.
--   The expected constraint must exist on public.auth_sessions with its
--   original definition. This migration intentionally has no rollback: adding
--   the invalid timestamp-order constraint back would reject valid sessions.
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
  constraint_definition text;
  two_factor_type text;
  created_at_type text;
  two_factor_not_null boolean;
  created_at_not_null boolean;
BEGIN
  IF to_regclass('public.schema_migrations') IS NULL THEN
    RAISE EXCEPTION
      '0005 preflight: public.schema_migrations is missing';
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
      '0005 preflight: schema_migrations has an unexpected structure';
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
      '0005 preflight: schema_migrations.name must be the primary key';
  END IF;

  SELECT string_agg(required.name, ', ' ORDER BY required.name)
    INTO missing_prerequisites
    FROM (VALUES
      ('0001_initial_schema'),
      ('0002_seed_specialties'),
      ('0003_auth'),
      ('0004_auth_roles_and_account_management')
    ) AS required(name)
   WHERE NOT EXISTS (
     SELECT 1
       FROM public.schema_migrations AS applied
      WHERE applied.name = required.name
   );

  IF missing_prerequisites IS NOT NULL THEN
    RAISE EXCEPTION
      '0005 preflight: prerequisite migration(s) are not recorded: %',
      missing_prerequisites;
  END IF;

  SELECT string_agg(name, ', ' ORDER BY name)
    INTO unexpected_migrations
    FROM public.schema_migrations
   WHERE name NOT IN (
     '0001_initial_schema',
     '0002_seed_specialties',
     '0003_auth',
     '0004_auth_roles_and_account_management'
   );

  IF unexpected_migrations IS NOT NULL THEN
    RAISE EXCEPTION
      '0005 preflight: unexpected or later migration(s) recorded: %',
      unexpected_migrations;
  END IF;

  IF EXISTS (
    SELECT 1
      FROM public.schema_migrations
     WHERE name = '0005_auth_session_two_factor_ordering_fix'
  ) THEN
    RAISE EXCEPTION
      '0005 preflight: corrective migration is already recorded';
  END IF;

  IF to_regclass('public.auth_sessions') IS NULL THEN
    RAISE EXCEPTION
      '0005 preflight: public.auth_sessions is missing';
  END IF;

  SELECT format_type(a.atttypid, a.atttypmod), a.attnotnull
    INTO two_factor_type, two_factor_not_null
    FROM pg_attribute AS a
   WHERE a.attrelid = 'public.auth_sessions'::regclass
     AND a.attname = 'two_factor_at'
     AND a.attnum > 0
     AND NOT a.attisdropped;

  SELECT format_type(a.atttypid, a.atttypmod), a.attnotnull
    INTO created_at_type, created_at_not_null
    FROM pg_attribute AS a
   WHERE a.attrelid = 'public.auth_sessions'::regclass
     AND a.attname = 'created_at'
     AND a.attnum > 0
     AND NOT a.attisdropped;

  IF two_factor_type IS DISTINCT FROM 'timestamp with time zone'
     OR two_factor_not_null IS DISTINCT FROM false
     OR created_at_type IS DISTINCT FROM 'timestamp with time zone'
     OR created_at_not_null IS DISTINCT FROM true THEN
    RAISE EXCEPTION
      '0005 preflight: auth_sessions timestamp columns have an unexpected structure';
  END IF;

  SELECT pg_get_constraintdef(c.oid, true)
    INTO constraint_definition
    FROM pg_constraint AS c
   WHERE c.conrelid = 'public.auth_sessions'::regclass
     AND c.conname = 'auth_sessions_two_factor_after_creation'
     AND c.contype = 'c'
     AND c.convalidated;

  IF constraint_definition IS DISTINCT FROM
     'CHECK (two_factor_at IS NULL OR two_factor_at >= created_at)' THEN
    RAISE EXCEPTION
      '0005 preflight: auth_sessions_two_factor_after_creation is missing or has an unexpected definition';
  END IF;
END;
$$;

ALTER TABLE public.auth_sessions
  DROP CONSTRAINT auth_sessions_two_factor_after_creation;

INSERT INTO public.schema_migrations (name, applied_at)
VALUES ('0005_auth_session_two_factor_ordering_fix', now());

COMMIT;
