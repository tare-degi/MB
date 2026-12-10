-- =============================================================================
-- Carepoint - migration 0012: Extend offer-slot statuses and patient
-- notification types to support offer booking.
-- =============================================================================

BEGIN;

DO $$
BEGIN
  IF to_regclass('public.schema_migrations') IS NULL THEN
    RAISE EXCEPTION '0012 preflight: public.schema_migrations is missing';
  END IF;

  IF to_regclass('public.appointment_offer_slots') IS NULL THEN
    RAISE EXCEPTION '0012 preflight: public.appointment_offer_slots is missing';
  END IF;

  IF to_regclass('public.patient_notifications') IS NULL THEN
    RAISE EXCEPTION '0012 preflight: public.patient_notifications is missing';
  END IF;

  IF NOT EXISTS (
    SELECT 1
      FROM public.schema_migrations
     WHERE name = '0011_appointment_offers'
  ) THEN
    RAISE EXCEPTION '0012 preflight: 0011_appointment_offers must be applied first';
  END IF;

  IF EXISTS (
    SELECT 1
      FROM public.schema_migrations
     WHERE name = '0012_offer_booking_support'
  ) THEN
    RAISE EXCEPTION '0012 preflight: 0012_offer_booking_support is already recorded';
  END IF;

  IF NOT EXISTS (
    SELECT 1
      FROM pg_constraint
     WHERE conrelid = 'public.appointment_offer_slots'::regclass
       AND conname = 'appointment_offer_slots_status_valid'
  ) THEN
    RAISE EXCEPTION '0012 preflight: appointment_offer_slots_status_valid constraint is missing';
  END IF;

  IF NOT EXISTS (
    SELECT 1
      FROM pg_constraint
     WHERE conrelid = 'public.patient_notifications'::regclass
       AND conname = 'patient_notifications_type_valid'
  ) THEN
    RAISE EXCEPTION '0012 preflight: patient_notifications_type_valid constraint is missing';
  END IF;
END;
$$;

-- -----------------------------------------------------------------------------
-- 1. Extend appointment_offer_slots.status to allow 'booked'
-- -----------------------------------------------------------------------------
ALTER TABLE appointment_offer_slots
  DROP CONSTRAINT appointment_offer_slots_status_valid,
  ADD CONSTRAINT appointment_offer_slots_status_valid
    CHECK (status IN ('available', 'withdrawn', 'booked'));

-- -----------------------------------------------------------------------------
-- 2. Extend patient_notifications.type to allow offer notifications
-- -----------------------------------------------------------------------------
ALTER TABLE patient_notifications
  DROP CONSTRAINT patient_notifications_type_valid,
  ADD CONSTRAINT patient_notifications_type_valid
    CHECK (type IN ('appointment_rescheduled', 'offer_published', 'offer_booked'));

-- -----------------------------------------------------------------------------
-- 3. Migration tracking
-- -----------------------------------------------------------------------------
INSERT INTO schema_migrations (name)
VALUES ('0012_offer_booking_support')
ON CONFLICT (name) DO NOTHING;

COMMIT;
