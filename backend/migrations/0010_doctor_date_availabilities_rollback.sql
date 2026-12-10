-- =============================================================================
-- Carepoint - rollback 0010: Doctor-specific, date-based availability
-- =============================================================================

BEGIN;

DROP TABLE IF EXISTS doctor_date_availabilities;

DELETE FROM schema_migrations WHERE name = '0010_doctor_date_availabilities';

COMMIT;
