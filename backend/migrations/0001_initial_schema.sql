-- =============================================================================
-- Carepoint — initial schema (migration 0001)
-- =============================================================================
-- Creates the seven application tables plus a migration ledger.
--
-- ONE-TIME SETUP (run once, before this migration):
--   An administrator enables the btree_gist extension, which the overlap rule
--   below requires. Use the PostgreSQL administrator role ("postgres") against
--   the carepoint database:
--
--     psql -U postgres -d carepoint -c "CREATE EXTENSION IF NOT EXISTS btree_gist;"
--
--   An administrator may install the extension before the application-role
--   migration runs, whenever the application role cannot install it itself.
--   The extension must be present in the `carepoint` database before this file
--   runs, and the schema that holds its GiST operator classes must be
--   reachable through the executing session's search_path.
--
-- HOW TO RUN THIS MIGRATION:
--   Use the application role, carepoint_app, against the carepoint database:
--
--     psql -U carepoint_app -d carepoint -1 -f backend/migrations/0001_initial_schema.sql
--
--   (With -1, the whole file runs as a single transaction: if any statement
--   fails, every change is undone and the database is left untouched.)
--
-- Database/role summary used by this project:
--   * database : carepoint        (created and owned by the administrator)
--   * app role : carepoint_app    (what the backend connects as)
--   * admin    : postgres         (the PostgreSQL superuser; one-time setup only)
--
-- Notes for readers who are new to SQL:
--   * BEGIN ... COMMIT wraps the whole file in one transaction. If any single
--     statement fails, PostgreSQL undoes every statement in the file, leaving
--     the database exactly as it was before you ran it.
--   * Most statements use "IF NOT EXISTS", and the overlap constraint is
--     guarded by a pg_constraint lookup, so running this file again does not
--     fail on an already-existing constraint. Note that "CREATE TABLE IF NOT
--     EXISTS" skips a table that already exists without validating or
--     repairing its shape.
--   * CHECK constraints are rules the database itself enforces, so bad data
--     cannot be saved even if application code has a bug.
--
-- Conventions used here:
--   * Roles and statuses are stored in lowercase ('patient', 'pending').
--     The API is responsible for mapping them to the uppercase strings the
--     existing frontend already uses ('PATIENT', 'PENDING').
--   * Deletes are avoided: accounts are deactivated through `status`, so
--     appointments and medical history are never silently destroyed.
--   * Doctor certificate uploads / verification are deliberately NOT part of
--     this migration. They belong to a later Admin phase.
--   * Business hours are NOT fixed in this file. Whether an appointment falls
--     inside working hours is validated by the backend against the doctor's
--     own schedule and against Carepoint settings, because those are stored
--     data and can change at runtime. A CHECK constraint cannot read other
--     tables, so it could only ever hardcode one set of hours.
-- =============================================================================

BEGIN;

