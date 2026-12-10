-- =============================================================================
-- Carepoint - migration 0009: Doctor Qualifications workflow
-- =============================================================================
-- Creates the seven-table, versioned Doctor Qualifications architecture used by
-- the reviewed Doctor professional-registration workflow. This migration is
-- forward-schema authoring only: it does not implement backend/frontend logic,
-- does not run audit-service changes, does not change private document storage
-- infrastructure, and does not apply or verify the live database.
--
-- TABLES (approved architecture)
--   1. doctor_qualification_submissions
--   2. doctor_qualification_submission_specialties
--   3. doctor_qualification_education_entries
--   4. doctor_qualification_experience_entries
--   5. doctor_qualification_documents
--   6. doctor_qualification_submission_documents
--   7. doctor_qualification_reviews
--
-- KEY INVARIANTS
--   * One open Draft/Under Review submission per Doctor (partial unique index).
--   * Sequential versions per Doctor: UNIQUE (doctor_profile_id, version_number).
--   * Submitted, approved, and rejected professional content is immutable.
--   * Historical submissions, reviews, document metadata, and associations are
--     retained; ordinary workflow operations do not delete history.
--   * Rejected-source prefill requires the same Doctor via composite FK
--     (source_submission_id, doctor_profile_id) -> (id, doctor_profile_id);
--     application validation still verifies rejected status and earlier version.
--   * Physical qualification documents are private metadata only (opaque
--     storage_key, no public URLs). Document metadata is immutable.
--   * Submission-document associations prove same-Doctor ownership through
--     composite foreign keys.
--   * doctor_qualification_reviews is the authoritative review record; one
--     review per submission; rejected feedback is non-null and nonblank.
--   * Deferrable commit-time triggers enforce submission/review consistency,
--     declaration/entry consistency, and specialty completeness (1-5 specialties,
--     exactly one primary) for submitted/finalized submissions.
--   * Existing doctor_profiles, doctor_specialties, directory eligibility,
--     invitation behavior, public doctor photo delivery, and old profile-change
--     request tables/logic are not modified by this migration.
--
-- LIVE DATABASE / LEDGER WARNING
--   This file checks the schema_migrations ledger recorded in the target
--   database. It does NOT verify that migrations 0001-0008 have been applied to
--   the live database outside that ledger, and it does NOT execute itself.
--   The live migration ledger and object state must be checked separately
--   before any future execution authorization.
--
-- HOW TO RUN (future, separately authorized only)
--   psql -v ON_ERROR_STOP=1 -U carepoint_app -d carepoint ^
--     -f backend/migrations/0009_doctor_qualifications.sql
--
--   This file owns its transaction. Do not use psql -1.
--
-- ROLLBACK
--   backend/migrations/0009_doctor_qualifications_rollback.sql
--
-- PREREQUISITES
--   Migrations 0001 through 0008 must be recorded, with no later migration.
--   public.doctor_profiles, public.users, and public.specialties must exist.
--   No target 0009 relation, constraint, index, or trigger/function name may
--   already exist.
-- =============================================================================

BEGIN;

DO $preflight$
DECLARE
  missing_prerequisites text;
  unexpected_migrations text;
  missing_required text;
  conflicting_relations text;
  conflicting_indexes text;
  conflicting_constraints text;
  conflicting_routines text;
  conflicting_triggers text;
  ledger_name_type text;
  ledger_applied_at_type text;
  ledger_name_not_null boolean;
  ledger_applied_at_not_null boolean;
  ledger_name_is_primary_key boolean;
