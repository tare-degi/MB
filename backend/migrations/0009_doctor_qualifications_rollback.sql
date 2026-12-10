-- =============================================================================
-- Carepoint - rollback for migration 0009: Doctor Qualifications workflow
-- =============================================================================
-- WHAT THIS REMOVES (0009 objects only)
--   Tables:
--     * public.doctor_qualification_reviews
--     * public.doctor_qualification_submission_documents
--     * public.doctor_qualification_documents
--     * public.doctor_qualification_experience_entries
--     * public.doctor_qualification_education_entries
--     * public.doctor_qualification_submission_specialties
--     * public.doctor_qualification_submissions
--   Trigger functions:
--     * public.doctor_qualification_submissions_before_write()
--     * public.doctor_qualification_submission_specialties_before_write()
--     * public.doctor_qualification_education_entries_before_write()
--     * public.doctor_qualification_experience_entries_before_write()
--     * public.doctor_qualification_documents_before_write()
--     * public.doctor_qualification_submission_documents_before_write()
--     * public.doctor_qualification_reviews_before_write()
--     * public.doctor_qualification_check_review_consistency()
--     * public.doctor_qualification_check_declaration_consistency()
--     * public.doctor_qualification_check_specialty_consistency()
--   Ledger row:
--     * public.schema_migrations.name = '0009_doctor_qualifications'
--
-- SAFETY
--   * Refuses to run if 0009 is not recorded.
--   * Refuses to run if later/unknown migrations are recorded.
--   * Refuses to run when qualification history/data exists, because dropping
--     0009 objects would destroy submissions, reviews, declaration history,
--     document metadata, and historical associations.
--   * Fails safely if expected 0009 tables, routines, or ledger shape are not
--     present in the expected form.
--   * Uses RESTRICT table drops (no CASCADE) and removes only 0009-owned objects.
--
-- WHAT IT DOES NOT TOUCH
--   It never modifies doctor_profiles, doctor_specialties, users, specialties,
--   invitations, public doctor directory/photo delivery, appointments, audit
--   tables, or existing doctor_profile_change_requests* tables/logic.
--
-- CONSEQUENCE
--   A successful rollback removes the Doctor Qualifications schema and all
--   qualification history stored in these 0009 tables. It does not remove any
--   private document files that may have been stored by future application
--   code; those operational artifacts must be handled separately and safely.
--
-- LIVE DATABASE / LEDGER WARNING
--   This file checks the recorded schema_migrations ledger only. It does not
--   verify live database state outside that ledger and must not be executed
--   without separate explicit authorization.
--
-- HOW TO RUN (future, separately authorized only)
--   psql -v ON_ERROR_STOP=1 -U carepoint_app -d carepoint ^
--     -f backend/migrations/0009_doctor_qualifications_rollback.sql
--
--   This file owns its transaction. Do not use psql -1.
-- =============================================================================

BEGIN;

DO $preflight$
DECLARE
  unexpected_migrations text;
  missing_tables text;
  missing_routines text;
  history_present boolean := false;
  row_count bigint;
  ledger_name_type text;
  ledger_applied_at_type text;
  ledger_name_not_null boolean;
  ledger_applied_at_not_null boolean;
  ledger_name_is_primary_key boolean;
