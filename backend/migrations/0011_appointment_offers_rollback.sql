-- =============================================================================
-- Carepoint - rollback 0011: Patient-specific appointment offers,
-- encrypted offer conversations, rescheduling provenance, and patient
-- in-app rescheduling notifications.
--
-- CRITICAL: Permitted ONLY before any live offer, message, patient_notification,
-- or appointment-provenance data exists. Refuses to proceed if any Stage 1
-- feature data or provenance data is present.
-- =============================================================================

BEGIN;

DO $$
BEGIN
  IF to_regclass('public.appointment_offers') IS NOT NULL
     AND EXISTS (SELECT 1 FROM public.appointment_offers) THEN
    RAISE EXCEPTION '0011 rollback blocked: public.appointment_offers contains data';
  END IF;

  IF to_regclass('public.appointment_offer_slots') IS NOT NULL
     AND EXISTS (SELECT 1 FROM public.appointment_offer_slots) THEN
    RAISE EXCEPTION '0011 rollback blocked: public.appointment_offer_slots contains data';
  END IF;

  IF to_regclass('public.offer_conversations') IS NOT NULL
     AND EXISTS (SELECT 1 FROM public.offer_conversations) THEN
    RAISE EXCEPTION '0011 rollback blocked: public.offer_conversations contains data';
  END IF;

  IF to_regclass('public.offer_messages') IS NOT NULL
     AND EXISTS (SELECT 1 FROM public.offer_messages) THEN
    RAISE EXCEPTION '0011 rollback blocked: public.offer_messages contains data';
  END IF;

  IF to_regclass('public.offer_email_notifications') IS NOT NULL
     AND EXISTS (SELECT 1 FROM public.offer_email_notifications) THEN
    RAISE EXCEPTION '0011 rollback blocked: public.offer_email_notifications contains data';
  END IF;

  IF to_regclass('public.patient_notifications') IS NOT NULL
     AND EXISTS (SELECT 1 FROM public.patient_notifications) THEN
    RAISE EXCEPTION '0011 rollback blocked: public.patient_notifications contains data';
  END IF;

  IF EXISTS (
    SELECT 1
      FROM information_schema.columns
     WHERE table_schema = 'public'
       AND table_name = 'appointments'
       AND column_name IN ('offer_id', 'offer_slot_id', 'rescheduled_from_appointment_id')
  ) AND EXISTS (
    SELECT 1
      FROM public.appointments
     WHERE offer_id IS NOT NULL
        OR offer_slot_id IS NOT NULL
        OR rescheduled_from_appointment_id IS NOT NULL
  ) THEN
    RAISE EXCEPTION '0011 rollback blocked: public.appointments contains offer or rescheduling provenance data';
  END IF;
END;
$$;

DROP TABLE IF EXISTS patient_notifications;

DROP INDEX IF EXISTS appointments_one_replacement_per_original_idx;
DROP INDEX IF EXISTS appointments_one_original_per_offer_slot_idx;

ALTER TABLE appointments
  DROP CONSTRAINT IF EXISTS appointments_rescheduled_from_fk,
  DROP CONSTRAINT IF EXISTS appointments_no_self_reschedule,
  DROP CONSTRAINT IF EXISTS appointments_id_doctor_patient_unique,
  DROP CONSTRAINT IF EXISTS appointments_offer_slot_schedule_fk,
  DROP CONSTRAINT IF EXISTS appointments_offer_participants_fk,
  DROP CONSTRAINT IF EXISTS appointments_offer_pair,
  DROP COLUMN IF EXISTS rescheduled_from_appointment_id,
  DROP COLUMN IF EXISTS offer_slot_id,
  DROP COLUMN IF EXISTS offer_id;

DROP INDEX IF EXISTS offer_email_notifications_dispatch_idx;
DROP TABLE IF EXISTS offer_email_notifications;

DROP INDEX IF EXISTS offer_messages_conversation_idx;
DROP TABLE IF EXISTS offer_messages;

DROP TABLE IF EXISTS offer_conversations;

DROP INDEX IF EXISTS appointment_offer_slots_offer_idx;
DROP TABLE IF EXISTS appointment_offer_slots;

DROP TRIGGER IF EXISTS appointment_offers_immutable_ownership ON appointment_offers;
DROP FUNCTION IF EXISTS prevent_offer_ownership_change();

DROP INDEX IF EXISTS appointment_offers_patient_idx;
DROP INDEX IF EXISTS appointment_offers_doctor_idx;
DROP INDEX IF EXISTS appointment_offers_one_active_per_pair_idx;
DROP TABLE IF EXISTS appointment_offers;

DELETE FROM schema_migrations WHERE name = '0011_appointment_offers';

COMMIT;
