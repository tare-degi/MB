-- =============================================================================
-- Carepoint - migration 0014: Patient clinic registration verification (PCRI)
-- =============================================================================
-- Creates the five-table patient clinic registration workflow:
--   1. patient_clinic_registration_submissions
--   2. patient_clinic_registration_documents
--   3. patient_clinic_registration_submission_documents
--   4. patient_clinic_registration_attachment_history
--   5. patient_clinic_registration_reviews
--
-- Also extends public.patient_notifications (patient_notifications_type_valid)
-- to allow patient_registration_approved and patient_registration_rejected.
--
-- KEY INVARIANTS
--   * Submission statuses: under_review, approved, rejected only (no draft).
--   * Sequential versions per patient profile: UNIQUE (patient_profile_id, version_number).
--   * One open submission per patient profile: partial unique index on
--     (patient_profile_id) WHERE status = 'under_review'.
--   * Exactly one mandatory clinic_registration_card per submitted registration.
--   * Submitted applications are immutable; documents attached to submitted
--     applications cannot be detached or deleted.
--   * Document metadata is immutable once attached.
--   * Reviews are authoritative; one review per submission; rejected feedback
--     is non-null and nonblank.
--   * Submission-document associations prove same-patient ownership through
--     composite foreign keys.
--   * Document metadata is private (opaque storage_key, no public URLs).
--   * attachment_sealed flag prevents changes after submission.
--   * Four SECURITY DEFINER functions: submission creation, review,
--     deletion request, deletion finalization.
--   * Fixed safe search_path = 'pg_catalog, public'; schema-qualified references.
--   * Original tables, functions, and dependencies are not modified.
--
-- LIVE DATABASE / LEDGER WARNING
--   This file checks the schema_migrations ledger recorded in the target
--   database. It does NOT verify that migrations 0001-0013 have been applied
--   to the live database outside that ledger, and it does NOT execute itself.
--   The live migration ledger and object state must be checked separately
--   before any future execution authorization.
--
-- HOW TO RUN (future, separately authorized only)
--   psql -v ON_ERROR_STOP=1 -U carepoint_app -d carepoint_migration_test ^
--     -f backend/migrations/0014_patient_clinic_registration.sql
--
--   This file owns its transaction. Do not use psql -1.
--
-- ROLLBACK
--   No rollback script is provided. Do not create an automatic rollback script.
--
-- PREREQUISITES
--   Migrations 0001 through 0013 must be recorded, with no later migration.
--   public.users, public.patient_profiles, public.patient_notifications, and
--   public.auth_audit_log must exist.
--   patient_notifications_type_valid must exist on public.patient_notifications.
--   Roles carepoint_app, carepoint_test_app, and carepoint_cleanup must exist.
--   No target 0014 relation, sequence, constraint, index, trigger, or routine
--   name may already exist.
--
-- OWNERSHIP NOTE
--   This file does not switch roles (SET ROLE) or run ALTER ... OWNER TO.
--   Comments mentioning carepoint_owner do not establish database ownership.
-- =============================================================================

BEGIN;

DO $preflight$
DECLARE
  missing_prerequisites text;
  unexpected_migrations text;
  missing_required text;
  missing_roles text;
  conflicting_relations text;
  conflicting_sequences text;
  conflicting_indexes text;
  conflicting_constraints text;
  conflicting_routines text;
  conflicting_triggers text;
  ledger_name_type text;
  ledger_applied_at_type text;
  ledger_name_not_null boolean;
  ledger_applied_at_not_null boolean;
  ledger_applied_at_has_default boolean;
  ledger_name_is_primary_key boolean;
  notifications_type_def text;
