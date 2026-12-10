-- =============================================================================
-- Carepoint - migration 0013: Extend doctor-notification types to support
-- doctor notification when a patient books an offer.
-- =============================================================================

BEGIN;

DO $$
BEGIN
  IF to_regclass('public.schema_migrations') IS NULL THEN
    RAISE EXCEPTION '0013 preflight: public.schema_migrations is missing';
  END IF;

  IF to_regclass('public.doctor_notifications') IS NULL THEN
    RAISE EXCEPTION '0013 preflight: public.doctor_notifications is missing';
  END IF;

  IF NOT EXISTS (
    SELECT 1
      FROM public.schema_migrations
     WHERE name = '0012_offer_booking_support'
  ) THEN
    RAISE EXCEPTION '0013 preflight: 0012_offer_booking_support must be applied first';
  END IF;

  IF EXISTS (
    SELECT 1
      FROM public.schema_migrations
     WHERE name = '0013_doctor_offer_booked_notification'
  ) THEN
    RAISE EXCEPTION '0013 preflight: 0013_doctor_offer_booked_notification is already recorded';
  END IF;

  IF NOT EXISTS (
    SELECT 1
      FROM pg_constraint
     WHERE conrelid = 'public.doctor_notifications'::regclass
       AND conname = 'doctor_notifications_type_valid'
  ) THEN
    RAISE EXCEPTION '0013 preflight: doctor_notifications_type_valid constraint is missing';
  END IF;
END;
$$;

-- -----------------------------------------------------------------------------
-- 1. Extend doctor_notifications.type to allow 'offer_booked'
-- -----------------------------------------------------------------------------
ALTER TABLE doctor_notifications
  DROP CONSTRAINT doctor_notifications_type_valid,
  ADD CONSTRAINT doctor_notifications_type_valid
    CHECK (type IN (
      'appointment_confirmed',
      'appointment_rejected',
      'appointment_completed',
      'appointment_rescheduled',
      'appointment_cancelled',
      'profile_approved',
      'profile_rejected',
      'system',
      'offer_booked'
    ));

-- -----------------------------------------------------------------------------
-- 2. Migration tracking
-- -----------------------------------------------------------------------------
INSERT INTO schema_migrations (name)
VALUES ('0013_doctor_offer_booked_notification')
ON CONFLICT (name) DO NOTHING;

COMMIT;
