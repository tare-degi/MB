-- =============================================================================
-- Carepoint - migration 0007 rollback: Doctor notifications support
-- =============================================================================

BEGIN;

DO $$
DECLARE
  unexpected_migrations text;
BEGIN
  IF to_regclass('public.schema_migrations') IS NULL THEN
    RAISE EXCEPTION
      '0007 rollback: public.schema_migrations is missing';
  END IF;

  IF NOT EXISTS (
    SELECT 1
      FROM public.schema_migrations
     WHERE name = '0007_doctor_notifications'
  ) THEN
    RAISE EXCEPTION
      '0007 rollback: this migration is not recorded';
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
      '0006_doctor_registration',
      '0007_doctor_notifications'
    );

  IF unexpected_migrations IS NOT NULL THEN
    RAISE EXCEPTION
      '0007 rollback: unexpected or later migration(s) recorded: %',
      unexpected_migrations;
  END IF;
END;
$$;

DELETE FROM public.doctor_notifications;
DROP TABLE IF EXISTS public.doctor_notifications;

DELETE FROM public.schema_migrations
 WHERE name = '0007_doctor_notifications';

COMMIT;