BEGIN
  IF to_regclass('public.schema_migrations') IS NULL THEN
    RAISE EXCEPTION '0014 preflight: public.schema_migrations is missing';
  END IF;

  SELECT format_type(a.atttypid, a.atttypmod), a.attnotnull
    INTO ledger_name_type, ledger_name_not_null
    FROM pg_attribute AS a
   WHERE a.attrelid = 'public.schema_migrations'::regclass
     AND a.attname = 'name'
     AND a.attnum > 0
     AND NOT a.attisdropped;

  SELECT format_type(a.atttypid, a.atttypmod), a.attnotnull, a.atthasdef
    INTO ledger_applied_at_type, ledger_applied_at_not_null, ledger_applied_at_has_default
    FROM pg_attribute AS a
   WHERE a.attrelid = 'public.schema_migrations'::regclass
     AND a.attname = 'applied_at'
     AND a.attnum > 0
     AND NOT a.attisdropped;

  IF ledger_name_type IS DISTINCT FROM 'text'
     OR ledger_name_not_null IS DISTINCT FROM true
     OR ledger_applied_at_type IS DISTINCT FROM 'timestamp with time zone'
     OR ledger_applied_at_not_null IS DISTINCT FROM true
     OR ledger_applied_at_has_default IS DISTINCT FROM true THEN
    RAISE EXCEPTION '0014 preflight: schema_migrations has an unexpected structure or missing applied_at default';
  END IF;

  IF NOT EXISTS (
    SELECT 1
      FROM pg_attrdef AS d
      JOIN pg_attribute AS a
        ON a.attrelid = d.adrelid
       AND a.attnum = d.adnum
     WHERE d.adrelid = 'public.schema_migrations'::regclass
       AND a.attname = 'applied_at'
       AND NOT a.attisdropped
  ) THEN
    RAISE EXCEPTION '0014 preflight: schema_migrations.applied_at default expression is missing';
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
    RAISE EXCEPTION '0014 preflight: schema_migrations.name must be the primary key';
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
      ('0008_doctor_reviews'),
      ('0009_unified_verification_and_contact_changes'),
      ('0010_doctor_date_availabilities'),
      ('0011_appointment_offers'),
      ('0012_offer_booking_support'),
      ('0013_doctor_offer_booked_notification')
    ) AS required(name)
   WHERE NOT EXISTS (
      SELECT 1
        FROM public.schema_migrations AS applied
       WHERE applied.name = required.name
    );

  IF missing_prerequisites IS NOT NULL THEN
    RAISE EXCEPTION '0014 preflight: prerequisite migration(s) are not recorded: %', missing_prerequisites;
  END IF;

  SELECT string_agg(name, ', ' ORDER BY name)
    INTO unexpected_migrations
    FROM public.schema_migrations
   WHERE name NOT IN (
      '0001_initial_schema',
      '0002_seed_specialties',
      '0003_auth',
      ('0004_auth_roles_and_account_management'),
      ('0005_auth_session_two_factor_ordering_fix'),
      ('0006_doctor_registration'),
      ('0007_doctor_notifications'),
      ('0008_doctor_reviews'),
      ('0009_unified_verification_and_contact_changes'),
      ('0010_doctor_date_availabilities'),
      ('0011_appointment_offers'),
      ('0012_offer_booking_support'),
      ('0013_doctor_offer_booked_notification')
    );

  IF unexpected_migrations IS NOT NULL THEN
    RAISE EXCEPTION '0014 preflight: unexpected or later migration(s) recorded: %', unexpected_migrations;
  END IF;

  IF EXISTS (
    SELECT 1 FROM public.schema_migrations WHERE name = '0014_patient_clinic_registration'
  ) THEN
    RAISE EXCEPTION '0014 preflight: this migration is already recorded';
  END IF;

  SELECT string_agg(required.rel_name, ', ' ORDER BY required.rel_name)
    INTO missing_required
    FROM (VALUES
      ('users'),
      ('patient_profiles'),
      ('patient_notifications'),
      ('auth_audit_log')
    ) AS required(rel_name)
   WHERE to_regclass('public.' || required.rel_name) IS NULL;

  IF missing_required IS NOT NULL THEN
    RAISE EXCEPTION '0014 preflight: required relation(s) missing: %', missing_required;
  END IF;

  SELECT pg_get_constraintdef(c.oid)
    INTO notifications_type_def
    FROM pg_constraint AS c
   WHERE c.conrelid = 'public.patient_notifications'::regclass
     AND c.conname = 'patient_notifications_type_valid'
     AND c.contype = 'c';

  IF notifications_type_def IS NULL THEN
    RAISE EXCEPTION '0014 preflight: patient_notifications_type_valid constraint is missing';
  END IF;

  IF notifications_type_def NOT LIKE '%''appointment_rescheduled''%'
     OR notifications_type_def NOT LIKE '%''offer_published''%'
     OR notifications_type_def NOT LIKE '%''offer_booked''%' THEN
    RAISE EXCEPTION '0014 preflight: patient_notifications_type_valid has unexpected definition: %', notifications_type_def;
  END IF;

  SELECT string_agg(required_role.rolname, ', ' ORDER BY required_role.rolname)
    INTO missing_roles
    FROM (VALUES
      ('carepoint_app'),
      ('carepoint_test_app'),
      ('carepoint_cleanup')
    ) AS required_role(rolname)
   WHERE NOT EXISTS (
      SELECT 1
        FROM pg_roles AS r
       WHERE r.rolname = required_role.rolname
    );

  IF missing_roles IS NOT NULL THEN
    RAISE EXCEPTION '0014 preflight: required role(s) missing: %', missing_roles;
  END IF;

  IF to_regprocedure('pg_catalog.gen_random_uuid()') IS NULL THEN
    RAISE EXCEPTION '0014 preflight: required function pg_catalog.gen_random_uuid() is missing';
  END IF;

  SELECT string_agg(expected.relation_name, ', ' ORDER BY expected.relation_name)
    INTO conflicting_relations
    FROM (VALUES
      ('patient_clinic_registration_submissions'),
      ('patient_clinic_registration_documents'),
      ('patient_clinic_registration_submission_documents'),
      ('patient_clinic_registration_attachment_history'),
      ('patient_clinic_registration_reviews')
    ) AS expected(relation_name)
   WHERE to_regclass('public.' || expected.relation_name) IS NOT NULL;

  IF conflicting_relations IS NOT NULL THEN
    RAISE EXCEPTION '0014 preflight: target relation(s) already exist: %', conflicting_relations;
  END IF;

  SELECT string_agg(expected.sequence_name, ', ' ORDER BY expected.sequence_name)
    INTO conflicting_sequences
    FROM pg_class AS c
    JOIN pg_namespace AS n ON n.oid = c.relnamespace
    JOIN (VALUES
      ('patient_clinic_registration_submissions_id_seq'),
      ('patient_clinic_registration_documents_id_seq'),
      ('patient_clinic_registration_attachment_history_id_seq'),
      ('patient_clinic_registration_reviews_id_seq')
    ) AS expected(sequence_name) ON c.relname = expected.sequence_name
   WHERE n.nspname = 'public'
     AND c.relkind = 'S';

  IF conflicting_sequences IS NOT NULL THEN
    RAISE EXCEPTION '0014 preflight: target sequence(s) already exist: %', conflicting_sequences;
  END IF;

  SELECT string_agg(expected.index_name, ', ' ORDER BY expected.index_name)
    INTO conflicting_indexes
    FROM pg_class AS c
    JOIN pg_namespace AS n ON n.oid = c.relnamespace
    JOIN (VALUES
      ('patient_clinic_registration_submissions_pkey'),
      ('patient_clinic_registration_submissions_id_profile_key'),
      ('patient_clinic_registration_submissions_profile_version_key'),
      ('patient_clinic_registration_submissions_one_open'),
      ('patient_clinic_registration_submissions_profile_status_created_idx'),
      ('patient_clinic_registration_submissions_source_idx'),
      ('patient_clinic_registration_documents_pkey'),
      ('patient_clinic_registration_documents_id_profile_key'),
      ('patient_clinic_registration_documents_storage_key_key'),
      ('patient_clinic_registration_documents_profile_created_idx'),
      ('patient_clinic_registration_submission_documents_pkey'),
      ('patient_clinic_registration_submission_documents_document_idx'),
      ('patient_clinic_registration_attachment_history_pkey'),
      ('patient_clinic_registration_attachment_history_submission_idx'),
      ('patient_clinic_registration_attachment_history_document_idx'),
      ('patient_clinic_registration_reviews_pkey'),
      ('patient_clinic_registration_reviews_submission_key'),
      ('patient_clinic_registration_reviews_reviewer_idx')
    ) AS expected(index_name) ON c.relname = expected.index_name
   WHERE n.nspname = 'public'
     AND c.relkind IN ('i', 'I');

  IF conflicting_indexes IS NOT NULL THEN
    RAISE EXCEPTION '0014 preflight: target index(es) already exist: %', conflicting_indexes;
  END IF;

  SELECT string_agg(expected.constraint_name, ', ' ORDER BY expected.constraint_name)
    INTO conflicting_constraints
    FROM pg_constraint AS c
    JOIN (VALUES
      ('patient_clinic_registration_submissions_pkey'),
      ('patient_clinic_registration_submissions_status_valid'),
      ('patient_clinic_registration_submissions_version_positive'),
      ('patient_clinic_registration_submissions_id_profile_key'),
      ('patient_clinic_registration_submissions_profile_version_key'),
      ('patient_clinic_registration_submissions_profile_fkey'),
      ('patient_clinic_registration_submissions_source_fkey'),
      ('patient_clinic_registration_documents_pkey'),
      ('patient_clinic_registration_documents_id_profile_key'),
      ('patient_clinic_registration_documents_storage_key_key'),
      ('patient_clinic_registration_documents_kind_valid'),
      ('patient_clinic_registration_documents_media_valid'),
      ('patient_clinic_registration_documents_size_valid'),
      ('patient_clinic_registration_documents_storage_key_not_blank'),
      ('patient_clinic_registration_documents_original_name_not_blank'),
      ('patient_clinic_registration_documents_extension_not_blank'),
      ('patient_clinic_registration_documents_sha256_format'),
      ('patient_clinic_registration_documents_profile_fkey'),
      ('patient_clinic_registration_documents_uploader_fkey'),
      ('patient_clinic_registration_submission_documents_pkey'),
      ('patient_clinic_registration_submission_documents_submission_fkey'),
      ('patient_clinic_registration_submission_documents_document_fkey'),
      ('patient_clinic_registration_submission_documents_attached_by_fkey'),
      ('patient_clinic_registration_attachment_history_pkey'),
      ('patient_clinic_registration_attachment_history_submission_fkey'),
      ('patient_clinic_registration_attachment_history_attacher_fkey'),
      ('patient_clinic_registration_attachment_history_detacher_fkey'),
      ('patient_clinic_registration_reviews_pkey'),
      ('patient_clinic_registration_reviews_submission_key'),
      ('patient_clinic_registration_reviews_submission_fkey'),
      ('patient_clinic_registration_reviews_reviewer_fkey'),
      ('patient_clinic_registration_reviews_decision_valid'),
      ('patient_clinic_registration_reviews_feedback_valid')
    ) AS expected(constraint_name) ON c.conname = expected.constraint_name
   WHERE c.connamespace = 'public'::regnamespace;

  IF conflicting_constraints IS NOT NULL THEN
    RAISE EXCEPTION '0014 preflight: target constraint(s) already exist: %', conflicting_constraints;
  END IF;

  SELECT string_agg(p.proname, ', ' ORDER BY p.proname)
    INTO conflicting_routines
    FROM pg_proc AS p
    JOIN pg_namespace AS n ON n.oid = p.pronamespace
   WHERE n.nspname = 'public'
     AND p.proname IN (
      'create_patient_clinic_registration_submission',
      'review_patient_clinic_registration_submission',
      'request_patient_clinic_registration_deletion',
      'finalize_patient_clinic_registration_deletion',
      'patient_clinic_registration_submissions_before_write',
      'patient_clinic_registration_documents_before_write',
      'patient_clinic_registration_submission_documents_before_write',
      'patient_clinic_registration_reviews_before_write',
      'patient_cr_submissions_reviews_consistency'
    );

  IF conflicting_routines IS NOT NULL THEN
    RAISE EXCEPTION '0014 preflight: target routine(s) already exist: %', conflicting_routines;
  END IF;

  SELECT string_agg(t.tgname, ', ' ORDER BY t.tgname)
    INTO conflicting_triggers
    FROM pg_trigger AS t
    JOIN pg_class AS c ON c.oid = t.tgrelid
    JOIN pg_namespace AS n ON n.oid = c.relnamespace
   WHERE n.nspname = 'public'
     AND NOT t.tgisinternal
     AND t.tgname IN (
      'patient_clinic_registration_submissions_before_write',
      'patient_clinic_registration_documents_before_write',
      'patient_clinic_registration_submission_documents_before_write',
      'patient_clinic_registration_reviews_before_write',
      'patient_clinic_registration_reviews_consistency',
      'patient_clinic_registration_submissions_consistency'
    );

  IF conflicting_triggers IS NOT NULL THEN
    RAISE EXCEPTION '0014 preflight: target trigger(s) already exist: %', conflicting_triggers;
  END IF;
