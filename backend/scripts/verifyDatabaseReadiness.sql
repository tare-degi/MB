-- =============================================================================
-- CAREPOINT — READ-ONLY DATABASE READINESS INSPECTION (Phase 2.2.1, corrected)
-- File: backend/scripts/verifyDatabaseReadiness.sql
-- Source of truth for 0009 object names/assumptions:
--   backend/migrations/0009_doctor_qualifications.sql
-- Target: PostgreSQL 18-compatible catalog inspection (psql required)
-- =============================================================================
-- PURPOSE
--   Inspect the target database for readiness before any separately authorized
--   application of migration 0009_doctor_qualifications. Reports current state
--   only; does not decide authorization.
--
-- STRICT SAFETY (REVIEWED)
--   * SQL is SELECT-only: SELECT, VALUES, CTEs, catalog views, to_regclass(),
--     format_type(), read-only privilege functions, and read-only functions
--     (pg_get_* , obj_description, current_* , version, current_setting).
--   * No INSERT, UPDATE, DELETE, MERGE, TRUNCATE, CREATE, ALTER, DROP, COMMENT,
--     GRANT, REVOKE, CALL, DO, COPY, VACUUM, ANALYZE, CLUSTER, REINDEX, REFRESH,
--     LOCK, LISTEN/NOTIFY, transaction control, or data-modifying CTEs.
--   * psql meta-commands used: \gexec only. Every \gexec executes a statement
--     produced by a preceding SELECT that emits a static, hard-coded, SELECT-only
--     SQL literal chosen by catalog conditions. No user input, no DDL/DML text
--     generation from table data, and no data-changing commands.
--   * Does not read or expose .env files or credentials.
--   * Does not apply or roll back migrations.
--
-- EXECUTION (SEPARATELY AUTHORIZED ONLY — NOT PERFORMED BY THIS TASK)
--   Requires psql because of \gexec.
--     psql -v ON_ERROR_STOP=1 -U <authorized_role> -d <target_db> ^
--       -f backend/scripts/verifyDatabaseReadiness.sql
--   Redirect output to a review artifact if needed; never include secrets.
--
-- DISTINCTIONS PRESERVED
--   * 0009 recorded in ledger (section 3) vs 0009 objects existing (section 7)
--     vs objects existing with incompatible definitions (section 7b).
--
-- LIMITATIONS
--   * Reports live catalog state at execution time only; state may change.
--   * Privilege checks reflect the connected role (current_user/session_user).
--   * May not catch every semantic, ownership, RLS, extension-version,
--     tablespace, trigger-behavior, or normalized-definition nuance.
--   * "Missing" can mean absent object, wrong schema, or insufficient catalog
--     visibility for the connected role.
--   * btree_gist installed-but-not-visible is reported as schema/search_path
--     concern; 0009 has no CREATE EXTENSION.
--   * Name/conflict checks focus on public and expected names from 0009; manual
--     review still required for unusual ownership/schema collisions.
-- =============================================================================

-- -----------------------------------------------------------------------------
-- 1. DATABASE IDENTITY / RUNTIME CONTEXT
-- -----------------------------------------------------------------------------
SELECT
  '1_database_identity'::text AS section,
  current_database() AS database_name,
  current_user AS connected_role,
  session_user AS session_role,
  version() AS postgres_version,
  current_setting('server_version_num')::int AS server_version_num,
  current_schema() AS current_schema,
  current_setting('search_path') AS search_path;

-- -----------------------------------------------------------------------------
-- 2. SCHEMA_MIGRATIONS EXISTENCE / STRUCTURE / READINESS
-- Reports explicitly when: public schema missing, relation missing, relation is
-- not a regular table, or required name/applied_at column missing/type/nullability
-- unexpected. Later ledger reads are gated (section 3) so they do not fail.
-- -----------------------------------------------------------------------------
SELECT
  '2_schema_migrations_object'::text AS section,
  EXISTS (SELECT 1 FROM pg_namespace WHERE nspname = 'public') AS public_schema_exists,
  to_regclass('public.schema_migrations') IS NOT NULL AS relation_exists_in_public,
  c.relkind::text AS relkind,
  pg_get_userbyid(c.relowner) AS table_owner,
  CASE
    WHEN to_regclass('public.schema_migrations') IS NULL THEN 'MISSING: public.schema_migrations not found'
    WHEN c.relkind <> 'r' THEN 'PROBLEM: relation exists but is not a regular table'
    ELSE 'present'
  END AS object_status
FROM (SELECT 1) probe
LEFT JOIN pg_class c ON c.oid = to_regclass('public.schema_migrations')
LEFT JOIN pg_namespace n ON n.oid = c.relnamespace AND n.nspname = 'public';

SELECT
  '2_schema_migrations_columns'::text AS section,
  a.attname AS column_name,
  format_type(a.atttypid, a.atttypmod) AS data_type,
  a.atttypid = 'text'::regtype AS is_text_type,
  a.atttypid = 'timestamptz'::regtype AS is_timestamptz_type,
  a.attnotnull AS not_null,
  a.attnum AS ordinal_position
FROM pg_attribute a
WHERE a.attrelid = to_regclass('public.schema_migrations')
  AND a.attnum > 0
  AND NOT a.attisdropped
ORDER BY a.attnum;

SELECT
  '2_schema_migrations_constraints'::text AS section,
  con.conname AS constraint_name,
  con.contype::text AS constraint_type,
  pg_get_constraintdef(con.oid) AS definition,
  array_agg(a.attname ORDER BY k.ord) FILTER (WHERE a.attname IS NOT NULL) AS columns
FROM pg_constraint con
LEFT JOIN LATERAL unnest(con.conkey) WITH ORDINALITY AS k(attnum, ord) ON true
LEFT JOIN pg_attribute a
  ON a.attrelid = con.conrelid
 AND a.attnum = k.attnum
 AND NOT a.attisdropped
WHERE con.conrelid = to_regclass('public.schema_migrations')
GROUP BY con.conname, con.contype, con.oid
ORDER BY con.contype, con.conname;