-- -----------------------------------------------------------------------------
-- 0. schema_migrations — bookkeeping: which migration files have been applied.
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS schema_migrations (
  name        TEXT        PRIMARY KEY,
  applied_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- -----------------------------------------------------------------------------
-- 1. users — one login row per person: patient, doctor or administrator.
--    Passwords are stored ONLY as a hash, never as plaintext.
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS users (
  id            BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  email         TEXT        NOT NULL,
  password_hash TEXT        NOT NULL,
  first_name    TEXT        NOT NULL,
  last_name     TEXT        NOT NULL,
  phone         TEXT,
  role          TEXT        NOT NULL DEFAULT 'patient',
  status        TEXT        NOT NULL DEFAULT 'active',
  last_login_at TIMESTAMPTZ,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT now(),

  CONSTRAINT users_email_not_blank     CHECK (length(btrim(email)) > 0),
  -- Minimal sanity guard only. The auth service is responsible for storing and
  -- checking a real hash format (for example argon2id or bcrypt).
  CONSTRAINT users_password_hash_present CHECK (length(password_hash) >= 60),
  CONSTRAINT users_role_valid          CHECK (role IN ('patient', 'doctor', 'admin')),
  CONSTRAINT users_status_valid        CHECK (status IN ('active', 'inactive', 'suspended', 'pending'))
);

-- Email addresses are unique case-insensitively, without needing an extension.
CREATE UNIQUE INDEX IF NOT EXISTS users_email_lower_key ON users (lower(email));
-- One account per phone number, but only when a phone number is provided.
CREATE UNIQUE INDEX IF NOT EXISTS users_phone_key       ON users (phone) WHERE phone IS NOT NULL;
CREATE INDEX        IF NOT EXISTS users_role_idx        ON users (role);

-- -----------------------------------------------------------------------------
-- 2. specialties — the catalogue behind specialty filters and cards.
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS specialties (
  id          BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  name        TEXT        NOT NULL,
  slug        TEXT        NOT NULL,
  description TEXT,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT now(),

  CONSTRAINT specialties_name_not_blank CHECK (length(btrim(name)) > 0),
  CONSTRAINT specialties_slug_not_blank CHECK (length(btrim(slug)) > 0)
);

CREATE UNIQUE INDEX IF NOT EXISTS specialties_name_lower_key ON specialties (lower(name));
CREATE UNIQUE INDEX IF NOT EXISTS specialties_slug_key       ON specialties (slug);

-- -----------------------------------------------------------------------------
-- 3. patient_profiles — the extra details on the patient profile page (1:1).
--    Name, email and phone live on `users`; this table adds what the profile
--    form collects beyond that.
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS patient_profiles (
  id            BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id       BIGINT      NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
  date_of_birth DATE,
  gender        TEXT,
  address       TEXT,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at    TIMESTAMPTZ NOT NULL DEFAULT now(),

  CONSTRAINT patient_profiles_gender_valid CHECK (gender IS NULL OR gender IN ('male', 'female'))
  -- NOTE: "date of birth must not be in the future" is intentionally NOT a
  -- CHECK constraint. PostgreSQL does not allow non-constant expressions such
  -- as now()/CURRENT_DATE inside CHECK. The API validates this instead.
);

-- -----------------------------------------------------------------------------
-- 4. doctor_profiles — the extra details on the doctor profile page (1:1).
--    Deliberately NO certificate or verification columns yet.
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS doctor_profiles (
  id                  BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  user_id             BIGINT      NOT NULL UNIQUE REFERENCES users(id) ON DELETE CASCADE,
  title               TEXT,
  bio                 TEXT,
  years_of_experience INTEGER,
  consultation_fee    NUMERIC(10,2),
  practice_location   TEXT,
  clinic_name         TEXT,
  photo_url           TEXT,
  languages           TEXT[]      NOT NULL DEFAULT '{}',
  directory_status    TEXT        NOT NULL DEFAULT 'available',
  created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at          TIMESTAMPTZ NOT NULL DEFAULT now(),

  CONSTRAINT doctor_profiles_experience_non_negative
    CHECK (years_of_experience IS NULL OR years_of_experience >= 0),
  CONSTRAINT doctor_profiles_fee_non_negative
    CHECK (consultation_fee IS NULL OR consultation_fee >= 0),
  CONSTRAINT doctor_profiles_status_valid
    CHECK (directory_status IN ('available', 'unavailable', 'on_leave'))
);

CREATE INDEX IF NOT EXISTS doctor_profiles_status_idx ON doctor_profiles (directory_status);

-- -----------------------------------------------------------------------------
-- 5. doctor_specialties — join table: a doctor may have MANY specialties.
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS doctor_specialties (
  doctor_id    BIGINT      NOT NULL REFERENCES doctor_profiles(id) ON DELETE CASCADE,
  specialty_id BIGINT      NOT NULL REFERENCES specialties(id)      ON DELETE RESTRICT,
  is_primary   BOOLEAN     NOT NULL DEFAULT false,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),

  PRIMARY KEY (doctor_id, specialty_id)
);

CREATE INDEX IF NOT EXISTS doctor_specialties_specialty_idx ON doctor_specialties (specialty_id);
-- At most ONE primary specialty per doctor. The UI shows the primary first
-- until it is upgraded to display every specialty.
CREATE UNIQUE INDEX IF NOT EXISTS doctor_specialties_one_primary
  ON doctor_specialties (doctor_id) WHERE is_primary;

-- -----------------------------------------------------------------------------
-- 6. doctor_schedules — the weekly working hours on the schedule page.
--    day_of_week uses the ISO convention: 1 = Monday ... 7 = Sunday.
--    One working window per weekday (matching the current UI).
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS doctor_schedules (
  id           BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  doctor_id    BIGINT      NOT NULL REFERENCES doctor_profiles(id) ON DELETE CASCADE,
  day_of_week  SMALLINT    NOT NULL,
  is_available BOOLEAN     NOT NULL DEFAULT false,
  start_time   TIME,
  end_time     TIME,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at   TIMESTAMPTZ NOT NULL DEFAULT now(),

  CONSTRAINT doctor_schedules_day_valid
    CHECK (day_of_week BETWEEN 1 AND 7),
  CONSTRAINT doctor_schedules_time_order
    CHECK (start_time IS NULL OR end_time IS NULL OR start_time < end_time),
  -- A day marked available must have both times.
  CONSTRAINT doctor_schedules_hours_present
    CHECK (is_available = false OR (start_time IS NOT NULL AND end_time IS NOT NULL)),
  UNIQUE (doctor_id, day_of_week)
);

