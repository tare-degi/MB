-- =============================================================================
-- Carepoint - migration 0007: Doctor notifications support
-- =============================================================================
-- Adds the `doctor_notifications` table used by the Doctor workspace to
-- display real, persistent notifications about appointment status changes,
-- profile approval decisions, and system messages.
--
--   doctor_notifications
--     id              BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY
--     doctor_id       BIGINT  NOT NULL REFERENCES users(id)
--     type            TEXT    NOT NULL CHECK (type IN (...))
--     title           TEXT    NOT NULL
--     message         TEXT    NOT NULL
--     appointment_id  BIGINT  NULL   REFERENCES appointments(id)
--     read_at         TIMESTAMPTZ NULL
--     created_at      TIMESTAMPTZ NOT NULL DEFAULT now()
--
-- NOTIFICATION TYPES
--   appointment_confirmed   Doctor-initiated confirmation of a patient request
--   appointment_rejected    Doctor-initiated rejection of a patient request
--   appointment_completed   Doctor-initiated completion of an appointment
--   appointment_rescheduled Doctor-initiated rescheduling of an appointment
--   appointment_cancelled   Doctor-initiated cancellation of an appointment
--   profile_approved        Administrator approved the professional profile
--   profile_rejected        Administrator rejected the professional profile
--   system                  General Carepoint system message
--
-- Deletes are avoided: notifications are marked `read_at` instead of removed,
-- so a Doctor's notification history is never silently destroyed.
--
-- HOW TO RUN
--   psql -v ON_ERROR_STOP=1 -U carepoint_app -d carepoint ^
--     -f backend/migrations/0007_doctor_notifications.sql
--
--   This file owns its transaction. Do not use psql -1.
--
-- ROLLBACK
--   backend/migrations/0007_doctor_notifications_rollback.sql
--
-- PREREQUISITES
--   Migrations 0001 through 0006 must be recorded, with no later migration.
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
      '0007 preflight: public.schema_migrations is missing';
  END IF;

  SELECT string_agg(required.name, ', ' ORDER BY required.name)
    INTO missing_prerequisites
    FROM (VALUES
      ('0001_initial_schema'),
      ('0002_seed_specialties'),
      ('0003_auth'),
      ('0004_auth_roles_and_account_management'),
      ('0005_auth_session_two_factor_ordering_fix'),
      ('0006_doctor_registration')
    ) AS required(name)
   WHERE NOT EXISTS (
     SELECT 1
       FROM public.schema_migrations AS applied
      WHERE applied.name = required.name
   );

  IF missing_prerequisites IS NOT NULL THEN
    RAISE EXCEPTION
      '0007 preflight: prerequisite migration(s) are not recorded: %',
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
      '0006_doctor_registration'
    );

  IF unexpected_migrations IS NOT NULL THEN
    RAISE EXCEPTION
      '0007 preflight: unexpected or later migration(s) recorded: %',
      unexpected_migrations;
  END IF;

  IF EXISTS (
    SELECT 1
      FROM public.schema_migrations
     WHERE name = '0007_doctor_notifications'
  ) THEN
    RAISE EXCEPTION
      '0007 preflight: this migration is already recorded';
  END IF;

  IF to_regclass('public.users') IS NULL THEN
    RAISE EXCEPTION
      '0007 preflight: public.users is missing';
  END IF;

  IF to_regclass('public.appointments') IS NULL THEN
    RAISE EXCEPTION
      '0007 preflight: public.appointments is missing';
  END IF;

  IF to_regclass('public.doctor_notifications') IS NOT NULL THEN
    RAISE EXCEPTION
      '0007 preflight: public.doctor_notifications already exists';
  END IF;
END;
$$;

CREATE TABLE IF NOT EXISTS doctor_notifications (
    id            BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
    doctor_id     BIGINT      NOT NULL REFERENCES users(id) ON DELETE CASCADE,
    type          TEXT        NOT NULL,
    title         TEXT        NOT NULL,
    message       TEXT        NOT NULL,
    appointment_id BIGINT     NULL REFERENCES appointments(id) ON DELETE SET NULL,
    read_at       TIMESTAMPTZ NULL,
    created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),

    CONSTRAINT doctor_notifications_type_valid
      CHECK (type IN (
        'appointment_confirmed',
        'appointment_rejected',
        'appointment_completed',
        'appointment_rescheduled',
        'appointment_cancelled',
        'profile_approved',
        'profile_rejected',
        'system'
      )),
    CONSTRAINT doctor_notifications_title_not_blank CHECK (length(btrim(title)) > 0),
    CONSTRAINT doctor_notifications_message_not_blank CHECK (length(btrim(message)) > 0)
  );

CREATE INDEX IF NOT EXISTS doctor_notifications_doctor_idx
  ON doctor_notifications (doctor_id, created_at DESC);
CREATE INDEX IF NOT EXISTS doctor_notifications_unread_idx
  ON doctor_notifications (doctor_id, read_at) WHERE read_at IS NULL;

INSERT INTO public.schema_migrations (name, applied_at)
VALUES ('0007_doctor_notifications', now());

COMMIT;