END;
$preflight$;

-- -----------------------------------------------------------------------------
-- 1. Submissions (versioned workflow root)
-- -----------------------------------------------------------------------------
CREATE TABLE public.patient_clinic_registration_submissions (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  patient_profile_id BIGINT NOT NULL,
  version_number INTEGER NOT NULL,
  status TEXT NOT NULL,
  attachment_sealed BOOLEAN NOT NULL DEFAULT FALSE,
  deletion_finalized BOOLEAN NOT NULL DEFAULT FALSE,
  source_submission_id BIGINT,
  submitted_at TIMESTAMPTZ,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT now(),

  CONSTRAINT patient_clinic_registration_submissions_status_valid
    CHECK (status IN ('under_review', 'approved', 'rejected')),
  CONSTRAINT patient_clinic_registration_submissions_version_positive
    CHECK (version_number > 0),

  CONSTRAINT patient_clinic_registration_submissions_id_profile_key
    UNIQUE (id, patient_profile_id),
  CONSTRAINT patient_clinic_registration_submissions_profile_version_key
    UNIQUE (patient_profile_id, version_number),
  CONSTRAINT patient_clinic_registration_submissions_profile_fkey
    FOREIGN KEY (patient_profile_id) REFERENCES public.patient_profiles(id) ON DELETE RESTRICT,
  CONSTRAINT patient_clinic_registration_submissions_source_fkey
    FOREIGN KEY (source_submission_id, patient_profile_id)
      REFERENCES public.patient_clinic_registration_submissions(id, patient_profile_id)
      ON DELETE RESTRICT
);

CREATE UNIQUE INDEX patient_clinic_registration_submissions_one_open
  ON public.patient_clinic_registration_submissions (patient_profile_id)
  WHERE status = 'under_review';

CREATE INDEX patient_clinic_registration_submissions_profile_status_created_idx
  ON public.patient_clinic_registration_submissions (patient_profile_id, status, created_at DESC);

CREATE INDEX patient_clinic_registration_submissions_source_idx
  ON public.patient_clinic_registration_submissions (source_submission_id)
  WHERE source_submission_id IS NOT NULL;

-- -----------------------------------------------------------------------------
-- 2. Document metadata (private, reusable)
-- -----------------------------------------------------------------------------
CREATE TABLE public.patient_clinic_registration_documents (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  patient_profile_id BIGINT NOT NULL,
  uploaded_by_user_id BIGINT NOT NULL,
  document_kind TEXT NOT NULL,
  original_filename TEXT NOT NULL,
  media_type TEXT NOT NULL,
  file_extension TEXT NOT NULL,
  size_bytes BIGINT NOT NULL,
  storage_key TEXT NOT NULL,
  sha256_hex TEXT,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  deletion_pending BOOLEAN NOT NULL DEFAULT false,
  deletion_confirmed BOOLEAN NOT NULL DEFAULT false,
  cleanup_claim_token TEXT NULL,
  cleanup_claim_expires_at TIMESTAMPTZ NULL,

  CONSTRAINT patient_clinic_registration_documents_id_profile_key
    UNIQUE (id, patient_profile_id),
  CONSTRAINT patient_clinic_registration_documents_storage_key_key
    UNIQUE (storage_key),
  CONSTRAINT patient_clinic_registration_documents_profile_fkey
    FOREIGN KEY (patient_profile_id) REFERENCES public.patient_profiles(id) ON DELETE RESTRICT,
  CONSTRAINT patient_clinic_registration_documents_uploader_fkey
    FOREIGN KEY (uploaded_by_user_id) REFERENCES public.users(id) ON DELETE RESTRICT,
  CONSTRAINT patient_clinic_registration_documents_kind_valid
    CHECK (document_kind IN (
      'clinic_registration_card',
      'medical_document',
      'identity_document',
      'other_supporting_document'
    )),
  CONSTRAINT patient_clinic_registration_documents_media_valid
    CHECK (media_type IN ('application/pdf', 'image/jpeg', 'image/png')),
  CONSTRAINT patient_clinic_registration_documents_size_valid
    CHECK (size_bytes > 0 AND size_bytes <= 5242880),
  CONSTRAINT patient_clinic_registration_documents_storage_key_not_blank
    CHECK (length(btrim(storage_key)) > 0),
  CONSTRAINT patient_clinic_registration_documents_original_name_not_blank
    CHECK (length(btrim(original_filename)) > 0),
  CONSTRAINT patient_clinic_registration_documents_extension_not_blank
    CHECK (length(btrim(file_extension)) > 0),
  CONSTRAINT patient_clinic_registration_documents_sha256_format
    CHECK (sha256_hex IS NULL OR sha256_hex ~ '^[0-9a-f]{64}$')
);

CREATE INDEX patient_clinic_registration_documents_profile_created_idx
  ON public.patient_clinic_registration_documents (patient_profile_id, created_at DESC);

-- -----------------------------------------------------------------------------
-- 3. Submission-document associations (reusable, same-owner proof)
-- -----------------------------------------------------------------------------
CREATE TABLE public.patient_clinic_registration_submission_documents (
  submission_id BIGINT NOT NULL,
  document_id BIGINT NOT NULL,
  patient_profile_id BIGINT NOT NULL,
  attached_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  attached_by_user_id BIGINT NOT NULL,

  CONSTRAINT patient_clinic_registration_submission_documents_pkey
    PRIMARY KEY (submission_id, document_id),
  CONSTRAINT patient_clinic_registration_submission_documents_submission_fkey
    FOREIGN KEY (submission_id, patient_profile_id)
      REFERENCES public.patient_clinic_registration_submissions(id, patient_profile_id)
      ON DELETE RESTRICT,
  CONSTRAINT patient_clinic_registration_submission_documents_document_fkey
    FOREIGN KEY (document_id, patient_profile_id)
      REFERENCES public.patient_clinic_registration_documents(id, patient_profile_id)
      ON DELETE RESTRICT,
  CONSTRAINT patient_clinic_registration_submission_documents_attached_by_fkey
    FOREIGN KEY (attached_by_user_id) REFERENCES public.users(id) ON DELETE RESTRICT
);

CREATE INDEX patient_clinic_registration_submission_documents_document_idx
  ON public.patient_clinic_registration_submission_documents (document_id);

-- -----------------------------------------------------------------------------
-- 3a. Attachment history (preserves evidence for deleted associations)
-- -----------------------------------------------------------------------------
CREATE TABLE public.patient_clinic_registration_attachment_history (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  submission_id BIGINT NOT NULL,
  document_id BIGINT NOT NULL,
  patient_profile_id BIGINT NOT NULL,
  attached_at TIMESTAMPTZ NOT NULL,
  attached_by_user_id BIGINT NOT NULL,
  detached_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  detached_by_user_id BIGINT,
  document_storage_key TEXT NOT NULL,
  document_media_type TEXT NOT NULL,
  document_size_bytes BIGINT NOT NULL,
  document_original_filename TEXT NOT NULL,
  document_sha256_hex TEXT,
  deletion_context TEXT NOT NULL DEFAULT 'submission_deletion',

  CONSTRAINT patient_clinic_registration_attachment_history_submission_fkey
    FOREIGN KEY (submission_id, patient_profile_id)
      REFERENCES public.patient_clinic_registration_submissions(id, patient_profile_id)
      ON DELETE RESTRICT,
  CONSTRAINT patient_clinic_registration_attachment_history_attacher_fkey
    FOREIGN KEY (attached_by_user_id) REFERENCES public.users(id) ON DELETE RESTRICT,
  CONSTRAINT patient_clinic_registration_attachment_history_detacher_fkey
    FOREIGN KEY (detached_by_user_id) REFERENCES public.users(id) ON DELETE RESTRICT
);

CREATE INDEX patient_clinic_registration_attachment_history_submission_idx
  ON public.patient_clinic_registration_attachment_history (submission_id);

CREATE INDEX patient_clinic_registration_attachment_history_document_idx
  ON public.patient_clinic_registration_attachment_history (document_id);

