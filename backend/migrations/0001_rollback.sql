-- =============================================================================
-- Carepoint — rollback for migration 0001
-- =============================================================================
-- WHAT THIS DOES, IN PLAIN LANGUAGE:
--   This script DROPS EIGHT tables created by migration 0001 — the seven
--   Carepoint application tables plus the `schema_migrations` ledger — and WITH
--   THEM EVERY ROW OF DATA THEY CONTAIN: all users, patient and doctor
--   profiles, specialties, weekly schedules, appointments and the migration
--   ledger itself. The data is NOT archived anywhere by this script. If you
--   have not taken a backup, that data is gone permanently.
--
--   Run it only when you deliberately want to undo migration 0001, for example
--   on a local development machine while the schema is still changing.
--
-- HOW TO RUN (use the application role, against the carepoint database):
--   psql -U carepoint_app -d carepoint -1 -f backend/migrations/0001_rollback.sql
--
--   (With -1 the whole file runs as a single transaction: if the guard below
--   blocks it, or a drop fails, nothing at all is deleted.)
--
-- BEFORE YOU RUN THIS: take a backup, for example
--   pg_dump -U postgres -d carepoint -Fc -f carepoint-before-rollback.dump
--
-- Database/role summary used by this project:
--   * database : carepoint        * app role : carepoint_app   * admin : postgres
--
-- TWO SAFETY MEASURES are built in below:
--   1. A GUARD that refuses to run once a later migration has been applied, so
--      this rollback cannot remove things later migrations depend on.
--   2. No CASCADE keyword. Tables are dropped in reverse dependency order
--      (children before parents), which is enough for this schema. Without
--      CASCADE, if anything unexpected still depends on a table, PostgreSQL
--      raises an error and the whole transaction is rolled back instead of
--      quietly deleting the dependent object.
--
-- LIMITATIONS OF THE GUARD (please read):
--   * It only knows about migrations that recorded themselves in
--     `schema_migrations`. A table created by hand by a DBA, or by a tool that
--     does not write to that table, is invisible to the guard.
--   * It checks migration NAMES, not dependencies. A later migration that
--     happened to add a column to one of these seven tables would be ignored by
--     the guard, because dropping the table removes that column anyway.
--   * It cannot protect against a later migration that intentionally dropped
--     its own ledger row.
--   * It does not protect data. If the guard passes, all rows in these tables
--     are still deleted — that is the stated purpose above. Always take a
--     backup first.
--   * If the guard's message appears, the correct response is to review what
--     the later migrations added, not to delete their ledger rows.
--   * The guard reads `schema_migrations`; if that table itself is already gone
--     (for example this rollback was partly run before), the guard query would
--     fail and the whole transaction rolls back, which is the safe outcome.
-- =============================================================================

BEGIN;

-- -----------------------------------------------------------------------------
-- GUARD: stop if any migration other than 0001 has been recorded as applied.
-- RAISE EXCEPTION aborts the transaction, so with -1 nothing is dropped.
-- -----------------------------------------------------------------------------
DO $$
DECLARE
  later_migrations text;
BEGIN
  SELECT string_agg(name, ', ' ORDER BY name)
    INTO later_migrations
    FROM schema_migrations
   WHERE name <> '0001_initial_schema';

  IF later_migrations IS NOT NULL THEN
    RAISE EXCEPTION
      'Rollback 0001 refused: later migrations are recorded as applied (%). '
      'Rolling back now could remove tables, columns or constraints those '
      'migrations depend on. Roll those migrations back first, or review them '
      'before forcing this rollback.',
      later_migrations
      USING HINT = 'To inspect what is applied: SELECT name FROM schema_migrations ORDER BY name;';
  END IF;
END
$$;

-- -----------------------------------------------------------------------------
-- Drop the tables created by migration 0001, children before parents.
-- This DELETES ALL DATA in them. No CASCADE: a leftover dependency raises an
-- error and rolls everything back rather than silently dropping other objects.
-- -----------------------------------------------------------------------------
DROP TABLE IF EXISTS appointments;
DROP TABLE IF EXISTS doctor_schedules;
DROP TABLE IF EXISTS doctor_specialties;
DROP TABLE IF EXISTS doctor_profiles;
DROP TABLE IF EXISTS patient_profiles;
DROP TABLE IF EXISTS specialties;
DROP TABLE IF EXISTS users;
DROP TABLE IF EXISTS schema_migrations;

COMMIT;