WITH rel AS (
  SELECT c.oid, c.relkind
  FROM pg_class c
  WHERE c.oid = to_regclass('public.schema_migrations')
),
cols AS (
  SELECT
    max(CASE WHEN a.attname = 'name' THEN 1 ELSE 0 END) = 1 AS has_name,
    max(CASE WHEN a.attname = 'applied_at' THEN 1 ELSE 0 END) = 1 AS has_applied_at,
    bool_and(CASE WHEN a.attname = 'name' THEN a.atttypid = 'text'::regtype ELSE true END) AS name_is_text,
    bool_and(CASE WHEN a.attname = 'applied_at' THEN a.atttypid = 'timestamptz'::regtype ELSE true END) AS applied_at_is_timestamptz,
    bool_and(CASE WHEN a.attname = 'name' THEN a.attnotnull ELSE true END) AS name_not_null,
    bool_and(CASE WHEN a.attname = 'applied_at' THEN a.attnotnull ELSE true END) AS applied_at_not_null
  FROM pg_attribute a
  JOIN rel ON rel.oid = a.attrelid
  WHERE a.attnum > 0 AND NOT a.attisdropped
),
pk AS (
  SELECT EXISTS (
    SELECT 1
    FROM pg_constraint con
    JOIN rel ON rel.oid = con.conrelid
    WHERE con.contype = 'p'
      AND con.conkey = ARRAY[
        (SELECT a.attnum FROM pg_attribute a WHERE a.attrelid = rel.oid AND a.attname = 'name')
      ]::smallint[]
  ) AS name_is_pk
  FROM rel
)
SELECT
  '2_schema_migrations_readiness'::text AS section,
  (SELECT oid IS NOT NULL FROM rel) AS relation_exists,
  (SELECT relkind = 'r' FROM rel) AS is_regular_table,
  COALESCE((SELECT has_name FROM cols), false) AS has_name_column,
  COALESCE((SELECT has_applied_at FROM cols), false) AS has_applied_at_column,
  COALESCE((SELECT name_is_text FROM cols), false) AS name_is_text,
  COALESCE((SELECT applied_at_is_timestamptz FROM cols), false) AS applied_at_is_timestamptz,
  COALESCE((SELECT name_not_null FROM cols), false) AS name_not_null,
  COALESCE((SELECT applied_at_not_null FROM cols), false) AS applied_at_not_null,
  COALESCE((SELECT name_is_pk FROM pk), false) AS name_is_primary_key,
  CASE
    WHEN NOT EXISTS (SELECT 1 FROM rel) THEN 'NOT READY: public.schema_migrations missing'
    WHEN (SELECT relkind FROM rel) <> 'r' THEN 'NOT READY: relation is not a regular table'
    WHEN NOT COALESCE((SELECT has_name FROM cols), false) THEN 'NOT READY: name column missing'
    WHEN NOT COALESCE((SELECT has_applied_at FROM cols), false) THEN 'NOT READY: applied_at column missing'
    WHEN NOT COALESCE((SELECT name_is_text AND name_not_null FROM cols), false) THEN 'NOT READY: name column type/nullability unexpected (expected text NOT NULL)'
    WHEN NOT COALESCE((SELECT applied_at_is_timestamptz AND applied_at_not_null FROM cols), false) THEN 'NOT READY: applied_at column type/nullability unexpected (expected timestamptz NOT NULL)'
    WHEN NOT COALESCE((SELECT name_is_pk FROM pk), false) THEN 'NOT READY: name is not the primary key'
    ELSE 'READY for ledger reads'
  END AS ledger_readiness;

-- -----------------------------------------------------------------------------
-- 3. RECORDED MIGRATION HISTORY (0001-0008 EXPECTED, 0009 NOT EXPECTED YET)
-- Ledger reads are gated by a static catalog condition; if ledger is missing or
-- incompatible, static SELECT-only fallback literals are emitted. \gexec executes
-- only those static SELECT literals.
-- -----------------------------------------------------------------------------
SELECT CASE
  WHEN to_regclass('public.schema_migrations') IS NULL
    OR (SELECT c.relkind <> 'r' FROM pg_class c WHERE c.oid = to_regclass('public.schema_migrations'))
    OR NOT EXISTS (SELECT 1 FROM pg_attribute a WHERE a.attrelid = to_regclass('public.schema_migrations') AND a.attname = 'name' AND a.attnum > 0 AND NOT a.attisdropped AND a.atttypid = 'text'::regtype AND a.attnotnull)
    OR NOT EXISTS (SELECT 1 FROM pg_attribute a WHERE a.attrelid = to_regclass('public.schema_migrations') AND a.attname = 'applied_at' AND a.attnum > 0 AND NOT a.attisdropped AND a.atttypid = 'timestamptz'::regtype AND a.attnotnull)
  THEN $sql$SELECT '3_migration_history_rows'::text AS section,
           'schema_migrations missing or incompatible - see section 2'::text AS name,
           NULL::timestamptz AS applied_at,
           'Ledger row read skipped safely'::text AS interpretation$sql$
  ELSE $sql$SELECT '3_migration_history_rows'::text AS section,
           sm.name,
           sm.applied_at,
           'ledger row'::text AS interpretation
         FROM public.schema_migrations sm
         ORDER BY sm.applied_at, sm.name$sql$
END;
\gexec

SELECT CASE
  WHEN to_regclass('public.schema_migrations') IS NULL
    OR (SELECT c.relkind <> 'r' FROM pg_class c WHERE c.oid = to_regclass('public.schema_migrations'))
    OR NOT EXISTS (SELECT 1 FROM pg_attribute a WHERE a.attrelid = to_regclass('public.schema_migrations') AND a.attname = 'name' AND a.attnum > 0 AND NOT a.attisdropped AND a.atttypid = 'text'::regtype AND a.attnotnull)
    OR NOT EXISTS (SELECT 1 FROM pg_attribute a WHERE a.attrelid = to_regclass('public.schema_migrations') AND a.attname = 'applied_at' AND a.attnum > 0 AND NOT a.attisdropped AND a.atttypid = 'timestamptz'::regtype AND a.attnotnull)
  THEN $sql$WITH expected(name, sort_key) AS (
           VALUES
             ('0001_initial_schema', 1), ('0002_seed_specialties', 2), ('0003_auth', 3),
             ('0004_auth_roles_and_account_management', 4), ('0005_auth_session_two_factor_ordering_fix', 5),
             ('0006_doctor_registration', 6), ('0007_doctor_notifications', 7), ('0008_doctor_reviews', 8),
             ('0009_doctor_qualifications', 9)
         )
         SELECT '3_expected_migration_status'::text AS section,
                e.name,
                false AS recorded_in_ledger,
                NULL::timestamptz AS applied_at,
                'UNKNOWN: schema_migrations missing/incompatible - cannot determine ledger status; check section 2 and 0009 objects in section 7'::text AS interpretation
         FROM expected e
         ORDER BY e.sort_key$sql$
  ELSE $sql$WITH expected(name, sort_key) AS (
           VALUES
             ('0001_initial_schema', 1), ('0002_seed_specialties', 2), ('0003_auth', 3),
             ('0004_auth_roles_and_account_management', 4), ('0005_auth_session_two_factor_ordering_fix', 5),
             ('0006_doctor_registration', 6), ('0007_doctor_notifications', 7), ('0008_doctor_reviews', 8),
             ('0009_doctor_qualifications', 9)
         )
         SELECT '3_expected_migration_status'::text AS section,
                e.name,
                (sm.name IS NOT NULL) AS recorded_in_ledger,
                sm.applied_at,
                CASE
                  WHEN e.name = '0009_doctor_qualifications' AND sm.name IS NOT NULL
                    THEN '0009 RECORDED IN LEDGER - do not apply blindly; verify 0009 objects/conflicts (sections 7,7b)'
                  WHEN e.name = '0009_doctor_qualifications' AND sm.name IS NULL
                    THEN '0009 NOT RECORDED IN LEDGER - ledger may allow apply only if 0001-0008 present and objects/prereqs/privileges/conflicts acceptable'
                  WHEN sm.name IS NULL
                    THEN 'MISSING expected prerequisite migration record'
                  ELSE 'recorded in ledger'
                END AS interpretation
         FROM expected e
         LEFT JOIN public.schema_migrations sm ON sm.name = e.name
         ORDER BY e.sort_key$sql$