-- -----------------------------------------------------------------------------
-- 4. Reviews (authoritative review record)
-- -----------------------------------------------------------------------------
CREATE TABLE public.patient_clinic_registration_reviews (
  id BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  submission_id BIGINT NOT NULL,
  patient_profile_id BIGINT NOT NULL,
  reviewer_user_id BIGINT NOT NULL,
  decision TEXT NOT NULL,
  feedback TEXT,
  reviewed_at TIMESTAMPTZ NOT NULL DEFAULT now(),
  created_at TIMESTAMPTZ NOT NULL DEFAULT now(),

  CONSTRAINT patient_clinic_registration_reviews_submission_key
    UNIQUE (submission_id),
  CONSTRAINT patient_clinic_registration_reviews_submission_fkey
    FOREIGN KEY (submission_id, patient_profile_id)
      REFERENCES public.patient_clinic_registration_submissions(id, patient_profile_id)
      ON DELETE RESTRICT,
  CONSTRAINT patient_clinic_registration_reviews_reviewer_fkey
    FOREIGN KEY (reviewer_user_id) REFERENCES public.users(id) ON DELETE RESTRICT,
  CONSTRAINT patient_clinic_registration_reviews_decision_valid
    CHECK (decision IN ('approved', 'rejected')),
  CONSTRAINT patient_clinic_registration_reviews_feedback_valid
    CHECK (
      (decision = 'rejected' AND feedback IS NOT NULL AND length(btrim(feedback)) > 0)
      OR
      (decision = 'approved' AND feedback IS NULL)
    )
);

CREATE INDEX patient_clinic_registration_reviews_reviewer_idx
  ON public.patient_clinic_registration_reviews (reviewer_user_id, reviewed_at DESC);

-- -----------------------------------------------------------------------------
-- 4a. Extend patient_notifications.type to allow PCRI review notifications
-- -----------------------------------------------------------------------------
ALTER TABLE public.patient_notifications
  DROP CONSTRAINT patient_notifications_type_valid,
  ADD CONSTRAINT patient_notifications_type_valid
    CHECK (type IN (
      'appointment_rescheduled',
      'offer_published',
      'offer_booked',
      'patient_registration_approved',
      'patient_registration_rejected'
    ));

-- -----------------------------------------------------------------------------
-- 5. SECURITY DEFINER operations
-- -----------------------------------------------------------------------------

-- 5a. Submission creation
CREATE OR REPLACE FUNCTION public.create_patient_clinic_registration_submission(
  p_patient_profile_id BIGINT,
  p_document_ids BIGINT[]
) RETURNS BIGINT
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = 'pg_catalog', 'public'
AS $$
DECLARE
  v_submission_id BIGINT;
  v_version_number INTEGER;
  v_latest_status TEXT;
  v_latest_id BIGINT;
  v_latest_submitted_at TIMESTAMPTZ;
  v_patient_user_id BIGINT;
  v_doc_id BIGINT;
  v_doc_owner BIGINT;
  v_doc_pending BOOLEAN;
  v_doc_confirmed BOOLEAN;
  v_doc_created_at TIMESTAMPTZ;
  v_card_count INTEGER;
  v_source_submission_id BIGINT;
BEGIN
  -- Caller authorization: only carepoint_app or carepoint_test_app may create submissions
  IF session_user <> 'carepoint_app' AND session_user <> 'carepoint_test_app' THEN
    RAISE EXCEPTION 'Unauthorized caller: %', session_user;
  END IF;

  IF p_document_ids IS NULL OR COALESCE(cardinality(p_document_ids), 0) = 0 THEN
    RAISE EXCEPTION 'Submission must include at least one document';
  END IF;

  -- Lock the patient profile row first (serializes all submissions for this patient)
  SELECT user_id INTO STRICT v_patient_user_id
    FROM public.patient_profiles
   WHERE id = p_patient_profile_id
     FOR UPDATE;

  -- Read the immediately previous submission
  SELECT id, version_number, status, submitted_at
    INTO v_latest_id, v_version_number, v_latest_status, v_latest_submitted_at
    FROM public.patient_clinic_registration_submissions
   WHERE patient_profile_id = p_patient_profile_id
   ORDER BY version_number DESC
   LIMIT 1
     FOR UPDATE;

  -- Validate resubmission rules: no under_review or approved; rejected allows resubmit
  IF v_latest_status = 'approved' THEN
    RAISE EXCEPTION 'Cannot resubmit after approval';
  END IF;
  IF v_latest_status = 'under_review' THEN
    RAISE EXCEPTION 'Submission already under review';
  END IF;

  -- Calculate version number
  v_version_number := COALESCE(v_version_number, 0) + 1;

  -- Determine source submission (only previous rejected submission belonging to this patient)
  IF v_latest_status = 'rejected' THEN
    v_source_submission_id := v_latest_id;
  ELSE
    v_source_submission_id := NULL;
  END IF;

  -- Insert submission as under_review
  INSERT INTO public.patient_clinic_registration_submissions (
    patient_profile_id, version_number, status, submitted_at,
    source_submission_id, created_at, updated_at
  )
  VALUES (
    p_patient_profile_id, v_version_number, 'under_review', now(),
    v_source_submission_id, now(), now()
  )
  RETURNING id INTO v_submission_id;

  -- Attach documents with validation in deterministic ascending ID order
  FOR v_doc_id IN
    SELECT DISTINCT doc_id
      FROM unnest(p_document_ids) AS doc_id
     ORDER BY doc_id
  LOOP
    IF v_doc_id IS NULL THEN
      RAISE EXCEPTION 'Document ID must not be null';
    END IF;

    SELECT patient_profile_id, deletion_pending, deletion_confirmed, created_at
      INTO v_doc_owner, v_doc_pending, v_doc_confirmed, v_doc_created_at
      FROM public.patient_clinic_registration_documents
     WHERE id = v_doc_id
       FOR UPDATE;

    IF v_doc_owner IS NULL THEN
      RAISE EXCEPTION 'Document % does not exist', v_doc_id;
    END IF;
    IF v_doc_owner <> p_patient_profile_id THEN
      RAISE EXCEPTION 'Document % does not belong to patient profile %', v_doc_id, p_patient_profile_id;
    END IF;
    IF v_doc_pending OR v_doc_confirmed THEN
      RAISE EXCEPTION 'Document % is pending deletion', v_doc_id;
    END IF;

    -- Reuse is allowed only from the immediately preceding rejected submission.
    -- Documents attached to any earlier submission, or older unattached documents
    -- created before the previous submission, are not reusable.
    IF EXISTS (
      SELECT 1
        FROM public.patient_clinic_registration_submission_documents AS sd
       WHERE sd.document_id = v_doc_id
         AND (v_source_submission_id IS NULL OR sd.submission_id <> v_source_submission_id)
    ) THEN
      RAISE EXCEPTION 'Document % cannot be reused from a prior submission', v_doc_id;
    END IF;

    IF v_latest_id IS NOT NULL
       AND v_latest_submitted_at IS NOT NULL
       AND v_doc_created_at < v_latest_submitted_at
       AND NOT EXISTS (
         SELECT 1
           FROM public.patient_clinic_registration_submission_documents AS sd
          WHERE sd.document_id = v_doc_id
            AND sd.submission_id = v_source_submission_id
       ) THEN
      RAISE EXCEPTION 'Document % is an older document not attached to the immediately preceding rejected submission', v_doc_id;
    END IF;

    INSERT INTO public.patient_clinic_registration_submission_documents (
      submission_id, document_id, patient_profile_id, attached_at, attached_by_user_id
    ) VALUES (
      v_submission_id, v_doc_id, p_patient_profile_id, now(), v_patient_user_id
    );
  END LOOP;

  -- Verify exactly one mandatory clinic registration card attached
  SELECT COUNT(*) INTO v_card_count
  FROM public.patient_clinic_registration_submission_documents sd
  JOIN public.patient_clinic_registration_documents d ON d.id = sd.document_id
  WHERE sd.submission_id = v_submission_id
    AND d.document_kind = 'clinic_registration_card';

  IF v_card_count <> 1 THEN
    RAISE EXCEPTION 'Submission must include exactly one clinic_registration_card document';
  END IF;

  RETURN v_submission_id;
END;
$$;

-- 5b. Review submission
CREATE OR REPLACE FUNCTION public.review_patient_clinic_registration_submission(
  p_submission_id BIGINT,
  p_patient_profile_id BIGINT,
  p_decision TEXT,
  p_feedback TEXT,
  p_reviewer_user_id BIGINT
) RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = 'pg_catalog', 'public'
AS $$
DECLARE
  v_submission_status TEXT;
  v_submission_profile_id BIGINT;
  v_normalized_feedback TEXT;