-- -----------------------------------------------------------------------------
-- 7. appointments — bookings, with built-in overlap protection.
-- -----------------------------------------------------------------------------
CREATE TABLE IF NOT EXISTS appointments (
  id                  BIGINT GENERATED ALWAYS AS IDENTITY PRIMARY KEY,
  patient_id          BIGINT      NOT NULL REFERENCES users(id)       ON DELETE RESTRICT,
  doctor_id           BIGINT      NOT NULL REFERENCES users(id)       ON DELETE RESTRICT,
  specialty_id        BIGINT               REFERENCES specialties(id) ON DELETE RESTRICT,
  scheduled_date      DATE        NOT NULL,
  scheduled_time      TIME        NOT NULL,
  duration_minutes    INTEGER     NOT NULL DEFAULT 30,
  visit_type          TEXT        NOT NULL DEFAULT 'first_visit',
  consultation_mode   TEXT        NOT NULL DEFAULT 'in_person',
  reason              TEXT        NOT NULL,
  status              TEXT        NOT NULL DEFAULT 'pending',
  reference           TEXT        NOT NULL UNIQUE,
  cancelled_at        TIMESTAMPTZ,
  cancellation_reason TEXT,
  created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
  updated_at          TIMESTAMPTZ NOT NULL DEFAULT now(),

  -- A person cannot book an appointment with themselves.
  CONSTRAINT appointments_not_self_booked CHECK (patient_id <> doctor_id),
  CONSTRAINT appointments_reason_present  CHECK (length(btrim(reason)) > 0),
  CONSTRAINT appointments_duration_range  CHECK (duration_minutes BETWEEN 5 AND 480),
  CONSTRAINT appointments_visit_type_valid
    CHECK (visit_type IN ('first_visit', 'follow_up', 'ongoing_care')),
  CONSTRAINT appointments_mode_valid
    CHECK (consultation_mode IN ('in_person', 'video')),
  -- The seven appointment statuses identified in the audit, in lowercase form.
  CONSTRAINT appointments_status_valid CHECK (status IN (
    'pending', 'confirmed', 'rejected', 'rescheduled', 'cancelled', 'completed', 'no_show'
  )),
  -- Cancellation details are recorded together with the cancelled state.
  CONSTRAINT appointments_cancelled_pair
    CHECK (status <> 'cancelled' OR cancelled_at IS NOT NULL)
  -- NOTE: business hours (08:00-18:00) are deliberately NOT fixed here.
  -- Whether a start time falls inside working hours depends on the doctor's
  -- schedule and on Carepoint settings, both of which are stored rows that can
  -- change; a CHECK constraint cannot read other tables. The backend validates
  -- hours against doctor_schedules and settings instead.
);
-- OVERLAP PROTECTION (REQUIRED — the migration fails without it) ---------------
-- A doctor can never hold two live appointments that overlap in time, even when
-- their durations differ (for example 09:00 for 60 minutes and 09:30 for 30
-- minutes). The comparison spans the whole calendar, so an appointment that
-- runs past midnight also conflicts with an appointment that starts the next
-- morning. The database enforces this itself, so two requests arriving at the
-- same moment cannot both succeed.
--
-- This needs the btree_gist extension, because an exclusion constraint must
-- compare a mix of an equality column (doctor_id) and an overlapping range.
-- "btree_gist" is bundled with PostgreSQL (it ships in postgresql-contrib), so
-- no extra download is required, but creating an extension requires a role with
-- permission to do so.
--
-- ONE-TIME SETUP: an administrator must enable the extension once. Run this as
-- the PostgreSQL superuser (`postgres`) against the `carepoint` database:
--
--     psql -U postgres -d carepoint -c "CREATE EXTENSION IF NOT EXISTS btree_gist;"
--
-- WHAT THE APPLICATION ROLE ACTUALLY NEEDS (there is no extension-level USAGE
-- privilege in PostgreSQL, and there is no has_extension_privilege() function):
--   * The btree_gist extension must be installed in the `carepoint` database.
--   * The schema that holds btree_gist's GiST operator classes (gist_int8_ops,
--     used for the doctor_id equality) must be resolvable through the
--     executing session's search_path.
--   * The executing role must have USAGE on that schema. When btree_gist is
--     installed into `public`, that is the same USAGE + CREATE on `public`
--     this migration already needs for everything else.
--   * If btree_gist is installed into a different schema, that schema must be
--     in the role's search_path and the role must have USAGE on it. Otherwise
--     the ALTER TABLE below fails loudly and rolls the transaction back.
--
-- WHY THIS DELIBERATELY FAILS INSTEAD OF DEGRADING: weaker protection that
-- "works but silently permits double-booking" is more dangerous than a loud
-- failure, because nobody notices it until patients collide. If the extension
-- is missing or the role cannot create it, the statements below raise an error,
-- the whole transaction rolls back, and the database is left exactly as it was.
DO $$
BEGIN
  BEGIN
    CREATE EXTENSION IF NOT EXISTS btree_gist;
  EXCEPTION
    WHEN insufficient_privilege THEN
      RAISE EXCEPTION
        'Migration 0001 stopped: btree_gist could not be created because the '
        'current role lacks permission. Full overlap protection is required, so '
        'this migration refuses to continue. Have the PostgreSQL administrator '
        '(role "postgres") run this once against the carepoint database:'
        '  CREATE EXTENSION IF NOT EXISTS btree_gist;'
        'Then re-run this migration as the application role (carepoint_app).'
        USING HINT = 'The transaction has been rolled back; no partial schema was created.';
    WHEN undefined_file THEN
      RAISE EXCEPTION
        'Migration 0001 stopped: the btree_gist extension is not available in '
        'this PostgreSQL installation. Full overlap protection is required, so '
        'this migration refuses to continue. Install the contrib package that '
        'ships with PostgreSQL, or verify the installation is complete.'
        USING HINT = 'The transaction has been rolled back; no partial schema was created.';
  END;

  -- Belt and braces: confirm the extension is genuinely usable for GiST
  -- equality operators before building the constraint on top of it.
  IF NOT EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'btree_gist') THEN
    RAISE EXCEPTION
      'Migration 0001 stopped: btree_gist is required for overlap protection but '
      'is not present in the carepoint database. See the header of this section '
      'for the one-time administrator command.'
      USING HINT = 'The transaction has been rolled back; no partial schema was created.';
  END IF;
