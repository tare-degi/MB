import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'

const migrationUrl = new URL('../migrations/0014_patient_clinic_registration.sql', import.meta.url)

test('0014 migration wraps transaction cleanly and has no invalid PL/pgSQL comments or old variables', async () => {
  const sql = await readFile(migrationUrl, 'utf8')

  assert.match(sql, /\bBEGIN\s*;/i)
  assert.match(sql, /\bCOMMIT\s*;/i)
  assert.doesNotMatch(sql, /\/\/\s*submission references this document/i)
  assert.doesNotMatch(sql, /\bv_cleanup_expires_at\b/)
  assert.match(sql, /\bsd\s+RECORD\s*;/)
})

test('0014 migration preserves exactly four SECURITY DEFINER workflow functions and orders grants after definitions', async () => {
  const sql = await readFile(migrationUrl, 'utf8')

  const secDefMatches = sql.match(/SECURITY DEFINER\s+SET search_path = 'pg_catalog', 'public'/g) || []
  assert.equal(secDefMatches.length, 4)

  const lastFnIndex = sql.lastIndexOf('CREATE OR REPLACE FUNCTION public.finalize_patient_clinic_registration_deletion')
  const firstRevokeFnIndex = sql.indexOf('REVOKE ALL ON FUNCTION public.create_patient_clinic_registration_submission')
  const firstGrantFnIndex = sql.indexOf('GRANT EXECUTE ON FUNCTION public.create_patient_clinic_registration_submission')

  assert.ok(lastFnIndex > 0)
  assert.ok(firstRevokeFnIndex > lastFnIndex, 'REVOKE ALL ON FUNCTION must occur after function creation')
  assert.ok(firstGrantFnIndex > firstRevokeFnIndex, 'GRANT EXECUTE ON FUNCTION must occur after REVOKE FROM PUBLIC')
})

test('0014 migration preflight checks all 5 tables, 4 sequences, 18 indexes, constraints, roles, and applied_at default', async () => {
  const sql = await readFile(migrationUrl, 'utf8')

  assert.match(sql, /a\.atthasdef/)
  assert.match(sql, /pg_attrdef/)
  assert.match(sql, /patient_clinic_registration_attachment_history/)
  assert.match(sql, /patient_clinic_registration_submissions_id_seq/)
  assert.match(sql, /patient_clinic_registration_documents_id_seq/)
  assert.match(sql, /patient_clinic_registration_attachment_history_id_seq/)
  assert.match(sql, /patient_clinic_registration_reviews_id_seq/)
  assert.match(sql, /patient_clinic_registration_submissions_profile_status_created_idx/)
  assert.match(sql, /patient_clinic_registration_attachment_history_submission_idx/)
  assert.match(sql, /patient_notifications_type_valid/)
  assert.match(sql, /pg_roles/)
  assert.match(sql, /pg_catalog\.gen_random_uuid\(\)/)

  // Ensure partial unique index is checked in conflicting_indexes and NOT in conflicting_constraints
  const constraintBlockMatch = sql.match(/INTO conflicting_constraints[\s\S]*?WHERE c\.connamespace = 'public'::regnamespace;/)
  assert.ok(constraintBlockMatch)
  assert.doesNotMatch(constraintBlockMatch[0], /patient_clinic_registration_submissions_one_open/)
  assert.doesNotMatch(constraintBlockMatch[0], /patient_clinic_registration_submissions_attachment_sealed_default/)
})

test('0014 migration grants carepoint_test_app SELECT and INSERT only on documents table and preserves blockers', async () => {
  const sql = await readFile(migrationUrl, 'utf8')

  assert.match(sql, /REVOKE ALL ON public\.patient_clinic_registration_documents FROM carepoint_test_app;/)
  assert.match(sql, /GRANT SELECT, INSERT ON public\.patient_clinic_registration_documents TO carepoint_test_app;/)
  assert.doesNotMatch(sql, /GRANT\s+(?:UPDATE|DELETE|ALL)\s+ON\s+public\.patient_clinic_registration_documents\s+TO\s+carepoint_test_app/i)
  assert.doesNotMatch(sql, /GRANT\s+\w+\s+ON\s+public\.patient_clinic_registration_documents_id_seq\s+TO\s+carepoint_test_app/i)

  // Unresolved blockers preserved unchanged
  assert.match(sql, /IF session_user <> 'carepoint_cleanup' THEN/)
  assert.match(sql, /RETURNS TABLE\(\s*submission_id BIGINT,\s*document_id BIGINT,\s*storage_key TEXT,\s*storage_path TEXT\s*\)/)

  // Fail-closed guards preserved
  assert.match(sql, /RAISE EXCEPTION 'Physical cleanup is not authorized\. Deletion requests cannot be processed\.';/)
  assert.match(sql, /RAISE EXCEPTION 'Physical cleanup is not authorized\. FINALIZE cannot delete document metadata\.';/)

  // Patient notification types extended
  assert.match(sql, /'patient_registration_approved'/)
  assert.match(sql, /'patient_registration_rejected'/)
})

test('0014 migration uses separate stored and caller token variables in CONFIRM and validates reuse from immediately preceding rejected submission', async () => {
  const sql = await readFile(migrationUrl, 'utf8')

  assert.match(sql, /v_stored_cleanup_token/)
  assert.match(sql, /v_stored_claim_expires_at/)
  assert.match(sql, /v_stored_cleanup_token IS DISTINCT FROM p_cleanup_token/)
  assert.match(sql, /sd\.submission_id <> v_source_submission_id/)
})
