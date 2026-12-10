# PCRI Deletion Architecture Decisions

## Document Purpose and Status

This document records architecture decisions for the CarePoint PCRI (Patient Clinic Registration Verification) document deletion workflow.

**Status: Architecture approved — Implementation NOT authorized.**

These decisions are architecture approvals only. They do not authorize implementation of any code, database change, migration, route, service, storage modification, or physical cleanup.

---

## Approved Decisions

### Decision A2 — Preserve Historical Attachment Evidence

**Approved direction:**

Preserve historical attachment evidence using a separate history representation rather than deleting the only evidence of which document was attached to which submission.

The design must preserve historical association evidence while allowing eligible exclusive document metadata deletion under the previously approved deletion policy.

**Status:** Approved direction only. Detailed schema, constraints, triggers, and migration design are NOT yet approved or implemented.

---

### Decision B1 — Expand the Existing Finalization Function

**Approved direction:**

Expand the existing `finalize_patient_clinic_registration_deletion()` SECURITY DEFINER function while retaining exactly four PCRI SECURITY DEFINER functions.

Do not introduce a fifth confirmation function.

The detailed function signature, parameters, return contract, authorization checks, locking, and metadata deletion behavior are NOT yet designed or approved.

The function must not be treated as proof of successful physical file deletion without a trustworthy cleanup confirmation mechanism.

**Status:** Approved direction only. Detailed design NOT yet approved or implemented.

---

### Decision D — Physical Cleanup Remains Disabled Pending Windows Safety Verification

**Approved direction:**

Physical document cleanup must remain disabled until Windows filesystem safety has been demonstrated.

Required safety assessment includes:

- Storage-root and ancestor directory ACLs.
- Service-account permissions and protection against untrusted writes.
- Reparse-point and symlink handling.
- Filesystem behavior and safe unlink semantics.
- Protection against path substitution and TOCTOU races.
- Protection against stale or duplicate cleanup workers.
- Correct handling of ENOENT versus other filesystem errors.
- Whether a native or OS-enforced safe unlink mechanism is required.

Path-prefix checks alone are insufficient.

Until the required safety guarantees are demonstrated and separately approved, no physical document cleanup may run.

**Status:** Approved direction only. Physical cleanup MUST REMAIN DISABLED.

---

## Implementation Authorization Status

**NOT AUTHORIZED.**

This document authorizes documentation only. The following are explicitly NOT authorized by this document:

- Application code changes.
- Database connections or SQL execution.
- Migrations, DDL, DML, or trigger changes.
- Changes to SECURITY DEFINER functions.
- Changes to routes, services, storage code, or workers.
- Enabling or running physical cleanup.
- Dependency, configuration, `.env`, or Git changes.

---

## Physical Cleanup Status

**MUST REMAIN DISABLED.**

No physical document cleanup may run until Windows filesystem safety has been demonstrated and separately approved.

---

## Future Implementation

Any future implementation requires separate explicit user authorization. This document records architecture decisions only and does not constitute implementation approval.