BEGIN
  -- Caller authorization: only carepoint_app or carepoint_test_app may review submissions
  IF session_user <> 'carepoint_app' AND session_user <> 'carepoint_test_app' THEN
    RAISE EXCEPTION 'Unauthorized caller: %', session_user;
  END IF;

  IF p_reviewer_user_id IS NULL THEN
    RAISE EXCEPTION 'Reviewer user ID is required';
  END IF;

  -- Lock and verify the submission belongs to the patient profile
  SELECT s.status, s.patient_profile_id
    INTO v_submission_status, v_submission_profile_id
    FROM public.patient_clinic_registration_submissions AS s
   WHERE s.id = p_submission_id
   FOR UPDATE;

  IF v_submission_profile_id IS NULL THEN
    RAISE EXCEPTION 'Submission % does not exist', p_submission_id;
  END IF;

  IF v_submission_profile_id <> p_patient_profile_id THEN
    RAISE EXCEPTION 'Submission % does not belong to patient profile %', p_submission_id, p_patient_profile_id;
  END IF;

  IF v_submission_status <> 'under_review' THEN
    RAISE EXCEPTION 'Submission % is not under_review', p_submission_id;
  END IF;

  -- Validate decision and feedback
  IF p_decision IS NULL OR p_decision NOT IN ('approved', 'rejected') THEN
    RAISE EXCEPTION 'Invalid decision: %', p_decision;
  END IF;

  v_normalized_feedback := NULLIF(btrim(p_feedback), '');

  IF p_decision = 'rejected' AND v_normalized_feedback IS NULL THEN
    RAISE EXCEPTION 'Rejection requires a non-empty reason';
  END IF;

  IF p_decision = 'approved' AND v_normalized_feedback IS NOT NULL THEN
    RAISE EXCEPTION 'Approved submission must not have review feedback';
  END IF;

  -- Update submission status
  UPDATE public.patient_clinic_registration_submissions
     SET status = p_decision,
         updated_at = now()
   WHERE id = p_submission_id;

  -- Insert review record
  INSERT INTO public.patient_clinic_registration_reviews (
    submission_id, patient_profile_id, reviewer_user_id, decision, feedback, reviewed_at, created_at
  )
  VALUES (
    p_submission_id, p_patient_profile_id, p_reviewer_user_id, p_decision, v_normalized_feedback, now(), now()
  );
END;
$$;

-- 5c. Request deletion
CREATE OR REPLACE FUNCTION public.request_patient_clinic_registration_deletion(
  p_submission_id BIGINT,
  p_patient_profile_id BIGINT
) RETURNS void
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = 'pg_catalog', 'public'
AS $$
DECLARE
  v_submission_status TEXT;
  v_submission_profile_id BIGINT;
  sd RECORD;
BEGIN
  -- Caller authorization: only carepoint_app or carepoint_test_app may request deletion
  IF session_user <> 'carepoint_app' AND session_user <> 'carepoint_test_app' THEN
    RAISE EXCEPTION 'Unauthorized caller: %', session_user;
  END IF;

  -- Physical cleanup is disabled. Deletion requests cannot be processed.
  -- No document may be marked deletion_pending while cleanup is disabled.
  RAISE EXCEPTION 'Physical cleanup is not authorized. Deletion requests cannot be processed.';

  -- Lock and verify the submission
  SELECT s.status, s.patient_profile_id
    INTO v_submission_status, v_submission_profile_id
    FROM public.patient_clinic_registration_submissions AS s
   WHERE s.id = p_submission_id
   FOR UPDATE;

  IF v_submission_profile_id IS NULL THEN
    RAISE EXCEPTION 'Submission % does not exist', p_submission_id;
  END IF;

  IF v_submission_profile_id <> p_patient_profile_id THEN
    RAISE EXCEPTION 'Submission % does not belong to patient profile %', p_submission_id, p_patient_profile_id;
  END IF;

  IF v_submission_status = 'under_review' THEN
    RAISE EXCEPTION 'Cannot request deletion of an under_review submission';
  END IF;

  -- Mark documents as deletion_pending (two-phase deletion)
  -- Only exclusive documents (not referenced by another submission) are marked.
  -- Shared documents are preserved intact with all their attachments.
  -- Lock each attachment row and its document in deterministic order
  FOR sd IN
    SELECT sd.submission_id, sd.document_id
      FROM public.patient_clinic_registration_submission_documents AS sd
     WHERE sd.submission_id = p_submission_id
     ORDER BY sd.document_id
     FOR UPDATE
  LOOP
    -- Check if document is shared with another submission
    IF EXISTS (
      SELECT 1
        FROM public.patient_clinic_registration_submission_documents AS sd2
       WHERE sd2.document_id = sd.document_id
         AND sd2.submission_id <> p_submission_id
    ) THEN
      -- Shared document: skip, do not mark deletion_pending
      CONTINUE;
    END IF;

    -- Exclusive document: mark deletion_pending = true and clear cleanup claim
    UPDATE public.patient_clinic_registration_documents
       SET deletion_pending = true,
           cleanup_claim_token = NULL,
           cleanup_claim_expires_at = NULL
     WHERE id = sd.document_id;
  END LOOP;
END;
$$;

-- 5d. Finalize deletion (cleanup process only)
-- BLOCKER: carepoint_cleanup is NOLOGIN, so session_user = 'carepoint_cleanup'
-- cannot authenticate a separate cleanup-worker login.
-- BLOCKER: CLAIM return contract (RETURNS TABLE without cleanup_token) is
-- pending security/architecture approval and intentionally preserved unchanged.
CREATE OR REPLACE FUNCTION public.finalize_patient_clinic_registration_deletion(
  p_operation TEXT,
  p_submission_id BIGINT,
  p_confirmed_document_ids BIGINT[] DEFAULT NULL,
  p_cleanup_token TEXT DEFAULT NULL
) RETURNS TABLE(
  submission_id BIGINT,
  document_id BIGINT,
  storage_key TEXT,
  storage_path TEXT
)
LANGUAGE plpgsql
SECURITY DEFINER
SET search_path = 'pg_catalog', 'public'
AS $$
DECLARE
  v_submission_status TEXT;
  v_submission_profile_id BIGINT;
  v_deletion_finalized BOOLEAN;
  v_generated_cleanup_token TEXT;
  v_claim_expires_at TIMESTAMPTZ;
  v_stored_cleanup_token TEXT;
  v_stored_claim_expires_at TIMESTAMPTZ;
  v_doc_id BIGINT;
  v_doc_storage_key TEXT;
  v_doc_pending BOOLEAN;
  v_doc_confirmed BOOLEAN;