BEGIN
  IF to_regclass('public.schema_migrations') IS NULL THEN
    RAISE EXCEPTION '0009 preflight: public.schema_migrations is missing';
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
    RAISE EXCEPTION '0009 preflight: schema_migrations has an unexpected structure';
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
    RAISE EXCEPTION '0009 preflight: schema_migrations.name must be the primary key';
  END IF;

  SELECT string_agg(required.name, ', ' ORDER BY required.name)
    INTO missing_prerequisites
    FROM (VALUES
      ('0001_initial_schema'),
      ('0002_seed_specialties'),
      ('0003_auth'),
      ('0004_auth_roles_and_account_management'),
      ('0005_auth_session_two_factor_ordering_fix'),
      ('0006_doctor_registration'),
      ('0007_doctor_notifications'),
      ('0008_doctor_reviews')
    ) AS required(name)
   WHERE NOT EXISTS (
     SELECT 1
       FROM public.schema_migrations AS applied
      WHERE applied.name = required.name
   );

  IF missing_prerequisites IS NOT NULL THEN
    RAISE EXCEPTION '0009 preflight: prerequisite migration(s) are not recorded: %', missing_prerequisites;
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
      '0008_doctor_reviews'
    );

  IF unexpected_migrations IS NOT NULL THEN
    RAISE EXCEPTION '0009 preflight: unexpected or later migration(s) recorded: %', unexpected_migrations;
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.schema_migrations WHERE name = '0009_doctor_qualifications'
  ) THEN
    RAISE EXCEPTION '0009 preflight: this migration is already recorded';
  END IF;

  SELECT string_agg(required.rel_name, ', ' ORDER BY required.rel_name)
    INTO missing_required
    FROM (VALUES
      ('users'),
      ('doctor_profiles'),
      ('specialties')
    ) AS required(rel_name)
   WHERE to_regclass('public.' || required.rel_name) IS NULL;

  IF missing_required IS NOT NULL THEN
    RAISE EXCEPTION '0009 preflight: required relation(s) missing: %', missing_required;
  END IF;

  SELECT string_agg(expected.relation_name, ', ' ORDER BY expected.relation_name)
    INTO conflicting_relations
    FROM (VALUES
      ('doctor_qualification_submissions'),
      ('doctor_qualification_submission_specialties'),
      ('doctor_qualification_education_entries'),
      ('doctor_qualification_experience_entries'),
      ('doctor_qualification_documents'),
      ('doctor_qualification_submission_documents'),
      ('doctor_qualification_reviews')
    ) AS expected(relation_name)
   WHERE to_regclass('public.' || expected.relation_name) IS NOT NULL;

  IF conflicting_relations IS NOT NULL THEN
    RAISE EXCEPTION '0009 preflight: target relation(s) already exist: %', conflicting_relations;
  END IF;

  SELECT string_agg(expected.index_name, ', ' ORDER BY expected.index_name)
    INTO conflicting_indexes
    FROM (VALUES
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
    ) AS expected(index_name)
   WHERE to_regclass('public.' || expected.index_name) IS NOT NULL;

  IF conflicting_indexes IS NOT NULL THEN
    RAISE EXCEPTION '0009 preflight: target index(es) already exist: %', conflicting_indexes;
  END IF;

  SELECT string_agg(expected.constraint_name, ', ' ORDER BY expected.constraint_name)
    INTO conflicting_constraints
    FROM pg_constraint AS c
    JOIN (VALUES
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
      ('doctor_qualification_documents_profile_fkey'),
      ('doctor_qualification_documents_uploader_fkey'),
      ('doctor_qualification_documents_kind_valid'),
      ('doctor_qualification_documents_media_valid'),
      ('doctor_qualification_documents_size_valid'),
      ('doctor_qualification_documents_storage_key_not_blank'),
      ('doctor_qualification_documents_original_name_not_blank'),
      ('doctor_qualification_documents_extension_not_blank'),
      ('doctor_qualification_documents_sha256_format'),
      ('doctor_qualification_submission_documents_submission_fkey'),
      ('doctor_qualification_submission_documents_document_fkey'),
      ('doctor_qualification_submission_documents_attached_by_fkey'),
      ('doctor_qualification_reviews_submission_fkey'),
      ('doctor_qualification_reviews_reviewer_fkey'),
      ('doctor_qualification_reviews_role_valid'),
      ('doctor_qualification_reviews_decision_valid'),
      ('doctor_qualification_reviews_feedback_valid')
    ) AS expected(constraint_name) ON c.conname = expected.constraint_name
   WHERE c.connamespace = 'public'::regnamespace;

  IF conflicting_constraints IS NOT NULL THEN
    RAISE EXCEPTION '0009 preflight: target constraint(s) already exist: %', conflicting_constraints;
  END IF;

  SELECT string_agg(p.proname, ', ' ORDER BY p.proname)
    INTO conflicting_routines
    FROM pg_proc AS p
    JOIN pg_namespace AS n ON n.oid = p.pronamespace
   WHERE n.nspname = 'public'
     AND p.proname IN (
       'doctor_qualification_submissions_before_write',
       'doctor_qualification_submission_specialties_before_write',
       'doctor_qualification_education_entries_before_write',
       'doctor_qualification_experience_entries_before_write',
       'doctor_qualification_documents_before_write',
       'doctor_qualification_submission_documents_before_write',
       'doctor_qualification_reviews_before_write',
       'doctor_qualification_check_review_consistency',
       'doctor_qualification_check_declaration_consistency',
       'doctor_qualification_check_specialty_consistency'
     );

  IF conflicting_routines IS NOT NULL THEN
    RAISE EXCEPTION '0009 preflight: target routine(s) already exist: %', conflicting_routines;
  END IF;

  SELECT string_agg(t.tgname, ', ' ORDER BY t.tgname)
    INTO conflicting_triggers
    FROM pg_trigger AS t
    JOIN pg_class AS c ON c.oid = t.tgrelid
    JOIN pg_namespace AS n ON n.oid = c.relnamespace
   WHERE n.nspname = 'public'
     AND NOT t.tgisinternal
     AND t.tgname IN (
       'doctor_qualification_submissions_before_write',
       'doctor_qualification_submission_specialties_before_write',
       'doctor_qualification_education_entries_before_write',
       'doctor_qualification_experience_entries_before_write',
       'doctor_qualification_documents_before_write',
       'doctor_qualification_submission_documents_before_write',
       'doctor_qualification_reviews_before_write',
       'doctor_qualification_reviews_consistency',
       'doctor_qualification_submissions_consistency',
       'doctor_qualification_submissions_declaration_consistency',
       'doctor_qualification_education_entries_declaration_consistency',
       'doctor_qualification_experience_entries_declaration_consistency',
       'doctor_qualification_submissions_specialty_consistency',
       'doctor_qualification_submission_specialties_specialty_consistency'
     );

  IF conflicting_triggers IS NOT NULL THEN
    RAISE EXCEPTION '0009 preflight: target trigger(s) already exist: %', conflicting_triggers;
  END IF;
END;
$preflight$;