END
$$;

-- The overlap rule itself. An exclusion constraint cannot be written inline in
-- CREATE TABLE, so it is added with ALTER TABLE once the table exists.
--
-- How to read it: for a given doctor, build the appointment's absolute time
-- range from (scheduled_date + scheduled_time ... scheduled_date +
-- scheduled_time + duration_minutes) and forbid two such ranges from
-- overlapping ("&&"). The range is an absolute timestamp range, so the
-- comparison reaches across calendar dates: an appointment that runs past
-- midnight conflicts with an appointment that starts the next morning. The
-- WHERE clause limits the rule to live statuses, so cancelled / rejected /
-- completed / no-show / rescheduled rows free their slot again.
--
-- tsrange(...) is written with the default '[)' bounds — inclusive start,
-- exclusive end — so a 09:00–09:30 appointment and a 09:30–10:00 appointment
-- do NOT conflict, while 09:00–10:00 and 09:30–11:00 do.
--
-- Re-run safety: the constraint is added only when it does not already exist
-- on this table. The check below looks at both the constraint name AND the
-- table the constraint belongs to, so an unrelated constraint that happens to
-- share the name cannot satisfy it. If adding the constraint fails, the error
-- is NOT caught here: it aborts the whole transaction, exactly as before.
--
-- Transaction note: ALTER TABLE ... ADD CONSTRAINT takes an ACCESS EXCLUSIVE
-- lock on the table for the duration of the statement, which is immediate here
-- because the table was created empty moments earlier in this same transaction.
-- On a table that already held rows, adding this constraint would validate them
-- and would fail if existing rows overlapped.
DO $$
BEGIN
  IF NOT EXISTS (
    SELECT 1
      FROM pg_constraint
     WHERE conname = 'appointments_no_overlap'
       AND conrelid = 'appointments'::regclass
  ) THEN
    ALTER TABLE appointments
      ADD CONSTRAINT appointments_no_overlap
      EXCLUDE USING gist (
        doctor_id WITH =,
        tsrange(
          scheduled_date + scheduled_time,
          scheduled_date + scheduled_time + make_interval(mins => duration_minutes)
        ) WITH &&
      )
      WHERE (status IN ('pending', 'confirmed'));
  END IF;
END
$$;

-- Supporting lookup indexes ---------------------------------------------------
-- These are NOT a substitute for the overlap rule. They exist so the booking
-- flow can quickly find a doctor's appointments for a date (to generate the
-- available slots it shows the patient) and a patient's own appointments.
CREATE INDEX IF NOT EXISTS appointments_doctor_date_idx
  ON appointments (doctor_id, scheduled_date);
CREATE INDEX IF NOT EXISTS appointments_patient_date_idx
  ON appointments (patient_id, scheduled_date);
CREATE INDEX IF NOT EXISTS appointments_status_idx
  ON appointments (status) WHERE status IN ('pending', 'confirmed');

-- Record that this migration was applied (harmless if already recorded).
INSERT INTO schema_migrations (name) VALUES ('0001_initial_schema')
  ON CONFLICT (name) DO NOTHING;

COMMIT;