END;
\gexec

SELECT CASE
  WHEN to_regclass('public.schema_migrations') IS NULL
    OR (SELECT c.relkind <> 'r' FROM pg_class c WHERE c.oid = to_regclass('public.schema_migrations'))
    OR NOT EXISTS (SELECT 1 FROM pg_attribute a WHERE a.attrelid = to_regclass('public.schema_migrations') AND a.attname = 'name' AND a.attnum > 0 AND NOT a.attisdropped AND a.atttypid = 'text'::regtype AND a.attnotnull)
    OR NOT EXISTS (SELECT 1 FROM pg_attribute a WHERE a.attrelid = to_regclass('public.schema_migrations') AND a.attname = 'applied_at' AND a.attnum > 0 AND NOT a.attisdropped AND a.atttypid = 'timestamptz'::regtype AND a.attnotnull)
  THEN $sql$SELECT '3_unknown_or_unexpected_migrations'::text AS section,
           'schema_migrations missing/incompatible'::text AS name,
           NULL::timestamptz AS applied_at,
           'Cannot inspect unknown migrations because ledger is missing/incompatible'::text AS interpretation$sql$
  ELSE $sql$SELECT '3_unknown_or_unexpected_migrations'::text AS section,
           sm.name,
           sm.applied_at,
           CASE
             WHEN sm.name > '0008_doctor_reviews' AND sm.name <> '0009_doctor_qualifications'
               THEN 'later/unknown migration recorded after 0008 baseline - 0009 preflight would reject'
             ELSE 'unknown name outside expected 0001-0009 set - manual review required'
           END AS interpretation
         FROM public.schema_migrations sm
         WHERE sm.name NOT IN (
           '0001_initial_schema','0002_seed_specialties','0003_auth',
           '0004_auth_roles_and_account_management','0005_auth_session_two_factor_ordering_fix',
           '0006_doctor_registration','0007_doctor_notifications','0008_doctor_reviews',
           '0009_doctor_qualifications'
         )
         ORDER BY sm.applied_at, sm.name$sql$
END;
\gexec
-- -----------------------------------------------------------------------------
-- 4. 0009 PREREQUISITE COLUMNS/PK/UNIQUE/FK TARGETS (FROM 0009 ASSUMPTIONS)
-- 0009 direct external FK targets: public.doctor_profiles(id), public.users(id),
-- public.specialties(id). Self/composite refs are inside 0009 tables.
-- -----------------------------------------------------------------------------
WITH prereq(table_name, column_name, expected_data_type, expected_nullable, assumption, source) AS (
  VALUES
    ('doctor_profiles', 'id',      'bigint', 'NO',  'PK/FK target for 0009 doctor_profile_id references', '0009 DDL/preflight'),
    ('doctor_profiles', 'user_id', 'bigint', 'NO',  'Ownership linkage used by 0009 submitter trigger/ownership model', '0009 trigger'),
    ('users',           'id',      'bigint', 'NO',  'PK/FK target for submitted_by/reviewer/uploader/attached_by', '0009 DDL'),
    ('specialties',     'id',      'bigint', 'NO',  'PK/FK target for staged submission specialty references', '0009 DDL'),
    ('doctor_specialties','doctor_profile_id','bigint','NO','Existing approved specialty mapping context', 'context'),
    ('doctor_specialties','specialty_id',     'bigint','NO','Existing approved specialty mapping context', 'context'),
    ('doctor_specialties','is_primary',       'boolean','NO','Existing primary specialty semantics', 'context'),
    ('doctor_profiles','approval_status','text','ANY','Preserved by 0009; review actual type/nullability compatibility', 'context'),
    ('doctor_profiles','directory_status','text','ANY','Public eligibility remains unchanged', 'context'),
    ('users','role','text','ANY','Role model used by auth/admin workflow; not directly FKed by 0009', 'context'),
    ('users','status','text','ANY','Account status model; not directly FKed by 0009', 'context')
)
SELECT
  '4_prerequisite_columns'::text AS section,
  p.table_name,
  p.column_name,
  p.expected_data_type,
  p.expected_nullable,
  p.assumption,
  p.source,
  to_regclass('public.' || p.table_name) IS NOT NULL AS table_exists_in_public,
  c.data_type AS actual_data_type,
  c.is_nullable AS actual_nullable,
  CASE
    WHEN to_regclass('public.' || p.table_name) IS NULL THEN 'MISSING TABLE'
    WHEN c.column_name IS NULL THEN 'MISSING COLUMN'
    WHEN p.expected_nullable = 'ANY' THEN 'present - review compatibility'
    WHEN c.data_type = p.expected_data_type AND c.is_nullable = p.expected_nullable THEN 'compatible (basic check)'
    ELSE 'POSSIBLE INCOMPATIBILITY - review type/nullability/default'
  END AS compatibility
FROM prereq p
LEFT JOIN information_schema.columns c
  ON c.table_schema = 'public' AND c.table_name = p.table_name AND c.column_name = p.column_name
ORDER BY p.table_name, p.column_name;