BEGIN
  -- Caller authorization: only carepoint_cleanup may finalize deletion (unresolved blocker: NOLOGIN role)
  IF session_user <> 'carepoint_cleanup' THEN
    RAISE EXCEPTION 'Unauthorized caller: %', session_user;
  END IF;

  -- Validate operation parameter
  IF p_operation IS NULL OR p_operation NOT IN ('claim', 'confirm', 'finalize') THEN
    RAISE EXCEPTION 'Invalid operation: %', p_operation;
  END IF;

  -- Lock submission row FOR UPDATE
  SELECT s.status, s.patient_profile_id, s.deletion_finalized
    INTO v_submission_status, v_submission_profile_id, v_deletion_finalized
    FROM public.patient_clinic_registration_submissions AS s
   WHERE s.id = p_submission_id
    FOR UPDATE;

  IF v_submission_profile_id IS NULL THEN
    RAISE EXCEPTION 'Submission % does not exist', p_submission_id;
  END IF;

  IF v_submission_status = 'under_review' THEN
    RAISE EXCEPTION 'Cannot finalize deletion of an under_review submission';
  END IF;

  IF v_deletion_finalized THEN
    -- Idempotent: already finalized, return empty result
    RETURN;
  END IF;

  -- CLAIM operation: cleanup process claims eligible documents
  IF p_operation = 'claim' THEN
    IF p_cleanup_token IS NULL OR length(btrim(p_cleanup_token)) = 0 THEN
      RAISE EXCEPTION 'cleanup_token is required for CLAIM operation';
    END IF;

    -- Generate claim token and expiry (return contract unchanged pending approval)
    v_generated_cleanup_token := replace(pg_catalog.gen_random_uuid()::text, '-', '');
    v_claim_expires_at := now() + interval '30 minutes';

    -- Claim each exclusive document with deletion_pending = true
    FOR v_doc_id, v_doc_storage_key IN
      SELECT sd.document_id, d.storage_key
        FROM public.patient_clinic_registration_submission_documents AS sd
        JOIN public.patient_clinic_registration_documents AS d
          ON d.id = sd.document_id
       WHERE sd.submission_id = p_submission_id
         AND d.deletion_pending = true
         AND d.deletion_confirmed = false
         AND NOT EXISTS (
           SELECT 1
             FROM public.patient_clinic_registration_submission_documents AS sd2
            WHERE sd2.document_id = sd.document_id
              AND sd2.submission_id <> p_submission_id
         )
      ORDER BY sd.document_id
      FOR UPDATE OF d
    LOOP
      UPDATE public.patient_clinic_registration_documents
         SET cleanup_claim_token = v_generated_cleanup_token,
             cleanup_claim_expires_at = v_claim_expires_at
       WHERE id = v_doc_id
         AND deletion_pending = true
         AND deletion_confirmed = false
         AND (
           cleanup_claim_token IS NULL
           OR cleanup_claim_expires_at IS NULL
           OR cleanup_claim_expires_at < now()
         );

      IF FOUND THEN
        SELECT d.storage_key INTO v_doc_storage_key
          FROM public.patient_clinic_registration_documents AS d
         WHERE d.id = v_doc_id;

        submission_id := p_submission_id;
        document_id := v_doc_id;
        storage_key := v_doc_storage_key;
        storage_path := NULL;
        RETURN NEXT;
      END IF;
    END LOOP;

    RETURN;

  -- CONFIRM operation: cleanup process reports successful physical removal
  ELSIF p_operation = 'confirm' THEN
    IF p_cleanup_token IS NULL OR length(btrim(p_cleanup_token)) = 0 THEN
      RAISE EXCEPTION 'cleanup_token is required for CONFIRM operation';
    END IF;

    IF p_confirmed_document_ids IS NULL OR COALESCE(cardinality(p_confirmed_document_ids), 0) = 0 THEN
      RAISE EXCEPTION 'confirmed_document_ids is required for CONFIRM operation';
    END IF;

    -- Confirm each document in deterministic order: lock, verify submission ownership,
    -- verify exclusive attachment, and validate stored claim token and expiry.
    FOR v_doc_id IN
      SELECT DISTINCT doc_id
        FROM unnest(p_confirmed_document_ids) AS doc_id
       ORDER BY doc_id
    LOOP
      IF v_doc_id IS NULL THEN
        RAISE EXCEPTION 'Document ID must not be null';
      END IF;

      SELECT d.deletion_pending, d.deletion_confirmed, d.cleanup_claim_token, d.cleanup_claim_expires_at
        INTO v_doc_pending, v_doc_confirmed, v_stored_cleanup_token, v_stored_claim_expires_at
        FROM public.patient_clinic_registration_documents AS d
       WHERE d.id = v_doc_id
         FOR UPDATE;

      IF NOT FOUND THEN
        RAISE EXCEPTION 'Document % does not exist', v_doc_id;
      END IF;

      IF NOT EXISTS (
        SELECT 1
          FROM public.patient_clinic_registration_submission_documents AS sd
         WHERE sd.submission_id = p_submission_id
           AND sd.document_id = v_doc_id
      ) THEN
        RAISE EXCEPTION 'Document % is not attached to submission %', v_doc_id, p_submission_id;
      END IF;

      IF EXISTS (
        SELECT 1
          FROM public.patient_clinic_registration_submission_documents AS sd2
         WHERE sd2.document_id = v_doc_id
           AND sd2.submission_id <> p_submission_id
      ) THEN
        RAISE EXCEPTION 'Document % is shared with another submission', v_doc_id;
      END IF;

      IF v_doc_pending IS DISTINCT FROM true OR v_doc_confirmed IS DISTINCT FROM false THEN
        RAISE EXCEPTION 'Document % is not eligible for confirmation', v_doc_id;
      END IF;

      IF v_stored_cleanup_token IS NULL
         OR v_stored_cleanup_token IS DISTINCT FROM p_cleanup_token
         OR v_stored_claim_expires_at IS NULL
         OR v_stored_claim_expires_at <= now() THEN
        RAISE EXCEPTION 'Invalid or expired cleanup token for document %', v_doc_id;
      END IF;

      UPDATE public.patient_clinic_registration_documents
         SET deletion_confirmed = true
       WHERE id = v_doc_id
         AND deletion_pending = true
         AND deletion_confirmed = false
         AND cleanup_claim_token = v_stored_cleanup_token
         AND cleanup_claim_expires_at = v_stored_claim_expires_at;

      IF NOT FOUND THEN
        RAISE EXCEPTION 'Document % is not eligible for confirmation', v_doc_id;
      END IF;
    END LOOP;

    RETURN;

  -- FINALIZE operation: delete attachment rows and metadata for confirmed documents
  ELSIF p_operation = 'finalize' THEN
    IF p_cleanup_token IS NULL OR length(btrim(p_cleanup_token)) = 0 THEN
      RAISE EXCEPTION 'cleanup_token is required for FINALIZE operation';
    END IF;

    IF p_confirmed_document_ids IS NULL OR COALESCE(cardinality(p_confirmed_document_ids), 0) = 0 THEN
      RAISE EXCEPTION 'confirmed_document_ids is required for FINALIZE operation';
    END IF;

    -- Physical cleanup is disabled. FINALIZE cannot delete document metadata
    -- or attachment rows while cleanup is disabled.
    RAISE EXCEPTION 'Physical cleanup is not authorized. FINALIZE cannot delete document metadata.';

    -- For each confirmed document:
    FOR v_doc_id IN
      SELECT DISTINCT doc_id
        FROM unnest(p_confirmed_document_ids) AS doc_id
       ORDER BY doc_id
    LOOP
      IF v_doc_id IS NULL THEN
        RAISE EXCEPTION 'Document ID must not be null';
      END IF;

      -- Verify document exists, is attached to this submission, is exclusive,
      -- and has deletion_confirmed = true with valid claim token
      SELECT d.deletion_confirmed, d.cleanup_claim_token, d.cleanup_claim_expires_at
        INTO v_doc_confirmed, v_stored_cleanup_token, v_stored_claim_expires_at
        FROM public.patient_clinic_registration_documents AS d
       WHERE d.id = v_doc_id
        FOR UPDATE;

      IF NOT FOUND THEN
        RAISE EXCEPTION 'Document % does not exist', v_doc_id;
      END IF;

      IF NOT EXISTS (
        SELECT 1
          FROM public.patient_clinic_registration_submission_documents AS sd
         WHERE sd.submission_id = p_submission_id
           AND sd.document_id = v_doc_id
      ) THEN
        RAISE EXCEPTION 'Document % is not attached to submission %', v_doc_id, p_submission_id;
      END IF;

      IF v_doc_confirmed IS DISTINCT FROM true THEN
        RAISE EXCEPTION 'Document % has not been confirmed as physically removed', v_doc_id;
      END IF;

      IF v_stored_cleanup_token IS NULL
         OR v_stored_cleanup_token IS DISTINCT FROM p_cleanup_token
         OR v_stored_claim_expires_at IS NULL
         OR v_stored_claim_expires_at <= now() THEN
        RAISE EXCEPTION 'Invalid or expired cleanup token for document %', v_doc_id;
      END IF;

      IF EXISTS (
        SELECT 1
          FROM public.patient_clinic_registration_submission_documents AS sd2
         WHERE sd2.document_id = v_doc_id
           AND sd2.submission_id <> p_submission_id
      ) THEN
        RAISE EXCEPTION 'Document % is shared with another submission', v_doc_id;
      END IF;

      -- Insert attachment history record before removing association
      INSERT INTO public.patient_clinic_registration_attachment_history (
        submission_id, document_id, patient_profile_id,
        attached_at, attached_by_user_id, detached_at, detached_by_user_id,
        document_storage_key, document_media_type, document_size_bytes,
        document_original_filename, document_sha256_hex, deletion_context
      )
      SELECT sd.submission_id, sd.document_id, sd.patient_profile_id,
             sd.attached_at, sd.attached_by_user_id, now(),
             NULL, -- detached by system cleanup process (no user row)
             d.storage_key, d.media_type, d.size_bytes,
             d.original_filename, d.sha256_hex,
             'submission_deletion'
        FROM public.patient_clinic_registration_submission_documents AS sd
        JOIN public.patient_clinic_registration_documents AS d
          ON d.id = sd.document_id
       WHERE sd.submission_id = p_submission_id
         AND sd.document_id = v_doc_id;

      -- Delete attachment row
      DELETE FROM public.patient_clinic_registration_submission_documents
       WHERE submission_id = p_submission_id AND document_id = v_doc_id;

      -- Delete document metadata
      DELETE FROM public.patient_clinic_registration_documents
       WHERE id = v_doc_id;
    END LOOP;

    -- Set submission deletion_finalized = true
    UPDATE public.patient_clinic_registration_submissions
       SET deletion_finalized = true
      WHERE id = p_submission_id;

    RETURN;

  ELSE
    RAISE EXCEPTION 'Invalid operation: %', p_operation;
  END IF;