-- -----------------------------------------------------------------------------
-- 1. Submissions (versioned workflow root)
-- -----------------------------------------------------------------------------
CREATE TABLE public.doctor_qualification_submissions (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  doctor_profile_id BIGINT NOT NULL,
  version_number INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'draft',
  source_submission_id BIGINT,
  title TEXT,
  years_of_experience INTEGER,
  qualifications_summary TEXT,
  education_declared_none BOOLEAN NOT NULL DEFAULT false,
  experience_declared_none BOOLEAN NOT NULL DEFAULT false,
  submitted_at TIMESTAMPTZ,
  submitted_by_user_id BIGINT,
  applied_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),

  CONSTRAINT doctor_qualification_submissions_id_profile_key
    UNIQUE (id, doctor_profile_id),
  CONSTRAINT doctor_qualification_submissions_profile_version_key
    UNIQUE (doctor_profile_id, version_number),
  CONSTRAINT doctor_qualification_submissions_status_valid
    CHECK (status IN ('draft', 'under_review', 'approved', 'rejected')),
  CONSTRAINT doctor_qualification_submissions_version_positive
    CHECK (version_number >= 1),
  CONSTRAINT doctor_qualification_submissions_experience_range
    CHECK (years_of_experience IS NULL OR years_of_experience BETWEEN 0 AND 70),
  CONSTRAINT doctor_qualification_submissions_title_not_blank
    CHECK (title IS NULL OR length(btrim(title)) > 0),
  CONSTRAINT doctor_qualification_submissions_summary_not_blank
    CHECK (qualifications_summary IS NULL OR length(btrim(qualifications_summary)) > 0),
  CONSTRAINT doctor_qualification_submissions_draft_shape
    CHECK (status <> 'draft' OR (submitted_at IS NULL AND submitted_by_user_id IS NULL AND applied_at IS NULL)),
  CONSTRAINT doctor_qualification_submissions_under_review_shape
    CHECK (status <> 'under_review' OR (submitted_at IS NOT NULL AND submitted_by_user_id IS NOT NULL AND applied_at IS NULL)),
  CONSTRAINT doctor_qualification_submissions_approved_shape
    CHECK (status <> 'approved' OR (submitted_at IS NOT NULL AND submitted_by_user_id IS NOT NULL AND applied_at IS NOT NULL)),
  CONSTRAINT doctor_qualification_submissions_rejected_shape
    CHECK (status <> 'rejected' OR (submitted_at IS NOT NULL AND submitted_by_user_id IS NOT NULL AND applied_at IS NULL)),
  CONSTRAINT doctor_qualification_submissions_applied_only_approved
    CHECK (applied_at IS NULL OR status = 'approved'),
  CONSTRAINT doctor_qualification_submissions_profile_fkey
    FOREIGN KEY (doctor_profile_id) REFERENCES public.doctor_profiles(id) ON DELETE RESTRICT,
  CONSTRAINT doctor_qualification_submissions_submitter_fkey
    FOREIGN KEY (submitted_by_user_id) REFERENCES public.users(id) ON DELETE RESTRICT,
  -- Composite same-Doctor source reference. MATCH SIMPLE allows NULL source_submission_id;
  -- when present, the referenced submission must belong to the same doctor_profile_id.
  -- Application validation still verifies rejected status and earlier version.
  CONSTRAINT doctor_qualification_submissions_source_fkey
    FOREIGN KEY (source_submission_id, doctor_profile_id)
    REFERENCES public.doctor_qualification_submissions(id, doctor_profile_id)
    ON DELETE RESTRICT
);

CREATE UNIQUE INDEX doctor_qualification_submissions_one_open
  ON public.doctor_qualification_submissions (doctor_profile_id)
  WHERE status IN ('draft', 'under_review');

CREATE INDEX doctor_qualification_submissions_profile_status_created_idx
  ON public.doctor_qualification_submissions (doctor_profile_id, status, created_at DESC);

CREATE INDEX doctor_qualification_submissions_status_submitted_idx
  ON public.doctor_qualification_submissions (status, submitted_at DESC);

CREATE INDEX doctor_qualification_submissions_source_idx
  ON public.doctor_qualification_submissions (source_submission_id)
  WHERE source_submission_id IS NOT NULL;

-- -----------------------------------------------------------------------------
-- 2. Staged submission specialties
-- -----------------------------------------------------------------------------
CREATE TABLE public.doctor_qualification_submission_specialties (
  submission_id BIGINT NOT NULL,
  doctor_profile_id BIGINT NOT NULL,
  specialty_id BIGINT NOT NULL,
  is_primary BOOLEAN NOT NULL DEFAULT false,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),

  CONSTRAINT doctor_qualification_submission_specialties_pkey
    PRIMARY KEY (submission_id, specialty_id),
  CONSTRAINT doctor_qualification_submission_specialties_submission_fkey
    FOREIGN KEY (submission_id, doctor_profile_id)
    REFERENCES public.doctor_qualification_submissions(id, doctor_profile_id)
    ON DELETE CASCADE,
  CONSTRAINT doctor_qualification_submission_specialties_specialty_fkey
    FOREIGN KEY (specialty_id) REFERENCES public.specialties(id) ON DELETE RESTRICT
);

CREATE UNIQUE INDEX doctor_qualification_submission_specialties_one_primary
  ON public.doctor_qualification_submission_specialties (submission_id)
  WHERE is_primary;

CREATE INDEX doctor_qualification_submission_specialties_specialty_idx
  ON public.doctor_qualification_submission_specialties (specialty_id);

-- -----------------------------------------------------------------------------
-- 3. Structured education entries
-- -----------------------------------------------------------------------------
CREATE TABLE public.doctor_qualification_education_entries (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  submission_id BIGINT NOT NULL,
  doctor_profile_id BIGINT NOT NULL,
  entry_order INTEGER NOT NULL DEFAULT 0,
  institution_name TEXT NOT NULL,
  degree_or_credential TEXT NOT NULL,
  field_of_study TEXT,
  start_year INTEGER,
  end_year INTEGER,
  is_current BOOLEAN NOT NULL DEFAULT false,
  notes TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),

  CONSTRAINT doctor_qualification_education_entries_submission_fkey
    FOREIGN KEY (submission_id, doctor_profile_id)
    REFERENCES public.doctor_qualification_submissions(id, doctor_profile_id)
    ON DELETE CASCADE,
  CONSTRAINT doctor_qualification_education_entries_order_non_negative
    CHECK (entry_order >= 0),
  CONSTRAINT doctor_qualification_education_entries_institution_not_blank
    CHECK (length(btrim(institution_name)) > 0),
  CONSTRAINT doctor_qualification_education_entries_degree_not_blank
    CHECK (length(btrim(degree_or_credential)) > 0),
  CONSTRAINT doctor_qualification_education_entries_field_not_blank
    CHECK (field_of_study IS NULL OR length(btrim(field_of_study)) > 0),
  CONSTRAINT doctor_qualification_education_entries_notes_not_blank
    CHECK (notes IS NULL OR length(btrim(notes)) > 0),
  CONSTRAINT doctor_qualification_education_entries_start_year_range
    CHECK (start_year IS NULL OR start_year BETWEEN 1900 AND 2100),
  CONSTRAINT doctor_qualification_education_entries_end_year_range
    CHECK (end_year IS NULL OR end_year BETWEEN 1900 AND 2100),
  CONSTRAINT doctor_qualification_education_entries_year_order
    CHECK (end_year IS NULL OR start_year IS NULL OR end_year >= start_year),
  CONSTRAINT doctor_qualification_education_entries_current_requires_start
    CHECK (NOT is_current OR start_year IS NOT NULL),
  CONSTRAINT doctor_qualification_education_entries_current_no_end
    CHECK (NOT is_current OR end_year IS NULL)
);