WITH expected(target_table, target_columns, expected_kind, assumption) AS (
  VALUES
    ('doctor_profiles', 'id', 'PRIMARY KEY or UNIQUE', '0009 FK: submissions/documents.doctor_profile_id -> doctor_profiles(id)'),
    ('users', 'id', 'PRIMARY KEY or UNIQUE', '0009 FK: submitter/reviewer/uploader/attached_by -> users(id)'),
    ('specialties', 'id', 'PRIMARY KEY or UNIQUE', '0009 FK: submission_specialties.specialty_id -> specialties(id)'),
    ('doctor_specialties', 'doctor_profile_id,specialty_id', 'PK/UNIQUE context', 'Existing mapping context; 0009 stages specialties separately')
)
SELECT
  '4_prerequisite_key_targets'::text AS section,
  e.target_table,
  e.target_columns,
  e.expected_kind,
  e.assumption,
  tc.constraint_name,
  tc.constraint_type,
  string_agg(kcu.column_name, ',' ORDER BY kcu.ordinal_position) AS actual_columns,
  CASE
    WHEN tc.constraint_name IS NULL THEN 'MISSING/NOT VISIBLE expected key target'
    WHEN string_agg(kcu.column_name, ',' ORDER BY kcu.ordinal_position) = e.target_columns THEN 'matching key column set found'
    ELSE 'different key found - review compatibility'
  END AS compatibility
FROM expected e
LEFT JOIN information_schema.table_constraints tc
  ON tc.table_schema = 'public' AND tc.table_name = e.target_table
 AND tc.constraint_type IN ('PRIMARY KEY','UNIQUE')
LEFT JOIN information_schema.key_column_usage kcu
  ON kcu.table_schema = tc.table_schema AND kcu.table_name = tc.table_name AND kcu.constraint_name = tc.constraint_name
GROUP BY e.target_table, e.target_columns, e.expected_kind, e.assumption, tc.constraint_name, tc.constraint_type
ORDER BY e.target_table, e.target_columns, tc.constraint_type NULLS LAST, tc.constraint_name NULLS LAST;

-- -----------------------------------------------------------------------------
-- 5. EXTENSIONS AND SCHEMA VISIBILITY
-- -----------------------------------------------------------------------------
SELECT
  '5_extensions'::text AS section,
  e.extname,
  n.nspname AS extension_schema,
  e.extversion,
  (n.nspname = ANY (current_schemas(true))) AS visible_on_effective_search_path,
  pg_catalog.obj_description(e.oid, 'pg_extension') AS description
FROM pg_extension e
JOIN pg_namespace n ON n.oid = e.extnamespace
ORDER BY e.extname;

SELECT
  '5_btree_gist_status'::text AS section,
  EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'btree_gist') AS installed,
  (SELECT n.nspname FROM pg_extension e JOIN pg_namespace n ON n.oid = e.extnamespace WHERE e.extname = 'btree_gist') AS installed_schema,
  COALESCE((SELECT n.nspname = ANY (current_schemas(true)) FROM pg_extension e JOIN pg_namespace n ON n.oid = e.extnamespace WHERE e.extname = 'btree_gist'), false) AS visible_on_effective_search_path,
  CASE
    WHEN NOT EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'btree_gist') THEN 'btree_gist not installed - 0009 has no CREATE EXTENSION; verify environment/tooling separately'
    WHEN EXISTS (SELECT 1 FROM pg_extension e JOIN pg_namespace n ON n.oid = e.extnamespace WHERE e.extname = 'btree_gist' AND n.nspname = ANY (current_schemas(true))) THEN 'btree_gist installed and visible'
    ELSE 'btree_gist installed but not visible on effective search_path - schema/search_path concern'
  END AS interpretation;

-- -----------------------------------------------------------------------------
-- 6. RELEVANT PREREQUISITE CONSTRAINTS / INDEXES (CONTEXT)
-- -----------------------------------------------------------------------------
WITH prerequisite_tables(table_name) AS (
  VALUES ('users'), ('doctor_profiles'), ('specialties'), ('doctor_specialties')
)
SELECT
  '6_prerequisite_constraints'::text AS section,
  n.nspname AS schema_name,
  c.relname AS table_name,
  con.conname AS constraint_name,
  con.contype::text AS constraint_type,
  pg_get_constraintdef(con.oid) AS definition
FROM prerequisite_tables pt
JOIN pg_class c ON c.relname = pt.table_name
JOIN pg_namespace n ON n.oid = c.relnamespace AND n.nspname = 'public'
JOIN pg_constraint con ON con.conrelid = c.oid
ORDER BY c.relname, con.contype, con.conname;

WITH prerequisite_tables(table_name) AS (
  VALUES ('users'), ('doctor_profiles'), ('specialties'), ('doctor_specialties')
)
SELECT
  '6_prerequisite_indexes'::text AS section,
  schemaname, tablename, indexname, indexdef
FROM pg_indexes
WHERE schemaname = 'public' AND tablename IN (SELECT table_name FROM prerequisite_tables)
ORDER BY tablename, indexname;
-- -----------------------------------------------------------------------------
-- 7. 0009 TARGET NAME CONFLICTS / EXISTENCE (SEPARATE FROM LEDGER)
-- Names verified against backend/migrations/0009_doctor_qualifications.sql.
-- Public-schema checks avoid unsafe direct regnamespace casts.
-- -----------------------------------------------------------------------------
WITH public_ns AS (SELECT oid FROM pg_namespace WHERE nspname = 'public')
SELECT
  '7_public_schema_status'::text AS section,
  EXISTS (SELECT 1 FROM public_ns) AS public_schema_exists,
  CASE WHEN EXISTS (SELECT 1 FROM public_ns) THEN 'ok' ELSE 'PROBLEM: public schema missing - public-scoped 0009 checks reported conservatively' END AS interpretation;

-- 7 tables (exact names from 0009 DDL)
WITH target(name) AS (
  VALUES
    ('doctor_qualification_submissions'),
    ('doctor_qualification_submission_specialties'),
    ('doctor_qualification_education_entries'),
    ('doctor_qualification_experience_entries'),
    ('doctor_qualification_documents'),
    ('doctor_qualification_submission_documents'),
    ('doctor_qualification_reviews')
)
SELECT
  '7_0009_target_relation_conflicts'::text AS section,
  t.name,
  to_regclass('public.' || t.name) IS NOT NULL AS exists_in_public,
  c.relkind::text AS relkind,
  CASE
    WHEN to_regclass('public.' || t.name) IS NULL THEN 'ok - 0009 relation not present in public'
    ELSE 'CONFLICT: relation exists in public (0009 preflight would reject). See 7b for definition compatibility.'
  END AS interpretation
