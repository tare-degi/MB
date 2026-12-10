-- =============================================================================
-- Carepoint — specialty catalogue seed (migration 0002)
-- =============================================================================
-- Seeds the approved Carepoint specialty catalogue: 22 rows — the 10 existing
-- specialties that were already active in the frontend catalogue, plus the 12
-- approved additions.
--
-- WHAT THIS DOES, IN PLAIN LANGUAGE:
--   Inserts the 22 approved specialties into the `specialties` table. It only
--   ever INSERTS. It never updates a row, never deletes a row, and never
--   changes the structure of the table.
--
-- HOW TO RUN THIS MIGRATION:
--   Use the application role, carepoint_app, against the carepoint database:
--
--     psql -U carepoint_app -d carepoint -1 -f backend/migrations/0002_seed_specialties.sql
--
--   (With -1, the whole file runs as a single transaction: if any statement
--   fails, every change is undone and the database is left untouched.)
--
-- PREREQUISITE:
--   Migration 0001 must already be applied. This migration records itself in
--   the `schema_migrations` ledger that 0001 creates; if the ledger table does
--   not exist, the transaction is rolled back and nothing is inserted.
--
-- NO ADMINISTRATOR STEP IS NEEDED. Migration 0001 had to be preceded by an
-- administrator installing the btree_gist extension, because that extension
-- backs the appointment overlap rule. This migration is a plain INSERT into a
-- table that carepoint_app already owns, so it needs no extension, no
-- superuser and no additional privilege.
--
-- Database/role summary used by this project:
--   * database : carepoint        (created and owned by the administrator)
--   * app role : carepoint_app    (what the backend connects as)
--   * admin    : postgres         (the PostgreSQL superuser; one-time setup only)
--
-- SAFE TO RUN MORE THAN ONCE:
--   Each row is inserted only when no row already matches it, and the insert
--   also tolerates a unique-constraint conflict. Re-running this file therefore
--   adds nothing and fails nothing: every approved pair is already present, so
--   the VALIDATION step below passes and the ledger insert is a no-op.
--
--   A catalogue row is "already present" when either its name matches
--   (case-insensitively) or its slug matches. That is exactly the rule the two
--   unique indexes on `specialties` enforce, so the file never fights the
--   database's own constraints:
--     * specialties_name_lower_key  UNIQUE (lower(name))  -> case-insensitive
--     * specialties_slug_key        UNIQUE (slug)        -> case-sensitive
--
--   An existing row is never updated and never deleted. If a row is already
--   present under the same name but with a different slug, the insert skips it
--   and the VALIDATION step below detects the mismatch and aborts the
--   transaction, rather than committing a half-correct catalogue. The NOTICE
--   printed at the end reports the final catalogue size so the result can be
--   checked.
--
-- VALIDATION BEFORE THE LEDGER ROW IS WRITTEN:
--   After the insert, the file confirms that every approved name and slug pair
--   exists as the intended single matching row. If any pair is missing, or a
--   name exists with a different slug, the transaction is aborted with an
--   error and NOTHING is committed -- not the catalogue, and not the
--   `schema_migrations` ledger row. The catalogue is therefore either complete
--   and recorded, or entirely absent.
--
-- CATALOGUE RULES USED BY THIS FILE:
--   * Slugs are lowercase, ASCII, words joined by single hyphens, matching the
--     pattern ^[a-z0-9]+(-[a-z0-9]+)*$. The database does not enforce this
--     pattern — it only requires a non-blank slug — so the convention is
--     applied here. Slugs are stable once published because they appear in
--     URLs.
--   * Descriptions are stored as plain sentences in lowercase role
--     descriptions, matching the wording the frontend catalogue already used
--     for the ten existing specialties.
--
-- DELIBERATELY NOT INCLUDED:
--   * "ENT" is not seeded. The frontend catalogue marked it inactive, but the
--     `specialties` table has no status column, so a seeded row would appear
--     as an ordinary public specialty. Seeding it is deferred until the
--     schema can express an active/inactive state.
--   * No ratings, reviews, qualifications, clinic details, availability or
--     schedules. This file seeds reference data only.
--
-- CONVENTIONS used here (matching migration 0001):
--   * Roles and statuses are stored in lowercase.
--   * Rows are never deleted: accounts are deactivated through `status`, so
--     history is never silently destroyed.
-- =============================================================================

BEGIN;

