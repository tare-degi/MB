-- =============================================================================
-- Carepoint - rollback 0012: Revert offer-slot status and patient
-- notification type extensions.
--
-- CRITICAL: Permitted ONLY before any 'booked' slot, 'offer_published'
-- notification, or 'offer_booked' notification data exists.
-- =============================================================================

BEGIN;

DO $$
BEGIN
  IF to_regclass('public.appointment_offer_slots') IS NOT NULL
     AND EXISTS (
       SELECT 1
         FROM public.appointment_offer_slots
        WHERE status = 'booked'
     ) THEN
    RAISE EXCEPTION '0012 rollback blocked: booked offer slots exist';
  END IF;

  IF to_regclass('public.patient_notifications') IS NOT NULL
     AND EXISTS (
       SELECT 1
         FROM public.patient_notifications
        WHERE type IN ('offer_published', 'offer_booked')
     ) THEN
    RAISE EXCEPTION '0012 rollback blocked: offer patient notifications exist';
  END IF;
END;
$$;

ALTER TABLE appointment_offer_slots
  DROP CONSTRAINT appointment_offer_slots_status_valid,
  ADD CONSTRAINT appointment_offer_slots_status_valid
    CHECK (status IN ('available', 'withdrawn'));

ALTER TABLE patient_notifications
  DROP CONSTRAINT patient_notifications_type_valid,
  ADD CONSTRAINT patient_notifications_type_valid
    CHECK (type IN ('appointment_rescheduled'));

DELETE FROM schema_migrations
 WHERE name = '0012_offer_booking_support';

COMMIT;