FROM target t
LEFT JOIN pg_class c ON c.oid = to_regclass('public.' || t.name)
ORDER BY t.name;

-- 23 index names checked by 0009 preflight (explicit CREATE INDEX + PK/UNIQUE-backed indexes)
WITH target(name) AS (
  VALUES
    ('doctor_qualification_submissions_pkey'),
    ('doctor_qualification_submissions_id_profile_key'),
    ('doctor_qualification_submissions_profile_version_key'),
    ('doctor_qualification_submissions_one_open'),
    ('doctor_qualification_submissions_profile_status_created_idx'),
    ('doctor_qualification_submissions_status_submitted_idx'),
    ('doctor_qualification_submissions_source_idx'),
    ('doctor_qualification_submission_specialties_pkey'),
    ('doctor_qualification_submission_specialties_one_primary'),
    ('doctor_qualification_submission_specialties_specialty_idx'),
    ('doctor_qualification_education_entries_pkey'),
    ('doctor_qualification_education_entries_submission_idx'),
    ('doctor_qualification_experience_entries_pkey'),
    ('doctor_qualification_experience_entries_submission_idx'),
    ('doctor_qualification_documents_pkey'),
    ('doctor_qualification_documents_id_profile_key'),
    ('doctor_qualification_documents_storage_key_key'),
    ('doctor_qualification_documents_profile_created_idx'),
    ('doctor_qualification_submission_documents_pkey'),
    ('doctor_qualification_submission_documents_document_idx'),
    ('doctor_qualification_reviews_pkey'),
    ('doctor_qualification_reviews_submission_key'),
    ('doctor_qualification_reviews_reviewer_idx')
)
SELECT
  '7_0009_target_index_conflicts'::text AS section,
  t.name,
  to_regclass('public.' || t.name) IS NOT NULL AS exists_in_public,
  CASE WHEN to_regclass('public.' || t.name) IS NULL THEN 'ok' ELSE 'CONFLICT: index/relation name exists in public' END AS interpretation
FROM target t ORDER BY t.name;

-- 58 named CONSTRAINTs from 0009 DDL (read-only clarification)
--   * Migration 0009 preflight constraint-conflict check covers 51 constraint names.
--   * This readiness report also checks 7 additional DDL-named PK/UNIQUE-backed
--     constraints: doctor_qualification_submissions_id_profile_key,
--     doctor_qualification_submissions_profile_version_key,
--     doctor_qualification_submission_specialties_pkey,
--     doctor_qualification_documents_id_profile_key,
--     doctor_qualification_documents_storage_key_key,
--     doctor_qualification_submission_documents_pkey,
--     doctor_qualification_reviews_submission_key.
--   * These are not removed from valid conflict detection. Their associated index
--     names are already present in the 23-name 0009 preflight/index inventory above.
WITH public_ns AS (SELECT oid FROM pg_namespace WHERE nspname = 'public'),
target(name) AS (
  VALUES
    ('doctor_qualification_submissions_id_profile_key'),
    ('doctor_qualification_submissions_profile_version_key'),
    ('doctor_qualification_submissions_status_valid'),
    ('doctor_qualification_submissions_version_positive'),
    ('doctor_qualification_submissions_experience_range'),
    ('doctor_qualification_submissions_title_not_blank'),
    ('doctor_qualification_submissions_summary_not_blank'),
    ('doctor_qualification_submissions_draft_shape'),
    ('doctor_qualification_submissions_under_review_shape'),
    ('doctor_qualification_submissions_approved_shape'),
    ('doctor_qualification_submissions_rejected_shape'),
    ('doctor_qualification_submissions_applied_only_approved'),
    ('doctor_qualification_submissions_profile_fkey'),
    ('doctor_qualification_submissions_submitter_fkey'),
    ('doctor_qualification_submissions_source_fkey'),
    ('doctor_qualification_submission_specialties_pkey'),
    ('doctor_qualification_submission_specialties_submission_fkey'),
    ('doctor_qualification_submission_specialties_specialty_fkey'),
    ('doctor_qualification_education_entries_submission_fkey'),
    ('doctor_qualification_education_entries_order_non_negative'),
    ('doctor_qualification_education_entries_institution_not_blank'),
    ('doctor_qualification_education_entries_degree_not_blank'),
    ('doctor_qualification_education_entries_field_not_blank'),
    ('doctor_qualification_education_entries_notes_not_blank'),
    ('doctor_qualification_education_entries_start_year_range'),
    ('doctor_qualification_education_entries_end_year_range'),
    ('doctor_qualification_education_entries_year_order'),
    ('doctor_qualification_education_entries_current_requires_start'),
    ('doctor_qualification_education_entries_current_no_end'),
    ('doctor_qualification_experience_entries_submission_fkey'),
    ('doctor_qualification_experience_entries_order_non_negative'),
    ('doctor_qualification_experience_entries_org_not_blank'),
    ('doctor_qualification_experience_entries_role_not_blank'),
    ('doctor_qualification_experience_entries_location_not_blank'),
    ('doctor_qualification_experience_entries_description_not_blank'),
    ('doctor_qualification_experience_entries_date_order'),
    ('doctor_qualification_experience_entries_current_no_end'),
    ('doctor_qualification_documents_id_profile_key'),
    ('doctor_qualification_documents_storage_key_key'),
    ('doctor_qualification_documents_profile_fkey'),
    ('doctor_qualification_documents_uploader_fkey'),
    ('doctor_qualification_documents_kind_valid'),
    ('doctor_qualification_documents_media_valid'),
    ('doctor_qualification_documents_size_valid'),
    ('doctor_qualification_documents_storage_key_not_blank'),
    ('doctor_qualification_documents_original_name_not_blank'),
    ('doctor_qualification_documents_extension_not_blank'),
    ('doctor_qualification_documents_sha256_format'),
    ('doctor_qualification_submission_documents_pkey'),
    ('doctor_qualification_submission_documents_submission_fkey'),
    ('doctor_qualification_submission_documents_document_fkey'),
    ('doctor_qualification_submission_documents_attached_by_fkey'),
    ('doctor_qualification_reviews_submission_key'),
    ('doctor_qualification_reviews_submission_fkey'),
    ('doctor_qualification_reviews_reviewer_fkey'),
    ('doctor_qualification_reviews_role_valid'),
    ('doctor_qualification_reviews_decision_valid'),
    ('doctor_qualification_reviews_feedback_valid')
)
SELECT
  '7_0009_target_constraint_conflicts'::text AS section,
  t.name,
  CASE WHEN c.oid IS NULL THEN NULL ELSE c.conrelid::regclass::text END AS relation,
  n.nspname AS schema_name,
  CASE WHEN c.oid IS NULL THEN NULL ELSE pg_get_constraintdef(c.oid) END AS definition,
  CASE
    WHEN t.name IN (
      'doctor_qualification_submissions_id_profile_key',
      'doctor_qualification_submissions_profile_version_key',
      'doctor_qualification_submission_specialties_pkey',
      'doctor_qualification_documents_id_profile_key',
      'doctor_qualification_documents_storage_key_key',
      'doctor_qualification_submission_documents_pkey',
      'doctor_qualification_reviews_submission_key'
    ) THEN
      CASE
        WHEN NOT EXISTS (SELECT 1 FROM public_ns) THEN 'UNKNOWN: public schema missing (additional DDL PK/UNIQUE constraint; index name checked in 23-name inventory)'
        WHEN c.oid IS NULL THEN 'ok (additional DDL PK/UNIQUE constraint; index name checked in 23-name inventory)'
        ELSE 'CONFLICT: constraint exists in public (additional DDL PK/UNIQUE constraint; index name also checked in 23-name inventory). See 7b.'
      END
    WHEN NOT EXISTS (SELECT 1 FROM public_ns) THEN 'UNKNOWN: public schema missing (0009 preflight constraint-conflict name)'
    WHEN c.oid IS NULL THEN 'ok (0009 preflight constraint-conflict name)'
    ELSE 'CONFLICT: constraint exists in public (0009 preflight constraint-conflict name). See 7b for definition compatibility.'
  END AS inventory_scope,
  CASE
    WHEN NOT EXISTS (SELECT 1 FROM public_ns) THEN 'UNKNOWN: public schema missing'
    WHEN c.oid IS NULL THEN 'ok'
    ELSE 'CONFLICT: constraint exists in public. See 7b for definition compatibility.'
  END AS interpretation