CREATE INDEX doctor_qualification_education_entries_submission_idx
  ON public.doctor_qualification_education_entries (submission_id, entry_order, id);

-- -----------------------------------------------------------------------------
-- 4. Structured experience entries
-- -----------------------------------------------------------------------------
CREATE TABLE public.doctor_qualification_experience_entries (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  submission_id BIGINT NOT NULL,
  doctor_profile_id BIGINT NOT NULL,
  entry_order INTEGER NOT NULL DEFAULT 0,
  organization_name TEXT NOT NULL,
  role_title TEXT NOT NULL,
  location TEXT,
  start_date DATE,
  end_date DATE,
  is_current BOOLEAN NOT NULL DEFAULT false,
  description TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),

  CONSTRAINT doctor_qualification_experience_entries_submission_fkey
    FOREIGN KEY (submission_id, doctor_profile_id)
    REFERENCES public.doctor_qualification_submissions(id, doctor_profile_id)
    ON DELETE CASCADE,
  CONSTRAINT doctor_qualification_experience_entries_order_non_negative
    CHECK (entry_order >= 0),
  CONSTRAINT doctor_qualification_experience_entries_org_not_blank
    CHECK (length(btrim(organization_name)) > 0),
  CONSTRAINT doctor_qualification_experience_entries_role_not_blank
    CHECK (length(btrim(role_title)) > 0),
  CONSTRAINT doctor_qualification_experience_entries_location_not_blank
    CHECK (location IS NULL OR length(btrim(location)) > 0),
  CONSTRAINT doctor_qualification_experience_entries_description_not_blank
    CHECK (description IS NULL OR length(btrim(description)) > 0),
  CONSTRAINT doctor_qualification_experience_entries_date_order
    CHECK (end_date IS NULL OR start_date IS NULL OR end_date >= start_date),
  CONSTRAINT doctor_qualification_experience_entries_current_no_end
    CHECK (NOT is_current OR end_date IS NULL)
);

CREATE INDEX doctor_qualification_experience_entries_submission_idx
  ON public.doctor_qualification_experience_entries (submission_id, entry_order, id);

-- -----------------------------------------------------------------------------
-- 5. Physical document metadata (private, reusable)
-- -----------------------------------------------------------------------------
CREATE TABLE public.doctor_qualification_documents (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  doctor_profile_id BIGINT NOT NULL,
  uploaded_by_user_id BIGINT NOT NULL,
  document_kind TEXT NOT NULL,
  original_filename TEXT NOT NULL,
  media_type TEXT NOT NULL,
  file_extension TEXT NOT NULL,
  size_bytes BIGINT NOT NULL,
  storage_key TEXT NOT NULL,
  sha256_hex TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),

  CONSTRAINT doctor_qualification_documents_id_profile_key
    UNIQUE (id, doctor_profile_id),
  CONSTRAINT doctor_qualification_documents_storage_key_key
    UNIQUE (storage_key),
  CONSTRAINT doctor_qualification_documents_profile_fkey
    FOREIGN KEY (doctor_profile_id) REFERENCES public.doctor_profiles(id) ON DELETE RESTRICT,
  CONSTRAINT doctor_qualification_documents_uploader_fkey
    FOREIGN KEY (uploaded_by_user_id) REFERENCES public.users(id) ON DELETE RESTRICT,
  CONSTRAINT doctor_qualification_documents_kind_valid
    CHECK (document_kind IN (
      'medical_license',
      'board_certification',
      'degree_diploma',
      'training_certificate',
      'employment_verification',
      'identity_document',
      'curriculum_vitae',
      'other_supporting_document'
    )),
  CONSTRAINT doctor_qualification_documents_media_valid
    CHECK (media_type IN ('application/pdf', 'image/jpeg', 'image/png')),
  CONSTRAINT doctor_qualification_documents_size_valid
    CHECK (size_bytes > 0 AND size_bytes <= 5242880),
  CONSTRAINT doctor_qualification_documents_storage_key_not_blank
    CHECK (length(btrim(storage_key)) > 0),
  CONSTRAINT doctor_qualification_documents_original_name_not_blank
    CHECK (length(btrim(original_filename)) > 0),
  CONSTRAINT doctor_qualification_documents_extension_not_blank
    CHECK (length(btrim(file_extension)) > 0),
  CONSTRAINT doctor_qualification_documents_sha256_format
    CHECK (sha256_hex IS NULL OR sha256_hex ~ '^[0-9a-f]{64}$')
);

CREATE INDEX doctor_qualification_documents_profile_created_idx
  ON public.doctor_qualification_documents (doctor_profile_id, created_at DESC);

