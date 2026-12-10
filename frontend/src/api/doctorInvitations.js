import { apiDelete, apiGet, apiPost } from './client.js'
import {
  readInvitationToken,
  validateInvitationRegistration,
} from './adminInvitations.js'

const BASE_PATH = '/api/admin/doctor-invitations'
const INVITATION_STATUSES = new Set(['pending', 'accepted', 'expired', 'revoked'])
const EMAIL_PATTERN = /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/

function validInvitationEmail(value) {
  return typeof value === 'string' && value.length <= 254 && EMAIL_PATTERN.test(value)
}

export async function validateDoctorInvitation(token) {
  return apiPost(`${BASE_PATH}/validate`, { token })
}

export async function acceptDoctorInvitation({ token, password } = {}) {
  return apiPost(`${BASE_PATH}/accept`, { token, password })
}

export function readDoctorInvitationToken(location = window.location) {
  return readInvitationToken(location)
}

export async function createDoctorInvitation({ firstName, lastName, email, phone } = {}) {
  return apiPost(BASE_PATH, { firstName, lastName, email, phone })
}

export async function listDoctorInvitations() {
  return apiGet(BASE_PATH)
}

export async function revokeDoctorInvitation(invitationId) {
  return apiDelete(`${BASE_PATH}/${encodeURIComponent(String(invitationId))}`)
}

export async function resendDoctorInvitation({ email } = {}) {
  return apiPost(`${BASE_PATH}/resend`, { email })
}

/**
 * Validates the create-invitation success contract before the admin page
 * consumes it. The backend returns
 * `{ message, invitation: { id, expiresAt } }` where `expiresAt` is an ISO
 * string (JSON has no Date object), matching the Admin invitation page's
 * handling of its equivalent response. Returns a sanitized
 * `{ id, expiresAt }`, or null when the response does not match so callers can
 * show a generic error instead of trusting unexpected data.
 */
export function parseCreatedDoctorInvitation(result) {
  if (result?.message !== 'Doctor invitation email sent.') return null
  const invitation = result.invitation
  if (!invitation || invitation.id === undefined) return null
  if (typeof invitation.expiresAt !== 'string'
    || !Number.isFinite(new Date(invitation.expiresAt).getTime())) {
    return null
  }
  return {
    id: String(invitation.id),
    expiresAt: invitation.expiresAt,
  }
}

function validTimestamp(value) {
  return typeof value === 'string' && Number.isFinite(new Date(value).getTime())
}

/**
 * Validates the management-list contract before the admin page consumes it.
 * Returns a sanitized array or null when the response does not match so
 * callers can show a generic error instead of trusting unexpected data.
 */
export function parseDoctorInvitationList(result) {
  if (!result || typeof result !== 'object' || !Array.isArray(result.invitations)
    || result.invitations.length > 50) {
    return null
  }
  const invitations = []
  for (const item of result.invitations) {
    if (!item || typeof item !== 'object') return null
    if (typeof item.id !== 'string' || !item.id) return null
    if (!validInvitationEmail(item.email)) return null
    if (typeof item.firstName !== 'string' || typeof item.lastName !== 'string') return null
    if (!INVITATION_STATUSES.has(item.status)) return null
    if (!validTimestamp(item.createdAt) || !validTimestamp(item.expiresAt)) return null
    if (item.acceptedAt !== null && !validTimestamp(item.acceptedAt)) return null
    if (item.revokedAt !== null && !validTimestamp(item.revokedAt)) return null
    if (item.invitedByUserId !== null && typeof item.invitedByUserId !== 'string') return null
    if (typeof item.invitedByEmail !== 'string' || !item.invitedByEmail) return null
    invitations.push({
      id: item.id,
      email: item.email,
      firstName: item.firstName,
      lastName: item.lastName,
      status: item.status,
      createdAt: item.createdAt,
      expiresAt: item.expiresAt,
      acceptedAt: item.acceptedAt,
      revokedAt: item.revokedAt,
      invitedByUserId: item.invitedByUserId,
      invitedByEmail: item.invitedByEmail,
    })
  }
  return invitations
}

export function validateDoctorInvitationRegistration({ password, confirmPassword } = {}) {
  return validateInvitationRegistration({ password, confirmPassword })
}