END;
$$;

-- -----------------------------------------------------------------------------
-- 6. Immutability and controlled-transition triggers
-- -----------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.patient_clinic_registration_submissions_before_write()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'patient_clinic_registration_submissions rows are historical and cannot be deleted';
  END IF;

  IF TG_OP = 'INSERT' THEN
    IF NEW.status <> 'under_review' THEN
      RAISE EXCEPTION 'patient_clinic_registration_submissions must be inserted as under_review';
    END IF;
    RETURN NEW;
  END IF;

  IF NEW.id <> OLD.id
     OR NEW.patient_profile_id <> OLD.patient_profile_id
     OR NEW.version_number <> OLD.version_number
     OR NEW.source_submission_id IS DISTINCT FROM OLD.source_submission_id
     OR NEW.created_at <> OLD.created_at THEN
    RAISE EXCEPTION 'immutable patient_clinic_registration_submissions identity fields cannot change';
  END IF;

  IF OLD.deletion_finalized AND NOT NEW.deletion_finalized THEN
    RAISE EXCEPTION 'deletion_finalized cannot be cleared once set';
  END IF;

  IF OLD.status = 'under_review' THEN
    IF NEW.status NOT IN ('approved', 'rejected') THEN
      RAISE EXCEPTION 'under_review submission can only move to approved or rejected';
    END IF;
    RETURN NEW;
  END IF;

  IF OLD.status IN ('approved', 'rejected')
     AND OLD.deletion_finalized = false
     AND NEW.deletion_finalized = true
     AND NEW.status = OLD.status
     AND NEW.attachment_sealed = OLD.attachment_sealed
     AND NEW.submitted_at IS NOT DISTINCT FROM OLD.submitted_at THEN
    RETURN NEW;
  END IF;

  RAISE EXCEPTION 'approved or rejected patient_clinic_registration_submissions are immutable';
END;
$$;

CREATE TRIGGER patient_clinic_registration_submissions_before_write
BEFORE INSERT OR UPDATE OR DELETE ON public.patient_clinic_registration_submissions
FOR EACH ROW EXECUTE FUNCTION public.patient_clinic_registration_submissions_before_write();

CREATE OR REPLACE FUNCTION public.patient_clinic_registration_documents_before_write()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    -- Permit deletion only when physical removal is confirmed AND no other
    -- submission references this document.
    IF OLD.deletion_confirmed = true THEN
      IF NOT EXISTS (
        SELECT 1
          FROM public.patient_clinic_registration_submission_documents
         WHERE document_id = OLD.id
      ) THEN
        RETURN OLD;
      END IF;
    END IF;
    RAISE EXCEPTION 'patient_clinic_registration_documents rows cannot be deleted unless physically removed and unreferenced';
  END IF;
  IF TG_OP = 'UPDATE' THEN
    IF OLD.id <> NEW.id
       OR OLD.created_at <> NEW.created_at
       OR OLD.document_kind <> NEW.document_kind
       OR OLD.original_filename <> NEW.original_filename
       OR OLD.media_type <> NEW.media_type
       OR OLD.file_extension <> NEW.file_extension
       OR OLD.size_bytes <> NEW.size_bytes
       OR OLD.storage_key <> NEW.storage_key
       OR OLD.sha256_hex IS DISTINCT FROM NEW.sha256_hex
       OR OLD.patient_profile_id <> NEW.patient_profile_id
       OR OLD.uploaded_by_user_id <> NEW.uploaded_by_user_id THEN
      RAISE EXCEPTION 'patient_clinic_registration_documents metadata is immutable';
    END IF;
    -- Permit deletion_pending false->true (patient deletion request)
    IF OLD.deletion_pending = false AND NEW.deletion_pending = true
       AND OLD.deletion_confirmed = NEW.deletion_confirmed THEN
      RETURN NEW;
    END IF;
    -- Permit cleanup claim assignment while deletion_pending = true and not yet confirmed
    IF OLD.deletion_pending = true AND NEW.deletion_pending = true
       AND OLD.deletion_confirmed = false AND NEW.deletion_confirmed = false THEN
      RETURN NEW;
    END IF;
    -- Permit deletion_confirmed false->true (cleanup confirmation)
    IF OLD.deletion_confirmed = false AND NEW.deletion_confirmed = true
       AND OLD.deletion_pending = NEW.deletion_pending THEN
      RETURN NEW;
    END IF;
    RAISE EXCEPTION 'patient_clinic_registration_documents metadata is immutable';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER patient_clinic_registration_documents_before_write
BEFORE INSERT OR UPDATE OR DELETE ON public.patient_clinic_registration_documents
FOR EACH ROW EXECUTE FUNCTION public.patient_clinic_registration_documents_before_write();

CREATE OR REPLACE FUNCTION public.patient_clinic_registration_submission_documents_before_write()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  target_submission_id BIGINT;
  parent_status TEXT;
  v_submission_deletion_finalized BOOLEAN;
BEGIN
  target_submission_id := CASE WHEN TG_OP = 'DELETE' THEN OLD.submission_id ELSE NEW.submission_id END;
  SELECT status, deletion_finalized INTO parent_status, v_submission_deletion_finalized
    FROM public.patient_clinic_registration_submissions
   WHERE id = target_submission_id;
  IF parent_status IS NULL THEN
    RAISE EXCEPTION 'patient_clinic_registration_submissions % does not exist', target_submission_id;
  END IF;
  IF TG_OP = 'DELETE' THEN
    -- Permit deletion of attachment row only when parent submission is under_review
    -- (new submissions being assembled) or when submission is being finalized for deletion
    -- (deletion_finalized = true) to preserve history before removing association.
    IF parent_status = 'under_review' OR v_submission_deletion_finalized THEN
      RETURN OLD;
    END IF;
    RAISE EXCEPTION 'patient_clinic_registration_submission_documents are immutable unless parent submission is under_review or being finalized for deletion';
  END IF;
  IF TG_OP = 'UPDATE' THEN
    RAISE EXCEPTION 'patient_clinic_registration_submission_documents cannot be updated';
  END IF;
  RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END;
$$;

CREATE TRIGGER patient_clinic_registration_submission_documents_before_write
BEFORE INSERT OR UPDATE OR DELETE ON public.patient_clinic_registration_submission_documents
FOR EACH ROW EXECUTE FUNCTION public.patient_clinic_registration_submission_documents_before_write();

CREATE OR REPLACE FUNCTION public.patient_clinic_registration_reviews_before_write()
RETURNS trigger
LANGUAGE plpgsql
AS $$
BEGIN
  IF TG_OP = 'DELETE' THEN
    RAISE EXCEPTION 'patient_clinic_registration_reviews rows are historical and cannot be deleted';
  END IF;
  IF TG_OP = 'UPDATE' THEN
    RAISE EXCEPTION 'patient_clinic_registration_reviews rows are immutable';
  END IF;
  RETURN NEW;
END;
$$;

CREATE TRIGGER patient_clinic_registration_reviews_before_write
BEFORE INSERT OR UPDATE OR DELETE ON public.patient_clinic_registration_reviews
FOR EACH ROW EXECUTE FUNCTION public.patient_clinic_registration_reviews_before_write();

-- -----------------------------------------------------------------------------
-- 7. Deferred consistency triggers
-- -----------------------------------------------------------------------------