-- -----------------------------------------------------------------------------
-- 6. Historical submission-document associations (reusable, same-owner proof)
-- -----------------------------------------------------------------------------
CREATE TABLE public.doctor_qualification_submission_documents (
  submission_id BIGINT NOT NULL,
  document_id BIGINT NOT NULL,
  doctor_profile_id BIGINT NOT NULL,
  attached_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  attached_by_user_id BIGINT NOT NULL,

  CONSTRAINT doctor_qualification_submission_documents_pkey
    PRIMARY KEY (submission_id, document_id),
  CONSTRAINT doctor_qualification_submission_documents_submission_fkey
    FOREIGN KEY (submission_id, doctor_profile_id)
    REFERENCES public.doctor_qualification_submissions(id, doctor_profile_id)
    ON DELETE CASCADE,
  CONSTRAINT doctor_qualification_submission_documents_document_fkey
    FOREIGN KEY (document_id, doctor_profile_id)
    REFERENCES public.doctor_qualification_documents(id, doctor_profile_id)
    ON DELETE RESTRICT,
  CONSTRAINT doctor_qualification_submission_documents_attached_by_fkey
    FOREIGN KEY (attached_by_user_id) REFERENCES public.users(id) ON DELETE RESTRICT
);

CREATE INDEX doctor_qualification_submission_documents_document_idx
  ON public.doctor_qualification_submission_documents (document_id);

-- -----------------------------------------------------------------------------
-- 7. Reviews (authoritative review record)
-- -----------------------------------------------------------------------------
CREATE TABLE public.doctor_qualification_reviews (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  submission_id BIGINT NOT NULL,
  doctor_profile_id BIGINT NOT NULL,
  reviewer_user_id BIGINT NOT NULL,
  reviewer_role_snapshot TEXT NOT NULL,
  decision TEXT NOT NULL,
  feedback TEXT,
  reviewed_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),

  CONSTRAINT doctor_qualification_reviews_submission_key
    UNIQUE (submission_id),
  CONSTRAINT doctor_qualification_reviews_submission_fkey
    FOREIGN KEY (submission_id, doctor_profile_id)
    REFERENCES public.doctor_qualification_submissions(id, doctor_profile_id)
    ON DELETE RESTRICT,
  CONSTRAINT doctor_qualification_reviews_reviewer_fkey
    FOREIGN KEY (reviewer_user_id) REFERENCES public.users(id) ON DELETE RESTRICT,
  CONSTRAINT doctor_qualification_reviews_role_valid
    CHECK (reviewer_role_snapshot IN ('admin', 'super_admin')),
  CONSTRAINT doctor_qualification_reviews_decision_valid
    CHECK (decision IN ('approved', 'rejected')),
  CONSTRAINT doctor_qualification_reviews_feedback_valid
    CHECK (
      (decision = 'rejected' AND feedback IS NOT NULL AND length(btrim(feedback)) > 0)
      OR
      (decision = 'approved' AND (feedback IS NULL OR length(btrim(feedback)) > 0))
    )
);

CREATE INDEX doctor_qualification_reviews_reviewer_idx
  ON public.doctor_qualification_reviews (reviewer_user_id, reviewed_at DESC);

-- -----------------------------------------------------------------------------
-- 8. Immutability and controlled-transition triggers
--    These protect historical records and submitted content. They do not replace
--    application authorization, completeness validation, ownership checks, or
--    document-storage controls.
-- -----------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.doctor_qualification_submissions_before_write()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  profile_user_id BIGINT;
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'doctor_qualification_submissions rows are historical and cannot be deleted';
  END IF;

  IF TG_OP = 'INSERT' THEN
    -- Workflow protection: rows are created as drafts; submission/review
    -- transitions are controlled updates.
    IF NEW.status <> 'draft' THEN
      RAISE EXCEPTION 'doctor qualification submissions must be inserted as draft';
    END IF;
    -- Draft creation may have no submitter.
    IF NEW.submitted_by_user_id IS NOT NULL THEN
      SELECT dp.user_id INTO profile_user_id
        FROM public.doctor_profiles AS dp
       WHERE dp.id = NEW.doctor_profile_id;
      IF profile_user_id IS NULL OR profile_user_id <> NEW.submitted_by_user_id THEN
        RAISE EXCEPTION 'submitted_by_user_id must own doctor_profile_id';
      END IF;
    END IF;
    RETURN NEW;
  END IF;

  -- UPDATE
  IF NEW.id <> OLD.id
     OR NEW.doctor_profile_id <> OLD.doctor_profile_id
     OR NEW.version_number <> OLD.version_number
     OR NEW.source_submission_id IS DISTINCT FROM OLD.source_submission_id
     OR NEW.created_at <> OLD.created_at THEN
    RAISE EXCEPTION 'immutable doctor qualification submission identity fields cannot change';
  END IF;

  IF OLD.status = 'draft' THEN
    IF NEW.status NOT IN ('draft', 'under_review') THEN
      RAISE EXCEPTION 'draft submission can only remain draft or move to under_review';
    END IF;
    IF NEW.status = 'under_review' THEN
      IF NEW.submitted_at IS NULL OR NEW.submitted_by_user_id IS NULL OR NEW.applied_at IS NOT NULL THEN
        RAISE EXCEPTION 'under_review submission requires submitted_at/submitted_by_user_id and NULL applied_at';
      END IF;
      SELECT dp.user_id INTO profile_user_id
        FROM public.doctor_profiles AS dp
       WHERE dp.id = NEW.doctor_profile_id;
      IF profile_user_id IS NULL OR profile_user_id <> NEW.submitted_by_user_id THEN
        RAISE EXCEPTION 'submitted_by_user_id must own doctor_profile_id';
      END IF;
    END IF;
    RETURN NEW;
  END IF;

  IF OLD.status = 'under_review' THEN
    IF NEW.title IS DISTINCT FROM OLD.title
       OR NEW.years_of_experience IS DISTINCT FROM OLD.years_of_experience
       OR NEW.qualifications_summary IS DISTINCT FROM OLD.qualifications_summary
       OR NEW.education_declared_none IS DISTINCT FROM OLD.education_declared_none
       OR NEW.experience_declared_none IS DISTINCT FROM OLD.experience_declared_none
       OR NEW.submitted_at IS DISTINCT FROM OLD.submitted_at
       OR NEW.submitted_by_user_id IS DISTINCT FROM OLD.submitted_by_user_id THEN
      RAISE EXCEPTION 'submitted qualification content cannot change after submission';
    END IF;
    IF NEW.status NOT IN ('approved', 'rejected') THEN
      RAISE EXCEPTION 'under_review submission can only move to approved or rejected';
    END IF;
    IF NEW.status = 'approved' AND NEW.applied_at IS NULL THEN
      RAISE EXCEPTION 'approved submission requires applied_at';
    END IF;
    IF NEW.status = 'rejected' AND NEW.applied_at IS NOT NULL THEN
      RAISE EXCEPTION 'rejected submission must not set applied_at';
    END IF;
    RETURN NEW;
  END IF;

  RAISE EXCEPTION 'approved or rejected doctor qualification submissions are immutable';
