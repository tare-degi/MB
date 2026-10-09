// ---------------------------------------------------------------------------
// Carepoint admin account-status overrides — shared data source (DEMO)
// ---------------------------------------------------------------------------
// Admin Deactivate/Reactivate decisions for the directory (blueprint sections
// 12, 24, 53). The doctor's account status is deliberately SEPARATE from
// qualification approval (src/data/doctorSubmissions.js): deactivating a doctor
// only freezes new bookings, and reactivating writes an explicit ACTIVE override
// that restores the account switch — it never approves a pending, rejected, or
// unverified submission, and it never cancels or alters existing appointments.
//
// The project is frontend-only: there is no backend, database, or API, so these
// overrides are held in sessionStorage for the current browser session only.
// The doctor's own availability store (doctorDemoState) is a separate concern;
// this store is the admin-side account switch that masks it while deactivated.
// ---------------------------------------------------------------------------

export const accountStatusStorageKey = 'carepoint-demo-admin-account-status'

// Valid admin account-status values. Absence of an entry means ACTIVE (the
// doctor's own status/availability applies as normal).
export const accountStatusValues = ['ACTIVE', 'INACTIVE']

export function isValidAccountStatus(status) {
  return accountStatusValues.includes(status)
}

// Load the sanitized override map { doctorId: 'ACTIVE' | 'INACTIVE' }.
// Unknown or malformed values are dropped so they can never leak into the
// directory derivation.
export function loadAccountStatusOverrides() {
  try {
    const raw = window.sessionStorage.getItem(accountStatusStorageKey)
    if (!raw) return {}
    const parsed = JSON.parse(raw)
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {}
    const clean = {}
    Object.entries(parsed).forEach(([doctorId, status]) => {
      if (typeof doctorId === 'string' && isValidAccountStatus(status)) clean[doctorId] = status
    })
    return clean
  } catch {
    return {}
  }
}

// Persist an admin status override. Throws if the browser blocks or fills
// sessionStorage so the caller can report that the change was not saved.
export function setAccountStatusOverride(doctorId, status) {
  if (typeof doctorId !== 'string' || !doctorId) throw new Error('Invalid doctor id')
  if (!isValidAccountStatus(status)) throw new Error('Invalid account status')
  const overrides = loadAccountStatusOverrides()
  overrides[doctorId] = status
  try {
    window.sessionStorage.setItem(accountStatusStorageKey, JSON.stringify(overrides))
  } catch {
    throw new Error('The status change could not be saved to this browser session.')
  }
  return overrides
}

// Remove an admin override so the doctor returns to their own status. Returns
// the updated override map (best effort if storage is unavailable).
export function clearAccountStatusOverride(doctorId) {
  const overrides = loadAccountStatusOverrides()
  delete overrides[doctorId]
  try {
    window.sessionStorage.setItem(accountStatusStorageKey, JSON.stringify(overrides))
  } catch {
    // Component state remains usable if browser session storage is unavailable.
  }
  return overrides
}