FROM target t
LEFT JOIN pg_constraint c ON c.conname = t.name AND c.connamespace = (SELECT oid FROM public_ns)
LEFT JOIN pg_namespace n ON n.oid = c.connamespace
ORDER BY t.name;

-- 10 functions from 0009 DDL (exact names)
WITH public_ns AS (SELECT oid FROM pg_namespace WHERE nspname = 'public'),
target(name) AS (
  VALUES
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
)
SELECT
  '7_0009_target_routine_conflicts'::text AS section,
  t.name,
  p.oid IS NOT NULL AND n.nspname = 'public' AS exists_in_public,
  n.nspname AS schema_name,
  pg_get_function_identity_arguments(p.oid) AS identity_arguments,
  CASE
    WHEN NOT EXISTS (SELECT 1 FROM public_ns) THEN 'UNKNOWN: public schema missing'
    WHEN p.oid IS NULL OR n.nspname <> 'public' THEN 'ok'
    ELSE 'CONFLICT: routine exists in public (0009 preflight would reject). See 7b.'
  END AS interpretation
FROM target t
LEFT JOIN pg_proc p ON p.proname = t.name AND p.pronamespace = (SELECT oid FROM public_ns)
LEFT JOIN pg_namespace n ON n.oid = p.pronamespace
ORDER BY t.name;

-- 14 triggers from 0009 DDL (exact names)
WITH target(name) AS (
  VALUES
    ('doctor_qualification_submissions_before_write'),
    ('doctor_qualification_submission_specialties_before_write'),
    ('doctor_qualification_education_entries_before_write'),
    ('doctor_qualification_experience_entries_before_write'),
    ('doctor_qualification_documents_before_write'),
    ('doctor_qualification_submission_documents_before_write'),
    ('doctor_qualification_reviews_before_write'),
    ('doctor_qualification_reviews_consistency'),
    ('doctor_qualification_submissions_consistency'),
    ('doctor_qualification_submissions_declaration_consistency'),
    ('doctor_qualification_education_entries_declaration_consistency'),
    ('doctor_qualification_experience_entries_declaration_consistency'),
    ('doctor_qualification_submissions_specialty_consistency'),
    ('doctor_qualification_submission_specialties_specialty_consistency')
)
SELECT
  '7_0009_target_trigger_conflicts'::text AS section,
  t.name,
  trg.oid IS NOT NULL AS exists,
  n.nspname AS schema_name,
  c.relname AS table_name,
  CASE WHEN trg.oid IS NULL THEN 'ok' ELSE 'CONFLICT: trigger exists; inspect owning table/timing/function in 7b' END AS interpretation
FROM target t
LEFT JOIN pg_trigger trg ON trg.tgname = t.name AND NOT trg.tgisinternal
LEFT JOIN pg_class c ON c.oid = trg.tgrelid
LEFT JOIN pg_namespace n ON n.oid = c.relnamespace
ORDER BY t.name;
-- -----------------------------------------------------------------------------
-- 7b. 0009 OBJECT DEFINITION COMPATIBILITY (WHEN OBJECTS EXIST)
-- Distinguishes: ledger recorded (3) / object exists (7) / incompatible or
-- review-required definition (7b).
-- -----------------------------------------------------------------------------
WITH expected(table_name, column_name, data_type, is_nullable) AS (
  VALUES
    ('doctor_qualification_submissions','id','bigint','NO'),
    ('doctor_qualification_submissions','doctor_profile_id','bigint','NO'),
    ('doctor_qualification_submissions','version_number','integer','NO'),
    ('doctor_qualification_submissions','status','text','NO'),
    ('doctor_qualification_submissions','source_submission_id','bigint','YES'),
    ('doctor_qualification_submissions','submitted_by_user_id','bigint','YES'),
    ('doctor_qualification_submissions','applied_at','timestamp with time zone','YES'),
    ('doctor_qualification_submission_specialties','submission_id','bigint','NO'),
    ('doctor_qualification_submission_specialties','doctor_profile_id','bigint','NO'),
    ('doctor_qualification_submission_specialties','specialty_id','bigint','NO'),
    ('doctor_qualification_submission_specialties','is_primary','boolean','NO'),
    ('doctor_qualification_documents','id','bigint','NO'),
    ('doctor_qualification_documents','doctor_profile_id','bigint','NO'),
    ('doctor_qualification_documents','uploaded_by_user_id','bigint','NO'),
    ('doctor_qualification_documents','storage_key','text','NO'),
    ('doctor_qualification_documents','size_bytes','bigint','NO'),
    ('doctor_qualification_reviews','id','bigint','NO'),
    ('doctor_qualification_reviews','submission_id','bigint','NO'),
    ('doctor_qualification_reviews','doctor_profile_id','bigint','NO'),
    ('doctor_qualification_reviews','reviewer_user_id','bigint','NO'),
    ('doctor_qualification_reviews','decision','text','NO'),
    ('doctor_qualification_reviews','feedback','text','YES')
)
SELECT
  '7b_0009_table_column_compatibility'::text AS section,
  e.table_name,
  e.column_name,
  e.data_type AS expected_data_type,
  e.is_nullable AS expected_nullable,
  c.data_type AS actual_data_type,
  c.is_nullable AS actual_nullable,
  CASE
    WHEN to_regclass('public.' || e.table_name) IS NULL THEN 'table missing (see 7)'
    WHEN c.column_name IS NULL THEN 'INCOMPATIBLE: expected column missing'
    WHEN c.data_type = e.data_type AND c.is_nullable = e.is_nullable THEN 'compatible (basic check)'
    ELSE 'INCOMPATIBLE or review required'
  END AS compatibility