END;
$$;

CREATE TRIGGER doctor_qualification_submissions_before_write
BEFORE INSERT OR UPDATE OR DELETE ON public.doctor_qualification_submissions
FOR EACH ROW EXECUTE FUNCTION public.doctor_qualification_submissions_before_write();

CREATE OR REPLACE FUNCTION public.doctor_qualification_submission_specialties_before_write()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  target_submission_id BIGINT;
  parent_status TEXT;
BEGIN
  target_submission_id := CASE WHEN TG_OP = 'DELETE' THEN OLD.submission_id ELSE NEW.submission_id END;
  SELECT status INTO parent_status
    FROM public.doctor_qualification_submissions
   WHERE id = target_submission_id;
  IF parent_status IS NULL THEN
    RAISE EXCEPTION 'qualification submission % does not exist', target_submission_id;
  END IF;
  IF parent_status <> 'draft' THEN
    RAISE EXCEPTION 'qualification submission specialties are immutable unless parent submission is draft';
  END IF;
  IF TG_OP = 'UPDATE' AND (NEW.submission_id <> OLD.submission_id OR NEW.doctor_profile_id <> OLD.doctor_profile_id) THEN
    RAISE EXCEPTION 'qualification submission specialty ownership cannot change';
  END IF;
  RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END;
$$;

CREATE TRIGGER doctor_qualification_submission_specialties_before_write
BEFORE INSERT OR UPDATE OR DELETE ON public.doctor_qualification_submission_specialties
FOR EACH ROW EXECUTE FUNCTION public.doctor_qualification_submission_specialties_before_write();

CREATE OR REPLACE FUNCTION public.doctor_qualification_education_entries_before_write()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  target_submission_id BIGINT;
  parent_status TEXT;
BEGIN
  target_submission_id := CASE WHEN TG_OP = 'DELETE' THEN OLD.submission_id ELSE NEW.submission_id END;
  SELECT status INTO parent_status
    FROM public.doctor_qualification_submissions
   WHERE id = target_submission_id;
  IF parent_status IS NULL THEN
    RAISE EXCEPTION 'qualification submission % does not exist', target_submission_id;
  END IF;
  IF parent_status <> 'draft' THEN
    RAISE EXCEPTION 'qualification education entries are immutable unless parent submission is draft';
  END IF;
  IF TG_OP = 'UPDATE' AND (NEW.submission_id <> OLD.submission_id OR NEW.doctor_profile_id <> OLD.doctor_profile_id OR NEW.id <> OLD.id OR NEW.created_at <> OLD.created_at) THEN
    RAISE EXCEPTION 'qualification education entry identity/ownership cannot change';
  END IF;
  RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END;
$$;

CREATE TRIGGER doctor_qualification_education_entries_before_write
BEFORE INSERT OR UPDATE OR DELETE ON public.doctor_qualification_education_entries
FOR EACH ROW EXECUTE FUNCTION public.doctor_qualification_education_entries_before_write();

CREATE OR REPLACE FUNCTION public.doctor_qualification_experience_entries_before_write()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  target_submission_id BIGINT;
  parent_status TEXT;
BEGIN
  target_submission_id := CASE WHEN TG_OP = 'DELETE' THEN OLD.submission_id ELSE NEW.submission_id END;
  SELECT status INTO parent_status
    FROM public.doctor_qualification_submissions
   WHERE id = target_submission_id;
  IF parent_status IS NULL THEN
    RAISE EXCEPTION 'qualification submission % does not exist', target_submission_id;
  END IF;
  IF parent_status <> 'draft' THEN
    RAISE EXCEPTION 'qualification experience entries are immutable unless parent submission is draft';
  END IF;
  IF TG_OP = 'UPDATE' AND (NEW.submission_id <> OLD.submission_id OR NEW.doctor_profile_id <> OLD.doctor_profile_id OR NEW.id <> OLD.id OR NEW.created_at <> OLD.created_at) THEN
    RAISE EXCEPTION 'qualification experience entry identity/ownership cannot change';
  END IF;
  RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END;
$$;

CREATE TRIGGER doctor_qualification_experience_entries_before_write
BEFORE INSERT OR UPDATE OR DELETE ON public.doctor_qualification_experience_entries
FOR EACH ROW EXECUTE FUNCTION public.doctor_qualification_experience_entries_before_write();

CREATE OR REPLACE FUNCTION public.doctor_qualification_documents_before_write()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'qualification physical document metadata is retained and cannot be deleted by ordinary workflow';
  END IF;
  IF TG_OP = 'UPDATE' THEN
    RAISE EXCEPTION 'qualification physical document metadata is immutable';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER doctor_qualification_documents_before_write
BEFORE INSERT OR UPDATE OR DELETE ON public.doctor_qualification_documents
FOR EACH ROW EXECUTE FUNCTION public.doctor_qualification_documents_before_write();

