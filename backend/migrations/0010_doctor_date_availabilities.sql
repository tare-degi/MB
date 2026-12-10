-- =============================================================================
-- Carepoint - migration 0010: Doctor-specific, date-based availability
-- =============================================================================
-- Adds `doctor_date_availabilities` so Doctors can explicitly publish one or
-- more non-overlapping availability windows on specific calendar dates without
-- automatic weekly repetition.
--
-- Preserves `doctor_schedules` and `appointments` untouched.
-- =============================================================================

BEGIN;

CREATE TABLE IF NOT EXISTS doctor_date_availabilities (
  id             BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  doctor_id      BIGINT      NOT NULL REFERENCES doctor_profiles(id) ON DELETE CASCADE,
  available_date DATE        NOT NULL,
  start_time     TIME        NOT NULL,
  end_time       TIME        NOT NULL,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at     TIMESTAMPTZ NOT NULL DEFAULT now(),

  CONSTRAINT doctor_date_availabilities_time_order
    CHECK (start_time < end_time)
);

-- Prevent overlapping time windows for the same Doctor on the same calendar date,
-- while allowing multiple separate non-overlapping windows (e.g. 09:00-12:00 and
-- 14:00-17:00) on that date.
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
      FROM pg_constraint
     WHERE conname = 'doctor_date_availabilities_no_overlap'
       AND conrelid = 'doctor_date_availabilities'::regclass
  ) THEN
    ALTER TABLE doctor_date_availabilities
      ADD CONSTRAINT doctor_date_availabilities_no_overlap
      EXCLUDE USING gist (
        doctor_id WITH =,
        available_date WITH =,
        tsrange(
          ('2000-01-01'::date + start_time),
          ('2000-01-01'::date + end_time)
        ) WITH &&
      );
  END IF;
END
$$;

CREATE INDEX IF NOT EXISTS doctor_date_availabilities_doctor_date_idx
  ON doctor_date_availabilities (doctor_id, available_date, start_time);

INSERT INTO schema_migrations (name) VALUES ('0010_doctor_date_availabilities')
  ON CONFLICT (name) DO NOTHING;

COMMIT;
