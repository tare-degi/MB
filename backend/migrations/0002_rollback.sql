-- =============================================================================
-- Carepoint — rollback for migration 0002 (specialty catalogue seed)
-- =============================================================================
-- WHAT THIS DOES, IN PLAIN LANGUAGE:
--   This script DELETES the 22 specialty rows that migration 0002 seeded:
--   Cardiology, Dermatology, Pediatrics, Neurology, Dentistry, General
--   Medicine, Orthopedics, Ophthalmology, Psychiatry, Gynecology, General
--   Surgery, Infectious Diseases, Pulmonology, Gastroenterology,
--   Endocrinology, Nephrology, Oncology, Urology, Rheumatology, Anesthesiology,
--   Emergency Medicine and Physical Medicine & Rehabilitation.
--
--   It deletes ONLY those rows, matched by their approved slugs. Every other
--   row in `specialties` is left alone, and no other table is touched.
--
--   It also removes the `0002_seed_specialties` row from the migration ledger,
--   so the ledger once again matches what is actually applied. Removing that
--   row is safe: it is the last statement, and it runs inside the same
--   transaction as the deletes.
--
--   THE DELETES ARE PERMANENT. If you have not taken a backup, the catalogue
--   is gone. The API will keep working and will simply return an empty
--   catalogue until migration 0002 is applied again.
--
-- HOW TO RUN (use the application role, against the carepoint database):
--   psql -U carepoint_app -d carepoint -1 -f backend/migrations/0002_rollback.sql
--
--   (With -1 the whole file runs as a single transaction: if the guard below
--   blocks it, or a delete fails, nothing at all is deleted.)
--
-- BEFORE YOU RUN THIS: take a backup, for example
--   pg_dump -U postgres -d carepoint -Fc -f carepoint-before-rollback.dump
--
-- Database/role summary used by this project:
--   * database : carepoint        * app role : carepoint_app   * admin : postgres
--
-- FOUR SAFETY MEASURES are built in below:
--   1. A GUARD that refuses to run unless migration 0002_seed_specialties is
--      recorded as applied, so this rollback always has a seeded catalogue to
--      remove and can never half-apply itself.
--   2. A GUARD that refuses to run once a later migration has been applied, so
--      this rollback cannot remove things later migrations depend on.
--   3. No CASCADE keyword. The `specialties` table is referenced by
--      `doctor_specialties.specialty_id` and `appointments.specialty_id`, both
--      with ON DELETE RESTRICT. If a doctor or an appointment still points at
--      one of these specialties, PostgreSQL raises an error and the whole
--      transaction is rolled back — the referenced specialty is never removed
--      and no dependent row is touched. That is intentional: it is better to
--      keep a catalogue row than to silently break a doctor profile or a
--      booked appointment.
--   4. The delete is addressed by SLUG, never by id, and only for the 22
--      approved slugs, so unrelated catalogue rows cannot be caught by it.
--
-- LIMITATIONS OF THE GUARD (please read):
--   * It only knows about migrations that recorded themselves in
--     `schema_migrations`. A table created by hand by a DBA, or by a tool that
--     does not write to that table, is invisible to the guard.
--   * It checks migration NAMES, not real dependencies.
--   * It does not protect data. If the guard passes, the 22 seeded rows are
--     still deleted — that is the stated purpose above. Always take a backup
--     first.
--   * It cannot protect a row that this migration did not create. If a
--     specialty with one of these 22 slugs already existed before 0002 ran,
--     0002 left it untouched — and this rollback will delete it anyway,
--     because it is matched by slug.
--   * A specialty whose slug was changed after 0002 ran is NOT matched by the
--     delete below and will survive the rollback.
--   * It reads `schema_migrations`; if that table itself is missing (for
--     example this rollback was partly run before), the guard query would fail
--     and the whole transaction rolls back, which is the safe outcome.
-- =============================================================================

BEGIN;

-- -----------------------------------------------------------------------------
-- GUARD 1: stop if any migration other than 0001 and 0002 has been recorded as
-- applied. RAISE EXCEPTION aborts the transaction, so with -1 nothing is
-- deleted.
--
-- Both earlier migrations are excluded by name. Migration 0001 is EARLIER, not
-- later, so it must not count as a blocker — its ledger row is always present
-- once the schema exists. Only migrations numbered after 0002 (or entries with
-- an unexpected name) can stop this rollback.
--
-- GUARD 2, in the same block, additionally requires that 0002 itself was
-- applied.
--
-- GUARD 1 is checked first on purpose: when a later migration is present its
-- message names the offending migrations, which is the more useful thing to
-- say. GUARD 2 then covers the remaining case, where the ledger holds nothing
-- but 0001.
-- -----------------------------------------------------------------------------
DO $$
DECLARE
  later_migrations text;
  migration_applied boolean;
BEGIN
  SELECT string_agg(name, ', ' ORDER BY name)
    INTO later_migrations
    FROM schema_migrations
   WHERE name NOT IN ('0001_initial_schema', '0002_seed_specialties');

  IF later_migrations IS NOT NULL THEN
    RAISE EXCEPTION
      'Rollback 0002 refused: later migrations are recorded as applied (%). '
      'Removing the seeded specialty catalogue now could remove rows those '
      'migrations depend on. Roll those migrations back first, or review them '
      'before forcing this rollback.',
      later_migrations
      USING HINT = 'To inspect what is applied: SELECT name FROM schema_migrations ORDER BY name;';
  END IF;

  -- GUARD 2: this rollback only makes sense if migration 0002 was applied. If
  -- its ledger row is missing, there is no seeded catalogue to remove, and
  -- running the deletes could remove rows that this migration never created.
  SELECT EXISTS (
           SELECT 1
             FROM schema_migrations
            WHERE name = '0002_seed_specialties'
         )
    INTO migration_applied;

  IF NOT migration_applied THEN
    RAISE EXCEPTION
      'Rollback 0002 refused: migration 0002_seed_specialties is not recorded as applied in schema_migrations, so there is no seeded catalogue to remove. Nothing was changed.',
      USING HINT = 'To inspect what is applied: SELECT name FROM schema_migrations ORDER BY name;';
  END IF;
END
$$;

-- -----------------------------------------------------------------------------
-- Delete only the 22 catalogue entries introduced by migration 0002, matched by
-- their approved slugs. No CASCADE: a specialty that a doctor profile or an
-- appointment still references raises an error and rolls the whole transaction
-- back, instead of silently removing a referenced row.
-- -----------------------------------------------------------------------------
DELETE FROM specialties
 WHERE slug = ANY (ARRAY[
   'cardiology',
   'dermatology',
   'pediatrics',
   'neurology',
   'dentistry',
   'general-medicine',
   'orthopedics',
   'ophthalmology',
   'psychiatry',
   'gynecology',
   'general-surgery',
   'infectious-diseases',
   'pulmonology',
   'gastroenterology',
   'endocrinology',
   'nephrology',
   'oncology',
   'urology',
   'rheumatology',
   'anesthesiology',
   'emergency-medicine',
   'physical-medicine-rehabilitation'
 ]);

-- Remove this migration's ledger row, so the ledger reflects that migration
-- 0002 is no longer applied. This is the last statement in the transaction.
DELETE FROM schema_migrations WHERE name = '0002_seed_specialties';

COMMIT;