CREATE OR REPLACE FUNCTION public.doctor_qualification_submission_documents_before_write()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  target_submission_id BIGINT;
  parent_status TEXT;
BEGIN
  target_submission_id := CASE WHEN TG_OP = 'DELETE' THEN OLD.submission_id ELSE NEW.submission_id END;
  SELECT status INTO parent_status
    FROM public.doctor_qualification_submissions
   WHERE id = target_submission_id;
  IF parent_status IS NULL THEN
    RAISE EXCEPTION 'qualification submission % does not exist', target_submission_id;
  END IF;
  IF parent_status <> 'draft' THEN
    RAISE EXCEPTION 'qualification document associations are immutable unless parent submission is draft';
  END IF;
  IF TG_OP = 'UPDATE' THEN
    RAISE EXCEPTION 'qualification document associations cannot be updated; detach and attach within a draft if needed';
  END IF;
  RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END;
$$;

CREATE TRIGGER doctor_qualification_submission_documents_before_write
BEFORE INSERT OR UPDATE OR DELETE ON public.doctor_qualification_submission_documents
FOR EACH ROW EXECUTE FUNCTION public.doctor_qualification_submission_documents_before_write();

CREATE OR REPLACE FUNCTION public.doctor_qualification_reviews_before_write()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'qualification reviews are historical and cannot be deleted';
  END IF;
  IF TG_OP = 'UPDATE' THEN
    RAISE EXCEPTION 'qualification reviews are immutable';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER doctor_qualification_reviews_before_write
BEFORE INSERT OR UPDATE OR DELETE ON public.doctor_qualification_reviews
FOR EACH ROW EXECUTE FUNCTION public.doctor_qualification_reviews_before_write();

-- -----------------------------------------------------------------------------
-- 9. Deferred consistency triggers
--    These validate final transaction state at commit. They allow inserting a
--    review and finalizing the submission in either order within the same
--    transaction, provided the final committed state is consistent.
-- -----------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.doctor_qualification_check_review_consistency()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  target_submission_id BIGINT;
  submission_status TEXT;
  submission_profile_id BIGINT;
  review_count INTEGER;
  review_decision TEXT;
  review_profile_id BIGINT;
  review_feedback TEXT;
BEGIN
  IF TG_TABLE_NAME = 'doctor_qualification_reviews' THEN
    target_submission_id := CASE WHEN TG_OP = 'DELETE' THEN OLD.submission_id ELSE NEW.submission_id END;
  ELSIF TG_TABLE_NAME = 'doctor_qualification_submissions' THEN
    target_submission_id := CASE WHEN TG_OP = 'DELETE' THEN OLD.id ELSE NEW.id END;
  ELSE
    RAISE EXCEPTION 'doctor_qualification_check_review_consistency: unsupported table %', TG_TABLE_NAME;
  END IF;

  IF target_submission_id IS NULL THEN
    RETURN NULL;
  END IF;

  SELECT s.status, s.doctor_profile_id
    INTO submission_status, submission_profile_id
    FROM public.doctor_qualification_submissions AS s
   WHERE s.id = target_submission_id;

  IF submission_status IS NULL THEN
    IF TG_OP = 'DELETE' THEN
      RETURN NULL;
    END IF;
    RAISE EXCEPTION 'qualification review references missing submission %', target_submission_id;
  END IF;

  SELECT count(*)::integer,
         max(r.decision),
         max(r.doctor_profile_id::text)::bigint,
         max(r.feedback)
    INTO review_count, review_decision, review_profile_id, review_feedback
    FROM public.doctor_qualification_reviews AS r
   WHERE r.submission_id = target_submission_id;

  IF submission_status IN ('draft', 'under_review') THEN
    IF review_count <> 0 THEN
      RAISE EXCEPTION 'draft/under_review qualification submission % must not have a final review', target_submission_id;
    END IF;
    RETURN NULL;
  END IF;

  IF review_count <> 1 THEN
    RAISE EXCEPTION 'finalized qualification submission % must have exactly one review', target_submission_id;
  END IF;
  IF review_profile_id IS DISTINCT FROM submission_profile_id THEN
    RAISE EXCEPTION 'qualification review/profile ownership mismatch for submission %', target_submission_id;
  END IF;

  IF submission_status = 'approved' THEN
    IF review_decision <> 'approved' THEN
      RAISE EXCEPTION 'approved qualification submission % requires an approved review', target_submission_id;
    END IF;
  ELSIF submission_status = 'rejected' THEN
    IF review_decision <> 'rejected' THEN
      RAISE EXCEPTION 'rejected qualification submission % requires a rejected review', target_submission_id;
    END IF;
    IF review_feedback IS NULL OR length(btrim(review_feedback)) = 0 THEN
      RAISE EXCEPTION 'rejected qualification submission % requires nonblank review feedback', target_submission_id;
    END IF;
  END IF;

  RETURN NULL;
END;
$$;

CREATE CONSTRAINT TRIGGER doctor_qualification_reviews_consistency
AFTER INSERT OR UPDATE OR DELETE ON public.doctor_qualification_reviews
DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW EXECUTE FUNCTION public.doctor_qualification_check_review_consistency();

CREATE CONSTRAINT TRIGGER doctor_qualification_submissions_consistency
AFTER INSERT OR UPDATE OF status, doctor_profile_id ON public.doctor_qualification_submissions
DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW EXECUTE FUNCTION public.doctor_qualification_check_review_consistency();

CREATE OR REPLACE FUNCTION public.doctor_qualification_check_declaration_consistency()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  target_submission_id BIGINT;
  submission_status TEXT;
  education_declared_none BOOLEAN;
  experience_declared_none BOOLEAN;
  education_count INTEGER;
  experience_count INTEGER;