FROM expected e
LEFT JOIN information_schema.columns c
  ON c.table_schema = 'public' AND c.table_name = e.table_name AND c.column_name = e.column_name
ORDER BY e.table_name, e.column_name;

WITH expected(table_name, constraint_name, expected_kind, expected_columns) AS (
  VALUES
    ('doctor_qualification_submissions','doctor_qualification_submissions_id_profile_key','UNIQUE','id,doctor_profile_id'),
    ('doctor_qualification_submissions','doctor_qualification_submissions_profile_version_key','UNIQUE','doctor_profile_id,version_number'),
    ('doctor_qualification_submission_specialties','doctor_qualification_submission_specialties_pkey','PRIMARY KEY','submission_id,specialty_id'),
    ('doctor_qualification_documents','doctor_qualification_documents_id_profile_key','UNIQUE','id,doctor_profile_id'),
    ('doctor_qualification_documents','doctor_qualification_documents_storage_key_key','UNIQUE','storage_key'),
    ('doctor_qualification_submission_documents','doctor_qualification_submission_documents_pkey','PRIMARY KEY','submission_id,document_id'),
    ('doctor_qualification_reviews','doctor_qualification_reviews_submission_key','UNIQUE','submission_id')
)
SELECT
  '7b_0009_key_constraint_compatibility'::text AS section,
  e.table_name,
  e.constraint_name,
  e.expected_kind,
  e.expected_columns,
  tc.constraint_type AS actual_kind,
  string_agg(kcu.column_name, ',' ORDER BY kcu.ordinal_position) AS actual_columns,
  CASE WHEN con.oid IS NULL THEN NULL ELSE pg_get_constraintdef(con.oid) END AS actual_definition,
  CASE
    WHEN con.oid IS NULL THEN 'constraint missing (not present)'
    WHEN tc.constraint_type <> e.expected_kind THEN 'INCOMPATIBLE: constraint type differs'
    WHEN string_agg(kcu.column_name, ',' ORDER BY kcu.ordinal_position) <> e.expected_columns THEN 'INCOMPATIBLE: key columns differ'
    ELSE 'compatible (structural check)'
  END AS compatibility
FROM expected e
LEFT JOIN pg_constraint con ON con.conname = e.constraint_name AND con.connamespace = (SELECT oid FROM pg_namespace WHERE nspname = 'public')
LEFT JOIN information_schema.table_constraints tc
  ON tc.table_schema = 'public' AND tc.table_name = e.table_name AND tc.constraint_name = e.constraint_name
LEFT JOIN information_schema.key_column_usage kcu
  ON kcu.table_schema = tc.table_schema AND kcu.table_name = tc.table_name AND kcu.constraint_name = tc.constraint_name
GROUP BY e.table_name, e.constraint_name, e.expected_kind, e.expected_columns, tc.constraint_type, con.oid
ORDER BY e.table_name, e.constraint_name;

WITH expected(name, expected_table) AS (
  VALUES
    ('doctor_qualification_submissions_one_open','doctor_qualification_submissions'),
    ('doctor_qualification_submissions_profile_status_created_idx','doctor_qualification_submissions'),
    ('doctor_qualification_submissions_status_submitted_idx','doctor_qualification_submissions'),
    ('doctor_qualification_submissions_source_idx','doctor_qualification_submissions'),
    ('doctor_qualification_submission_specialties_one_primary','doctor_qualification_submission_specialties'),
    ('doctor_qualification_submission_specialties_specialty_idx','doctor_qualification_submission_specialties'),
    ('doctor_qualification_education_entries_submission_idx','doctor_qualification_education_entries'),
    ('doctor_qualification_experience_entries_submission_idx','doctor_qualification_experience_entries'),
    ('doctor_qualification_documents_profile_created_idx','doctor_qualification_documents'),
    ('doctor_qualification_submission_documents_document_idx','doctor_qualification_submission_documents'),
    ('doctor_qualification_reviews_reviewer_idx','doctor_qualification_reviews')
)
SELECT
  '7b_0009_index_compatibility'::text AS section,
  e.name,
  e.expected_table,
  i.tablename AS actual_table,
  i.indexdef AS actual_definition,
  CASE
    WHEN i.indexname IS NULL THEN 'index missing (not present)'
    WHEN i.tablename <> e.expected_table THEN 'INCOMPATIBLE: index exists on different table'
    ELSE 'present - manual definition review required'
  END AS compatibility
FROM expected e
LEFT JOIN pg_indexes i ON i.schemaname = 'public' AND i.indexname = e.name
ORDER BY e.name;

WITH expected(name) AS (
  VALUES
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
)
SELECT
  '7b_0009_routine_compatibility'::text AS section,
  e.name,
  p.oid IS NOT NULL AND n.nspname = 'public' AS exists_in_public,
  pg_get_function_identity_arguments(p.oid) AS identity_arguments,
  CASE WHEN p.oid IS NULL THEN NULL ELSE left(pg_get_functiondef(p.oid), 4000) END AS definition_preview,
  CASE
    WHEN p.oid IS NULL OR n.nspname <> 'public' THEN 'routine missing in public (not present)'
    WHEN pg_get_function_identity_arguments(p.oid) <> '' THEN 'INCOMPATIBLE: 0009 defines no-argument functions'
    ELSE 'present, no arguments - manual body/behavior review required'
  END AS compatibility
FROM expected e
LEFT JOIN pg_proc p ON p.proname = e.name AND p.pronamespace = (SELECT oid FROM pg_namespace WHERE nspname = 'public')
LEFT JOIN pg_namespace n ON n.oid = p.pronamespace
ORDER BY e.name;