BEGIN
  IF to_regclass('public.schema_migrations') IS NULL THEN
    RAISE EXCEPTION '0009 rollback: public.schema_migrations is missing';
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
    RAISE EXCEPTION '0009 rollback: schema_migrations has an unexpected structure';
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
  ) INTO ledger_name_is_primary_key;

  IF NOT ledger_name_is_primary_key THEN
    RAISE EXCEPTION '0009 rollback: schema_migrations.name must be the primary key';
  END IF;

  IF NOT EXISTS (
    SELECT 1 FROM public.schema_migrations WHERE name = '0009_doctor_qualifications'
  ) THEN
    RAISE EXCEPTION '0009 rollback: migration 0009 is not recorded';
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
      '0007_doctor_notifications',
      '0008_doctor_reviews',
      '0009_doctor_qualifications'
    );

  IF unexpected_migrations IS NOT NULL THEN
    RAISE EXCEPTION '0009 rollback: later or unknown migration(s) are recorded: %', unexpected_migrations;
  END IF;

  SELECT string_agg(expected.rel_name, ', ' ORDER BY expected.rel_name)
    INTO missing_tables
    FROM (VALUES
      ('doctor_qualification_submissions'),
      ('doctor_qualification_submission_specialties'),
      ('doctor_qualification_education_entries'),
      ('doctor_qualification_experience_entries'),
      ('doctor_qualification_documents'),
      ('doctor_qualification_submission_documents'),
      ('doctor_qualification_reviews')
    ) AS expected(rel_name)
   WHERE to_regclass('public.' || expected.rel_name) IS NULL;

  IF missing_tables IS NOT NULL THEN
    RAISE EXCEPTION '0009 rollback: expected 0009 table(s) are missing: %', missing_tables;
  END IF;

  SELECT string_agg(expected.proname, ', ' ORDER BY expected.proname)
    INTO missing_routines
    FROM (VALUES
      ('doctor_qualification_submissions_before_write'),
      ('doctor_qualification_submission_specialties_before_write'),
      ('doctor_qualification_education_entries_before_write'),
      ('doctor_qualification_experience_entries_before_write'),
      ('doctor_qualification_documents_before_write'),
      ('doctor_qualification_submission_documents_before_write'),
      ('doctor_qualification_reviews_before_write'),
      ('doctor_qualification_check_review_consistency'),
      ('doctor_qualification_check_declaration_consistency'),
      ('doctor_qualification_check_specialty_consistency')
    ) AS expected(proname)
   WHERE NOT EXISTS (
     SELECT 1
       FROM pg_proc AS p
       JOIN pg_namespace AS n ON n.oid = p.pronamespace
      WHERE n.nspname = 'public'
        AND p.proname = expected.proname
   );

  IF missing_routines IS NOT NULL THEN
    RAISE EXCEPTION '0009 rollback: expected 0009 routine(s) are missing: %', missing_routines;
  END IF;

  -- Acquire ACCESS EXCLUSIVE locks on all seven 0009 tables in an explicit,
  -- consistent order before history/data checks. Locks are held until COMMIT/
  -- ROLLBACK, preventing concurrent inserts between the data check and DROP TABLE.
  LOCK TABLE
    public.doctor_qualification_submissions,
    public.doctor_qualification_submission_specialties,
    public.doctor_qualification_education_entries,
    public.doctor_qualification_experience_entries,
    public.doctor_qualification_documents,
    public.doctor_qualification_submission_documents,
    public.doctor_qualification_reviews
  IN ACCESS EXCLUSIVE MODE;

  FOR row_count IN
    EXECUTE $q$
      SELECT count(*) FROM public.doctor_qualification_reviews
      UNION ALL SELECT count(*) FROM public.doctor_qualification_submission_documents
      UNION ALL SELECT count(*) FROM public.doctor_qualification_documents
      UNION ALL SELECT count(*) FROM public.doctor_qualification_experience_entries
      UNION ALL SELECT count(*) FROM public.doctor_qualification_education_entries
      UNION ALL SELECT count(*) FROM public.doctor_qualification_submission_specialties
      UNION ALL SELECT count(*) FROM public.doctor_qualification_submissions
    $q$
  LOOP
    IF row_count > 0 THEN
      history_present := true;
      EXIT;
    END IF;
  END LOOP;

  IF history_present THEN
    RAISE EXCEPTION '0009 rollback: qualification history/data exists; dropping 0009 objects would be destructive';
  END IF;
END;
$preflight$;

-- Drop tables in dependency order (RESTRICT). Triggers/indexes/constraints owned
-- by these tables are removed with the tables; routines are removed afterward.
DROP TABLE public.doctor_qualification_reviews;
DROP TABLE public.doctor_qualification_submission_documents;
DROP TABLE public.doctor_qualification_documents;
DROP TABLE public.doctor_qualification_experience_entries;
DROP TABLE public.doctor_qualification_education_entries;
DROP TABLE public.doctor_qualification_submission_specialties;
DROP TABLE public.doctor_qualification_submissions;

DROP FUNCTION public.doctor_qualification_check_specialty_consistency();
DROP FUNCTION public.doctor_qualification_check_declaration_consistency();
DROP FUNCTION public.doctor_qualification_check_review_consistency();
DROP FUNCTION public.doctor_qualification_reviews_before_write();
DROP FUNCTION public.doctor_qualification_submission_documents_before_write();
DROP FUNCTION public.doctor_qualification_documents_before_write();
DROP FUNCTION public.doctor_qualification_experience_entries_before_write();
DROP FUNCTION public.doctor_qualification_education_entries_before_write();
DROP FUNCTION public.doctor_qualification_submission_specialties_before_write();
DROP FUNCTION public.doctor_qualification_submissions_before_write();

DELETE FROM public.schema_migrations
 WHERE name = '0009_doctor_qualifications';

COMMIT;