BEGIN
  IF TG_TABLE_NAME = 'doctor_qualification_submissions' THEN
    target_submission_id := CASE WHEN TG_OP = 'DELETE' THEN OLD.id ELSE NEW.id END;
  ELSIF TG_TABLE_NAME IN ('doctor_qualification_education_entries', 'doctor_qualification_experience_entries') THEN
    target_submission_id := CASE WHEN TG_OP = 'DELETE' THEN OLD.submission_id ELSE NEW.submission_id END;
  ELSE
    RAISE EXCEPTION 'doctor_qualification_check_declaration_consistency: unsupported table %', TG_TABLE_NAME;
  END IF;

  IF target_submission_id IS NULL THEN
    RETURN NULL;
  END IF;

  SELECT s.status, s.education_declared_none, s.experience_declared_none
    INTO submission_status, education_declared_none, experience_declared_none
    FROM public.doctor_qualification_submissions AS s
   WHERE s.id = target_submission_id;

  IF submission_status IS NULL THEN
    RETURN NULL;
  END IF;

  -- Drafts may be temporarily incomplete; submitted/finalized states must be consistent.
  IF submission_status NOT IN ('under_review', 'approved', 'rejected') THEN
    RETURN NULL;
  END IF;

  SELECT count(*)::integer INTO education_count
    FROM public.doctor_qualification_education_entries
   WHERE submission_id = target_submission_id;

  SELECT count(*)::integer INTO experience_count
    FROM public.doctor_qualification_experience_entries
   WHERE submission_id = target_submission_id;

  IF education_count = 0 AND NOT education_declared_none THEN
    RAISE EXCEPTION 'qualification submission % has no education entries but education_declared_none is false', target_submission_id;
  END IF;
  IF education_count > 0 AND education_declared_none THEN
    RAISE EXCEPTION 'qualification submission % has education entries but education_declared_none is true', target_submission_id;
  END IF;
  IF experience_count = 0 AND NOT experience_declared_none THEN
    RAISE EXCEPTION 'qualification submission % has no experience entries but experience_declared_none is false', target_submission_id;
  END IF;
  IF experience_count > 0 AND experience_declared_none THEN
    RAISE EXCEPTION 'qualification submission % has experience entries but experience_declared_none is true', target_submission_id;
  END IF;

  RETURN NULL;
END;
$$;

CREATE CONSTRAINT TRIGGER doctor_qualification_submissions_declaration_consistency
AFTER INSERT OR UPDATE OF status, education_declared_none, experience_declared_none
ON public.doctor_qualification_submissions
DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW EXECUTE FUNCTION public.doctor_qualification_check_declaration_consistency();

CREATE CONSTRAINT TRIGGER doctor_qualification_education_entries_declaration_consistency
AFTER INSERT OR UPDATE OR DELETE ON public.doctor_qualification_education_entries
DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW EXECUTE FUNCTION public.doctor_qualification_check_declaration_consistency();

CREATE CONSTRAINT TRIGGER doctor_qualification_experience_entries_declaration_consistency
AFTER INSERT OR UPDATE OR DELETE ON public.doctor_qualification_experience_entries
DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW EXECUTE FUNCTION public.doctor_qualification_check_declaration_consistency();

CREATE OR REPLACE FUNCTION public.doctor_qualification_check_specialty_consistency()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  target_submission_id BIGINT;
  submission_status TEXT;
  specialty_count INTEGER;
  primary_count INTEGER;
BEGIN
  IF TG_TABLE_NAME = 'doctor_qualification_submissions' THEN
    target_submission_id := CASE WHEN TG_OP = 'DELETE' THEN OLD.id ELSE NEW.id END;
  ELSIF TG_TABLE_NAME = 'doctor_qualification_submission_specialties' THEN
    target_submission_id := CASE WHEN TG_OP = 'DELETE' THEN OLD.submission_id ELSE NEW.submission_id END;
  ELSE
    RAISE EXCEPTION 'doctor_qualification_check_specialty_consistency: unsupported table %', TG_TABLE_NAME;
  END IF;

  IF target_submission_id IS NULL THEN
    RETURN NULL;
  END IF;

  SELECT s.status INTO submission_status
    FROM public.doctor_qualification_submissions AS s
   WHERE s.id = target_submission_id;

  IF submission_status IS NULL THEN
    RETURN NULL;
  END IF;

  -- Drafts may be temporarily incomplete; submitted/finalized states must be complete.
  IF submission_status NOT IN ('under_review', 'approved', 'rejected') THEN
    RETURN NULL;
  END IF;

  SELECT count(*)::integer,
         count(*) FILTER (WHERE sp.is_primary)::integer
    INTO specialty_count, primary_count
    FROM public.doctor_qualification_submission_specialties AS sp
   WHERE sp.submission_id = target_submission_id;

  IF specialty_count < 1 OR specialty_count > 5 THEN
    RAISE EXCEPTION 'qualification submission % must have 1 to 5 specialties', target_submission_id;
  END IF;
  IF primary_count <> 1 THEN
    RAISE EXCEPTION 'qualification submission % must have exactly one primary specialty', target_submission_id;
  END IF;

  RETURN NULL;
END;
$$;

CREATE CONSTRAINT TRIGGER doctor_qualification_submissions_specialty_consistency
AFTER INSERT OR UPDATE OF status
ON public.doctor_qualification_submissions
DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW EXECUTE FUNCTION public.doctor_qualification_check_specialty_consistency();

CREATE CONSTRAINT TRIGGER doctor_qualification_submission_specialties_specialty_consistency
AFTER INSERT OR UPDATE OR DELETE ON public.doctor_qualification_submission_specialties
DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW EXECUTE FUNCTION public.doctor_qualification_check_specialty_consistency();

INSERT INTO public.schema_migrations (name, applied_at)
VALUES ('0009_doctor_qualifications', now());

COMMIT;