WITH expected(name, expected_table, expected_timing) AS (
  VALUES
    ('doctor_qualification_submissions_before_write','doctor_qualification_submissions','BEFORE'),
    ('doctor_qualification_submission_specialties_before_write','doctor_qualification_submission_specialties','BEFORE'),
    ('doctor_qualification_education_entries_before_write','doctor_qualification_education_entries','BEFORE'),
    ('doctor_qualification_experience_entries_before_write','doctor_qualification_experience_entries','BEFORE'),
    ('doctor_qualification_documents_before_write','doctor_qualification_documents','BEFORE'),
    ('doctor_qualification_submission_documents_before_write','doctor_qualification_submission_documents','BEFORE'),
    ('doctor_qualification_reviews_before_write','doctor_qualification_reviews','BEFORE'),
    ('doctor_qualification_reviews_consistency','doctor_qualification_reviews','AFTER'),
    ('doctor_qualification_submissions_consistency','doctor_qualification_submissions','AFTER'),
    ('doctor_qualification_submissions_declaration_consistency','doctor_qualification_submissions','AFTER'),
    ('doctor_qualification_education_entries_declaration_consistency','doctor_qualification_education_entries','AFTER'),
    ('doctor_qualification_experience_entries_declaration_consistency','doctor_qualification_experience_entries','AFTER'),
    ('doctor_qualification_submissions_specialty_consistency','doctor_qualification_submissions','AFTER'),
    ('doctor_qualification_submission_specialties_specialty_consistency','doctor_qualification_submission_specialties','AFTER')
)
SELECT
  '7b_0009_trigger_compatibility'::text AS section,
  e.name,
  e.expected_table,
  e.expected_timing,
  c.relname AS actual_table,
  pg_get_triggerdef(t.oid) AS actual_definition,
  CASE
    WHEN t.oid IS NULL THEN 'trigger missing (not present)'
    WHEN c.relname <> e.expected_table THEN 'INCOMPATIBLE: trigger exists on different table'
    ELSE 'present - manual timing/events/function/deferrability review required'
  END AS compatibility
FROM expected e
LEFT JOIN pg_trigger t ON t.tgname = e.name AND NOT t.tgisinternal
LEFT JOIN pg_class c ON c.oid = t.tgrelid
ORDER BY e.name;
-- -----------------------------------------------------------------------------
-- 8. EFFECTIVE PRIVILEGES (CURRENT ROLE)
-- These are read-only observations from has_*_privilege() for the connected role.
-- They are NOT pass/fail authorization decisions and do NOT claim the database is ready.
-- Privileges that may be needed when APPLYING Migration 0009 (derived only from
-- actual 0009 statements: CREATE TABLE, CREATE INDEX, CREATE OR REPLACE FUNCTION,
-- CREATE/CONSTRAINT TRIGGER, FK/trigger references, and INSERT INTO
-- public.schema_migrations): ability to create required objects in the target schema
-- (commonly schema CREATE/USAGE context), ability to create functions/triggers/tables/
-- indexes there, and sufficient rights for the migration's final
-- INSERT INTO public.schema_migrations(name, applied_at). Actual required privileges
-- depend on target schema ownership, role membership, object ownership, and grants;
-- verify separately with an authorized DBA/role.
-- -----------------------------------------------------------------------------
SELECT
  '8_database_privileges'::text AS section,
  current_database() AS database_name,
  current_user AS role_name,
  has_database_privilege(current_user, current_database(), 'CONNECT') AS can_connect,
  has_database_privilege(current_user, current_database(), 'CREATE') AS can_create,
  has_database_privilege(current_user, current_database(), 'TEMP') AS can_temp;

SELECT
  '8_schema_privileges'::text AS section,
  n.nspname AS schema_name,
  current_user AS role_name,
  has_schema_privilege(current_user, n.oid, 'USAGE') AS can_usage,
  has_schema_privilege(current_user, n.oid, 'CREATE') AS can_create
FROM pg_namespace n
WHERE n.nspname IN ('public', 'pg_catalog', 'information_schema')
ORDER BY n.nspname;

WITH relevant_tables(table_name) AS (
  VALUES ('schema_migrations'), ('users'), ('doctor_profiles'), ('specialties'), ('doctor_specialties')
)
SELECT
  '8_table_privileges'::text AS section,
  rt.table_name,
  to_regclass('public.' || rt.table_name) IS NOT NULL AS exists_in_public,
  CASE WHEN to_regclass('public.' || rt.table_name) IS NOT NULL THEN has_table_privilege(current_user, 'public.' || rt.table_name, 'SELECT') END AS can_select,
  CASE WHEN to_regclass('public.' || rt.table_name) IS NOT NULL THEN has_table_privilege(current_user, 'public.' || rt.table_name, 'INSERT') END AS can_insert,
  CASE WHEN to_regclass('public.' || rt.table_name) IS NOT NULL THEN has_table_privilege(current_user, 'public.' || rt.table_name, 'UPDATE') END AS can_update,
  CASE WHEN to_regclass('public.' || rt.table_name) IS NOT NULL THEN has_table_privilege(current_user, 'public.' || rt.table_name, 'DELETE') END AS can_delete,
  CASE WHEN to_regclass('public.' || rt.table_name) IS NOT NULL THEN has_table_privilege(current_user, 'public.' || rt.table_name, 'REFERENCES') END AS can_references
FROM relevant_tables rt
ORDER BY rt.table_name;

-- -----------------------------------------------------------------------------
-- 9. SUMMARY / GATE REMINDER
-- -----------------------------------------------------------------------------
SELECT
  '9_summary_notes'::text AS section,
  'READ-ONLY INSPECTION ONLY'::text AS status,
  'Interpret row statuses per section: PASS/ok means the checked item is compatible as reported; WARNING/NOT READY/CONFLICT indicates a blocker or incompatibility to resolve before apply; UNKNOWN means the script could not confirm (missing relation, incompatible ledger, missing schema, or insufficient visibility) — treat as requiring manual verification, not as ready.'::text AS status_guidance,
  'Distinguish: 0009 recorded in ledger (3), 0009 objects existing (7), incompatible definitions (7b), prerequisites (4/6), extensions (5), privileges (8). Section 7 constraint rows include 58 DDL-named constraints; 0009 preflight checks 51 names and 7 PK/UNIQUE-backed names overlap 23 index checks.'::text AS guidance,
  'This static summary does not claim the target database is ready. Do not apply 0009 or start Phase 3 without explicit authorization and confirmed readiness from actual target inspection.'::text AS gate;