CREATE OR REPLACE FUNCTION public.patient_cr_submissions_reviews_consistency()
RETURNS trigger
LANGUAGE plpgsql
AS $$
DECLARE
  target_submission_id BIGINT;
  submission_status TEXT;
  review_count INTEGER;
  review_decision TEXT;
  review_feedback TEXT;
BEGIN
  IF TG_TABLE_NAME = 'patient_clinic_registration_reviews' THEN
    target_submission_id := CASE WHEN TG_OP = 'DELETE' THEN OLD.submission_id ELSE NEW.submission_id END;
  ELSIF TG_TABLE_NAME = 'patient_clinic_registration_submissions' THEN
    target_submission_id := CASE WHEN TG_OP = 'DELETE' THEN OLD.id ELSE NEW.id END;
  ELSE
    RAISE EXCEPTION 'patient_cr_submissions_reviews_consistency: unsupported table %', TG_TABLE_NAME;
  END IF;

  IF target_submission_id IS NULL THEN
    RETURN NULL;
  END IF;

  SELECT s.status
    INTO submission_status
    FROM public.patient_clinic_registration_submissions AS s
   WHERE s.id = target_submission_id;

  IF submission_status IS NULL THEN
    IF TG_OP = 'DELETE' THEN
      RETURN NULL;
    END IF;
    RAISE EXCEPTION 'patient_clinic_registration_reviews references missing submission %', target_submission_id;
  END IF;

  SELECT count(*)::integer,
         max(r.decision),
         max(r.feedback)
    INTO review_count, review_decision, review_feedback
    FROM public.patient_clinic_registration_reviews AS r
   WHERE r.submission_id = target_submission_id;

  IF submission_status = 'under_review' THEN
    IF review_count <> 0 THEN
      RAISE EXCEPTION 'under_review patient_clinic_registration_submissions % must not have a review', target_submission_id;
    END IF;
    RETURN NULL;
  END IF;

  IF review_count <> 1 THEN
    RAISE EXCEPTION 'finalized patient_clinic_registration_submissions % must have exactly one review', target_submission_id;
  END IF;

  IF submission_status = 'approved' THEN
    IF review_decision <> 'approved' THEN
      RAISE EXCEPTION 'approved patient_clinic_registration_submissions % requires an approved review', target_submission_id;
    END IF;
    IF review_feedback IS NOT NULL AND length(btrim(review_feedback)) > 0 THEN
      RAISE EXCEPTION 'approved patient_clinic_registration_submissions % must not have review feedback', target_submission_id;
    END IF;
  ELSIF submission_status = 'rejected' THEN
    IF review_decision <> 'rejected' THEN
      RAISE EXCEPTION 'rejected patient_clinic_registration_submissions % requires a rejected review', target_submission_id;
    END IF;
    IF review_feedback IS NULL OR length(btrim(review_feedback)) = 0 THEN
      RAISE EXCEPTION 'rejected patient_clinic_registration_submissions % requires nonblank review feedback', target_submission_id;
    END IF;
  END IF;

  RETURN NULL;
END;
$$;

CREATE CONSTRAINT TRIGGER patient_clinic_registration_reviews_consistency
AFTER INSERT OR UPDATE OR DELETE ON public.patient_clinic_registration_reviews
DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW EXECUTE FUNCTION public.patient_cr_submissions_reviews_consistency();

CREATE CONSTRAINT TRIGGER patient_clinic_registration_submissions_consistency
AFTER INSERT OR UPDATE OF status ON public.patient_clinic_registration_submissions
DEFERRABLE INITIALLY DEFERRED
FOR EACH ROW EXECUTE FUNCTION public.patient_cr_submissions_reviews_consistency();

-- -----------------------------------------------------------------------------
-- 8. Roles and permissions (applied after all tables, sequences, and functions exist)
-- -----------------------------------------------------------------------------
-- Production runtime: carepoint_app (executes the three application workflow functions).
-- Test runtime: carepoint_test_app (executes the three application workflow functions,
-- plus SELECT and INSERT only on public.patient_clinic_registration_documents).
-- Cleanup role: carepoint_cleanup (NOLOGIN; read access + finalize_patient_clinic_registration_deletion).

REVOKE ALL ON public.patient_clinic_registration_submissions FROM carepoint_app;
REVOKE ALL ON public.patient_clinic_registration_documents FROM carepoint_app;
REVOKE ALL ON public.patient_clinic_registration_submission_documents FROM carepoint_app;
REVOKE ALL ON public.patient_clinic_registration_attachment_history FROM carepoint_app;
REVOKE ALL ON public.patient_clinic_registration_reviews FROM carepoint_app;
REVOKE ALL ON public.patient_clinic_registration_submissions_id_seq FROM carepoint_app;
REVOKE ALL ON public.patient_clinic_registration_documents_id_seq FROM carepoint_app;
REVOKE ALL ON public.patient_clinic_registration_attachment_history_id_seq FROM carepoint_app;
REVOKE ALL ON public.patient_clinic_registration_reviews_id_seq FROM carepoint_app;

REVOKE ALL ON public.patient_clinic_registration_submissions FROM carepoint_test_app;
REVOKE ALL ON public.patient_clinic_registration_documents FROM carepoint_test_app;
REVOKE ALL ON public.patient_clinic_registration_submission_documents FROM carepoint_test_app;
REVOKE ALL ON public.patient_clinic_registration_attachment_history FROM carepoint_test_app;
REVOKE ALL ON public.patient_clinic_registration_reviews FROM carepoint_test_app;
REVOKE ALL ON public.patient_clinic_registration_submissions_id_seq FROM carepoint_test_app;
REVOKE ALL ON public.patient_clinic_registration_documents_id_seq FROM carepoint_test_app;
REVOKE ALL ON public.patient_clinic_registration_attachment_history_id_seq FROM carepoint_test_app;
REVOKE ALL ON public.patient_clinic_registration_reviews_id_seq FROM carepoint_test_app;

-- Approved test runtime privilege: SELECT and INSERT only on documents table
GRANT SELECT, INSERT ON public.patient_clinic_registration_documents TO carepoint_test_app;

REVOKE ALL ON FUNCTION public.create_patient_clinic_registration_submission(BIGINT, BIGINT[]) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.review_patient_clinic_registration_submission(BIGINT, BIGINT, TEXT, TEXT, BIGINT) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.request_patient_clinic_registration_deletion(BIGINT, BIGINT) FROM PUBLIC;
REVOKE ALL ON FUNCTION public.finalize_patient_clinic_registration_deletion(TEXT, BIGINT, BIGINT[], TEXT) FROM PUBLIC;

GRANT EXECUTE ON FUNCTION public.create_patient_clinic_registration_submission(BIGINT, BIGINT[]) TO carepoint_app;
GRANT EXECUTE ON FUNCTION public.create_patient_clinic_registration_submission(BIGINT, BIGINT[]) TO carepoint_test_app;
GRANT EXECUTE ON FUNCTION public.review_patient_clinic_registration_submission(BIGINT, BIGINT, TEXT, TEXT, BIGINT) TO carepoint_app;
GRANT EXECUTE ON FUNCTION public.review_patient_clinic_registration_submission(BIGINT, BIGINT, TEXT, TEXT, BIGINT) TO carepoint_test_app;
GRANT EXECUTE ON FUNCTION public.request_patient_clinic_registration_deletion(BIGINT, BIGINT) TO carepoint_app;
GRANT EXECUTE ON FUNCTION public.request_patient_clinic_registration_deletion(BIGINT, BIGINT) TO carepoint_test_app;
GRANT EXECUTE ON FUNCTION public.finalize_patient_clinic_registration_deletion(TEXT, BIGINT, BIGINT[], TEXT) TO carepoint_cleanup;

-- Cleanup process needs read access to PCRI tables
GRANT SELECT ON public.patient_clinic_registration_submissions TO carepoint_cleanup;
GRANT SELECT ON public.patient_clinic_registration_documents TO carepoint_cleanup;
GRANT SELECT ON public.patient_clinic_registration_submission_documents TO carepoint_cleanup;
GRANT SELECT ON public.patient_clinic_registration_attachment_history TO carepoint_cleanup;

-- -----------------------------------------------------------------------------
-- 9. Migration tracking
-- -----------------------------------------------------------------------------
INSERT INTO public.schema_migrations (name)
VALUES ('0014_patient_clinic_registration')
ON CONFLICT (name) DO NOTHING;

COMMIT;
