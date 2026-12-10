-- =============================================================================
-- Carepoint - migration 0008: Doctor reviews support
-- =============================================================================
-- Adds the `doctor_reviews` table used by the Doctor workspace to display
-- patient ratings and written feedback. Reviews are attached to completed
-- appointments so that only patients with a finished visit can leave feedback.
--
--   doctor_reviews
--     id           BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY
--     appointment_id BIGINT NOT NULL UNIQUE REFERENCES appointments(id)
--     patient_id   BIGINT NOT NULL REFERENCES users(id)
--     doctor_id    BIGINT NOT NULL REFERENCES users(id)
--     rating       INTEGER NOT NULL CHECK (rating BETWEEN 1 AND 5)
--     comment      TEXT
--     created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
--
-- ONE REVIEW PER APPOINTMENT
--   appointment_id is UNIQUE so a patient can submit exactly one review per
--   appointment. The backend validates that the appointment is completed and
--   belongs to the patient before accepting a review.
--
-- Deletes are avoided: reviews are never removed once submitted.
--
-- HOW TO RUN
--   psql -v ON_ERROR_STOP=1 -U carepoint_app -d carepoint ^
--     -f backend/migrations/0008_doctor_reviews.sql
--
--   This file owns its transaction. Do not use psql -1.
--
-- ROLLBACK
--   backend/migrations/0008_doctor_reviews_rollback.sql
--
-- PREREQUISITES
--   Migrations 0001 through 0007 must be recorded, with no later migration.
--   public.users must exist and must carry role = 'doctor'.
--   public.appointments must exist.
-- =============================================================================

BEGIN;

DO $$
DECLARE
  missing_prerequisites text;
  unexpected_migrations text;
BEGIN
  IF to_regclass('public.schema_migrations') IS NULL THEN
    RAISE EXCEPTION
      '0008 preflight: public.schema_migrations is missing';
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
      ('0007_doctor_notifications')
    ) AS required(name)
   WHERE NOT EXISTS (
     SELECT 1
       FROM public.schema_migrations AS applied
      WHERE applied.name = required.name
   );

  IF missing_prerequisites IS NOT NULL THEN
    RAISE EXCEPTION
      '0008 preflight: prerequisite migration(s) are not recorded: %',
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
      '0005_auth_session_two_factor_ordering_fix',
      '0006_doctor_registration',
      '0007_doctor_notifications'
    );

  IF unexpected_migrations IS NOT NULL THEN
    RAISE EXCEPTION
      '0008 preflight: unexpected or later migration(s) recorded: %',
      unexpected_migrations;
  END IF;

  IF EXISTS (
    SELECT 1
      FROM public.schema_migrations
     WHERE name = '0008_doctor_reviews'
  ) THEN
    RAISE EXCEPTION
      '0008 preflight: this migration is already recorded';
  END IF;

  IF to_regclass('public.users') IS NULL THEN
    RAISE EXCEPTION
      '0008 preflight: public.users is missing';
  END IF;

  IF to_regclass('public.appointments') IS NULL THEN
    RAISE EXCEPTION
      '0008 preflight: public.appointments is missing';
  END IF;

  IF to_regclass('public.doctor_reviews') IS NOT NULL THEN
    RAISE EXCEPTION
      '0008 preflight: public.doctor_reviews already exists';
  END IF;
END;
$$;

CREATE TABLE IF NOT EXISTS doctor_reviews (
    id            BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    appointment_id BIGINT     NOT NULL UNIQUE REFERENCES appointments(id) ON DELETE RESTRICT,
    patient_id    BIGINT      NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
    doctor_id     BIGINT      NOT NULL REFERENCES users(id) ON DELETE RESTRICT,
    rating        INTEGER     NOT NULL,
    comment       TEXT,
    created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),

    CONSTRAINT doctor_reviews_rating_range CHECK (rating BETWEEN 1 AND 5)
  );

CREATE INDEX IF NOT EXISTS doctor_reviews_doctor_idx
  ON doctor_reviews (doctor_id, created_at DESC);
CREATE INDEX IF NOT EXISTS doctor_reviews_appointment_idx
  ON doctor_reviews (appointment_id);

INSERT INTO public.schema_migrations (name, applied_at)
VALUES ('0008_doctor_reviews', now());

COMMIT;