-- -----------------------------------------------------------------------------
-- The approved catalogue: 22 rows, in approved order.
--
-- The ids are assigned by the table's identity sequence in this order, so
-- `ORDER BY id` matches the order below. The public API orders by name
-- instead, so display order is alphabetical either way.
--
-- The WHERE clause skips any entry that is already present, and ON CONFLICT
-- DO NOTHING makes the insert safe if another writer inserts the same name or
-- slug between the check and the insert.
-- -----------------------------------------------------------------------------
INSERT INTO specialties (name, slug, description)
SELECT v.name, v.slug, v.description
  FROM (VALUES
    -- Ten existing specialties (wording preserved from the frontend catalogue)
    ('Cardiology',                    'cardiology',                   'Heart and circulation care'),
    ('Dermatology',                   'dermatology',                  'Skin, hair and nails'),
    ('Pediatrics',                    'pediatrics',                   'Care for children and infants'),
    ('Neurology',                     'neurology',                    'Brain and nervous system'),
    ('Dentistry',                     'dentistry',                    'Oral and dental care'),
    ('General Medicine',              'general-medicine',             'Everyday health and primary care'),
    ('Orthopedics',                   'orthopedics',                  'Bones, joints and muscles'),
    ('Ophthalmology',                 'ophthalmology',                'Eye and vision care'),
    ('Psychiatry',                    'psychiatry',                   'Mental and emotional health'),
    ('Gynecology',                    'gynecology',                   'Women''s health care'),
    -- Twelve approved additions
    ('General Surgery',               'general-surgery',              'Surgical care for abdominal and other general conditions'),
    ('Infectious Diseases',           'infectious-diseases',          'Care for HIV, tuberculosis, malaria and other infections'),
    ('Pulmonology',                   'pulmonology',                  'Chest, lung and breathing conditions'),
    ('Gastroenterology',              'gastroenterology',             'Digestive system and related conditions'),
    ('Endocrinology',                 'endocrinology',                'Hormones, diabetes and thyroid conditions'),
    ('Nephrology',                    'nephrology',                   'Kidney function and kidney diseases'),
    ('Oncology',                      'oncology',                     'Cancer diagnosis, treatment and follow-up care'),
    ('Urology',                       'urology',                      'Urinary system and men''s urological health'),
    ('Rheumatology',                  'rheumatology',                 'Joint, bone and autoimmune conditions'),
    ('Anesthesiology',                 'anesthesiology',               'Pain control and care during surgery'),
    ('Emergency Medicine',            'emergency-medicine',           'Urgent and critical care'),
    ('Physical Medicine & Rehabilitation', 'physical-medicine-rehabilitation', 'Rehabilitation and recovery after injury or illness')
  ) AS v(name, slug, description)
 WHERE NOT EXISTS (
         SELECT 1
           FROM specialties AS s
          WHERE lower(s.name) = lower(v.name)
             OR s.slug = v.slug
       )
ON CONFLICT DO NOTHING;

-- -----------------------------------------------------------------------------
-- VALIDATION: confirm that every approved name and slug pair now exists as the
-- intended single matching row.
--
-- The insert above only SKIPS an entry that is already present, so a row that
-- exists under the right name but with a different slug would otherwise be
-- left in place unnoticed. This check closes that gap. If any approved pair is
-- missing or mismatched, the exception aborts the transaction, so neither the
-- catalogue nor the `schema_migrations` ledger row is committed.
--
-- The 22 approved pairs are repeated here as a readable table of what the
-- catalogue has to contain. The count check fails loudly if this list is ever
-- truncated: if you add a specialty to the INSERT above, add it here too.
--
-- Because `specialties.name` is unique case-insensitively and `specialties.slug`
-- is unique, a pair can match at most one row, and the 22 pairs are distinct
-- from each other. So "no pair is missing" means exactly 22 matching rows
-- exist.
-- -----------------------------------------------------------------------------
DO $$
DECLARE
  approved_count integer;
  missing_count  integer;
  missing_pairs  text;
BEGIN
  SELECT (count(*))::integer,
         (count(*) FILTER (WHERE NOT ok))::integer,
         string_agg(name || ' [' || slug || ']', ', ' ORDER BY name) FILTER (WHERE NOT ok)
    INTO approved_count, missing_count, missing_pairs
    FROM (
      SELECT a.name,
             a.slug,
             EXISTS (
               SELECT 1
                 FROM specialties AS s
                WHERE lower(s.name) = lower(a.name)
                  AND s.slug = a.slug
             ) AS ok
        FROM (VALUES
          ('Cardiology', 'cardiology'),
          ('Dermatology', 'dermatology'),
          ('Pediatrics', 'pediatrics'),
          ('Neurology', 'neurology'),
          ('Dentistry', 'dentistry'),
          ('General Medicine', 'general-medicine'),
          ('Orthopedics', 'orthopedics'),
          ('Ophthalmology', 'ophthalmology'),
          ('Psychiatry', 'psychiatry'),
          ('Gynecology', 'gynecology'),
          ('General Surgery', 'general-surgery'),
          ('Infectious Diseases', 'infectious-diseases'),
          ('Pulmonology', 'pulmonology'),
          ('Gastroenterology', 'gastroenterology'),
          ('Endocrinology', 'endocrinology'),
          ('Nephrology', 'nephrology'),
          ('Oncology', 'oncology'),
          ('Urology', 'urology'),
          ('Rheumatology', 'rheumatology'),
          ('Anesthesiology', 'anesthesiology'),
          ('Emergency Medicine', 'emergency-medicine'),
          ('Physical Medicine & Rehabilitation', 'physical-medicine-rehabilitation')
        ) AS a(name, slug)
    ) AS checked;

  IF approved_count <> 22 THEN
    RAISE EXCEPTION
      'Migration 0002 stopped: the approved catalogue list in this file holds % entries, but 22 were approved. The insert list and the validation list must be kept identical.',
      approved_count;
  END IF;

  IF missing_count > 0 THEN
    RAISE EXCEPTION
      'Migration 0002 stopped: the approved specialty catalogue is incomplete. '
      '% approved name/slug pairs are missing, or exist with a different slug: %',
      missing_count,
      missing_pairs
      USING HINT = 'A row with a matching name but a different slug is skipped by the insert and is not corrected by it. Resolve the conflicting rows, then re-run this migration.';
  END IF;
END
$$;

-- Report the resulting catalogue size. A NOTICE is informational only: it
-- never aborts the transaction, so a re-run stays safe.
DO $$
DECLARE
  catalogue_size integer;
BEGIN
  SELECT count(*) INTO catalogue_size FROM specialties;

  RAISE NOTICE '0002_seed_specialties: the specialties table now holds % row(s).', catalogue_size;
END
$$;

-- Record that this migration was applied (harmless if already recorded).
-- The name matches the file name, as in migration 0001.
INSERT INTO schema_migrations (name) VALUES ('0002_seed_specialties')
  ON CONFLICT (name) DO NOTHING;

COMMIT;
