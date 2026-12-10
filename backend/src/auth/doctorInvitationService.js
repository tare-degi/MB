import { generateSecureToken, hashToken } from './secureTokens.js'
import { hashPassword, validatePassword, PasswordPolicyError } from './password.js'
import { withTransaction } from '../db/transaction.js'

const INVITATION_TTL_MS = 7 * 24 * 60 * 60 * 1000
const MAX_EMAIL_LENGTH = 254
const MAX_NAME_LENGTH = 200
const MAX_PHONE_LENGTH = 40
const EMAIL_PATTERN = /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/
const ADMIN_ROLES = new Set(['admin', 'super_admin'])
const DOCTOR_INVITATION_LIST_LIMIT = 50
const DUPLICATE_EMAIL_CONSTRAINT = 'doctor_invitations_pending_email_key'
const DUPLICATE_USER_CONSTRAINTS = new Set(['users_email_lower_key', 'users_phone_key'])

export class DoctorInvitationInputError extends Error {
  constructor(message) {
    super(message)
    this.name = 'DoctorInvitationInputError'
    this.status = 400
  }
}

export class DoctorInvitationAuthorizationError extends Error {
  constructor() {
    super('An active Admin account is required.')
    this.name = 'DoctorInvitationAuthorizationError'
    this.status = 403
  }
}

export class DoctorInvitationConflictError extends Error {
  // `reason` is a non-secret diagnostic ('existing_account' or
  // 'pending_invitation'). The HTTP response stays identical either way; the
  // route uses it only to log which duplicate matched.
  constructor(reason = 'unknown') {
    super('An account or pending Doctor invitation already exists for this email.')
    this.name = 'DoctorInvitationConflictError'
    this.status = 409
    this.reason = reason
  }
}

export class DoctorInvitationDeliveryError extends Error {
  constructor({ invalidationFailed = false } = {}) {
    super(invalidationFailed
      ? 'Invitation email delivery failed and the invitation could not be safely invalidated. Contact support.'
      : 'Invitation email could not be sent; the invitation was invalidated.')
    this.name = 'DoctorInvitationDeliveryError'
    this.status = 503
  }
}

function normalizeEmail(value) {
  if (typeof value !== 'string' || value.length > MAX_EMAIL_LENGTH || /[\r\n\0]/.test(value)) {
    throw new DoctorInvitationInputError('Enter a valid email address.')
  }
  const email = value.replace(/^ +| +$/g, '').toLowerCase()
  if (!EMAIL_PATTERN.test(email)) throw new DoctorInvitationInputError('Enter a valid email address.')
  return email
}

function normalizeName(value, field) {
  if (typeof value !== 'string'
    || value.length > MAX_NAME_LENGTH
    || /[\r\n\0]/.test(value)
    || !value.trim()) {
    throw new DoctorInvitationInputError(`Enter the doctor's ${field}.`)
  }
  return value.trim()
}

function normalizePhone(value) {
  if (value === undefined || value === null || value === '') return null
  if (typeof value !== 'string' || value.length > MAX_PHONE_LENGTH || /[\r\n\0]/.test(value)) {
    throw new DoctorInvitationInputError('Enter a valid phone number.')
  }
  return value.trim() || null
}

function validDate(value) {
  return value instanceof Date && Number.isFinite(value.getTime())
}

function dateValue(value) {
  if (value === null || value === undefined) return null
  const date = value instanceof Date ? value : new Date(value)
  return validDate(date) ? date : null
}

function maskEmail(email) {
  if (typeof email !== 'string') return null
  const normalized = email.replace(/^ +| +$/g, '').toLowerCase()
  if (!EMAIL_PATTERN.test(normalized)) return null
  const separator = normalized.lastIndexOf('@')
  return `${normalized[0]}***${normalized.slice(separator)}`
}

function escapeHtml(value) {
  return String(value).replace(/[&<>"']/g, character => ({
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;',
  })[character])
}

function buildInvitationUrl(frontendOrigin, token) {
  const url = new URL('/doctor/invite', frontendOrigin)
  url.hash = `token=${encodeURIComponent(token)}`
  return url.toString()
}

function buildInvitationEmail({ firstName, invitationUrl }) {
  const safeName = escapeHtml(firstName)
  const safeUrl = escapeHtml(invitationUrl)
  const text = [
    `Hello ${firstName},`,
    '',
    'An Admin has invited you to join Carepoint as a doctor.',
    'Use this secure, one-time link to complete your registration:',
    '',
    invitationUrl,
    '',
    'This invitation expires in 7 days and can only be used once.',
    'Accepting this invitation creates your account and does not mean your professional profile has been approved or that you can receive patient bookings.',
    'If you were not expecting this invitation, you can ignore this email.',
    '',
    'Warm regards,',
    'The Carepoint team',
  ].join('\n')
  const html = `<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Carepoint Doctor invitation</title></head>
<body style="margin:0;padding:32px 12px;background:#f3f8fa;color:#18313b;font-family:Arial,Helvetica,sans-serif;">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0"><tr><td align="center">
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="max-width:560px;background:#fff;border:1px solid #dce9ec;border-radius:16px;">
      <tr><td style="padding:26px 32px;background:#e9f5f6;border-bottom:1px solid #dce9ec;"><div style="font-size:23px;font-weight:700;color:#145b66;">Carepoint</div></td></tr>
      <tr><td style="padding:32px;">
        <h1 style="margin:0 0 16px;font-size:24px;color:#18313b;">Doctor invitation</h1>
        <p style="font-size:16px;line-height:1.65;color:#36515b;">Hello ${safeName},</p>
        <p style="font-size:15px;line-height:1.65;color:#49616a;">An Admin has invited you to join Carepoint as a doctor. Complete registration using the secure link below.</p>
        <p style="margin:24px 0;text-align:center;"><a href="${safeUrl}" style="display:inline-block;padding:14px 24px;border-radius:9px;background:#caff54;color:#22251f;font-weight:700;text-decoration:none;">Complete registration</a></p>
        <p style="font-size:14px;line-height:1.6;color:#49616a;"><strong>This invitation expires in 7 days and can only be used once.</strong></p>
        <p style="font-size:14px;line-height:1.6;color:#49616a;">Accepting the invitation does not mean your professional profile has been approved or that you can receive patient bookings. An Admin must approve your professional profile first.</p>
        <p style="font-size:13px;line-height:1.6;color:#647b82;">If the button does not work, copy this address into your browser:<br><a href="${safeUrl}" style="overflow-wrap:anywhere;color:#126b75;">${safeUrl}</a></p>
        <p style="font-size:14px;line-height:1.6;color:#36515b;">Warm regards,<br><strong>The Carepoint team</strong></p>
      </td></tr>
    </table>
  </td></tr></table>
</body>
</html>`
  return Object.freeze({
    subject: 'You are invited to join Carepoint as a doctor',
    text,
    html,
  })
}

function isDuplicatePendingEmailError(error) {
  return error?.code === '23505' && error?.constraint === DUPLICATE_EMAIL_CONSTRAINT
}

/**
 * Derives the management status of one invitation row. Stored timestamps win
 * over clock math: acceptance or revocation are terminal states, then expiry
 * is compared against the service clock, and anything else is still pending.
 */
function invitationStatus(acceptedAt, revokedAt, expiresAt, timestamp) {
  if (acceptedAt) return 'accepted'
  if (revokedAt) return 'revoked'
  if (expiresAt && expiresAt <= timestamp) return 'expired'
  return 'pending'
}

function invitationRecord(row, timestamp) {
  const createdAt = dateValue(row.created_at)
  const expiresAt = dateValue(row.expires_at)
  const acceptedAt = dateValue(row.accepted_at)
  const revokedAt = dateValue(row.revoked_at)
  return Object.freeze({
    id: typeof row.id === 'string' ? row.id : String(row.id),
    email: typeof row.email === 'string' ? row.email : '',
    firstName: typeof row.first_name === 'string' ? row.first_name : '',
    lastName: typeof row.last_name === 'string' ? row.last_name : '',
    status: invitationStatus(acceptedAt, revokedAt, expiresAt, timestamp),
    createdAt: createdAt ? createdAt.toISOString() : null,
    expiresAt: expiresAt ? expiresAt.toISOString() : null,
    acceptedAt: acceptedAt ? acceptedAt.toISOString() : null,
    revokedAt: revokedAt ? revokedAt.toISOString() : null,
    invitedByUserId: row.invited_by_user_id === null || row.invited_by_user_id === undefined
      ? null
      : String(row.invited_by_user_id),
    invitedByEmail: typeof row.invited_by_email === 'string' ? row.invited_by_email : null,
  })
}

function isDuplicateUserError(error) {
  return error?.code === '23505' && DUPLICATE_USER_CONSTRAINTS.has(error?.constraint)
}

export function createDoctorInvitationService({
  pool,
  repository,
  emailSender,
  auditService,
  sessionService = null,
  frontendOrigin,
  passwordHasher = hashPassword,
  now = () => new Date(),
} = {}) {
  if (!pool || typeof pool.connect !== 'function') {
    throw new TypeError('An injected PostgreSQL pool is required.')
  }
  const repositoryMethods = [
    'findUserById',
    'findUserByEmail',
    'insertDoctorInvitation',
    'findDoctorInvitationByTokenHash',
    'insertDoctorProfile',
    'setEmailVerifiedAt',
    'acceptDoctorInvitation',
    'findPendingDoctorInvitationByEmail',
    'expirePendingDoctorInvitations',
    'revokeDoctorInvitation',
    'listDoctorInvitations',
  ]
  if (!repository || repositoryMethods.some(method => typeof repository[method] !== 'function')) {
    throw new TypeError('A Doctor invitation repository is required.')
  }
  if (!emailSender || typeof emailSender.sendEmail !== 'function') {
    throw new TypeError('An email sender is required.')
  }
  if (!auditService || typeof auditService.record !== 'function') {
    throw new TypeError('An audit service is required.')
  }
  if (sessionService !== null && typeof sessionService.createSession !== 'function') {
    throw new TypeError('A session service with createSession() is required.')
  }

  let parsedOrigin
  try {
    parsedOrigin = new URL(frontendOrigin)
  } catch {
    throw new TypeError('A trusted Carepoint frontend origin is required.')
  }
  if (!['http:', 'https:'].includes(parsedOrigin.protocol)
    || parsedOrigin.username
    || parsedOrigin.password
    || parsedOrigin.pathname !== '/'
    || parsedOrigin.search
    || parsedOrigin.hash) {
    throw new TypeError('A trusted Carepoint frontend origin is required.')
  }
  if (typeof now !== 'function' || typeof passwordHasher !== 'function') {
    throw new TypeError('Doctor invitation clock and password hasher must be functions.')
  }

  function currentTime() {
    const timestamp = now()
    if (!validDate(timestamp)) throw new TypeError('Doctor invitation clock returned an invalid date.')
    return timestamp
  }

  async function requireAdmin(actorUserId, queryable) {
    const actor = await repository.findUserById(actorUserId, {
      queryable,
      forUpdate: true,
    })
    if (!actor || !ADMIN_ROLES.has(actor.role) || actor.status !== 'active') {
      throw new DoctorInvitationAuthorizationError()
    }
    return actor
  }

  async function invalidateAfterDeliveryFailure(invitationId, actorUserId, ip) {
    try {
      await withTransaction(pool, async client => {
        const actor = await requireAdmin(actorUserId, client)
        const revoked = await repository.revokeDoctorInvitation(invitationId, currentTime(), {
          queryable: client,
        })
        if (revoked) {
          await auditService.record({
            eventType: 'invitation_revoked',
            userId: actor.id,
            success: true,
            ip,
            metadata: { role: 'doctor', reason: 'admin_action' },
          }, { queryable: client })
        }
      })
    } catch {
      // Structured, non-sensitive event only: never log the underlying error,
      // the recipient, the invitation token, or provider details.
      console.error('doctor_invitation_invalidation_failed', {
        event: 'doctor_invitation_invalidation_failed',
      })
      throw new DoctorInvitationDeliveryError({ invalidationFailed: true })
    }
  }

  const service = Object.freeze({
    async validateInvitation({ token } = {}) {
      let tokenHash
      try {
        tokenHash = hashToken(token)
      } catch {
        return Object.freeze({ status: 'invalid' })
      }

      const invitation = await repository.findDoctorInvitationByTokenHash(tokenHash)
      if (!invitation
        || invitation.revoked_at !== null && invitation.revoked_at !== undefined
        || invitation.accepted_at !== null && invitation.accepted_at !== undefined
        || invitation.accepted_user_id !== null && invitation.accepted_user_id !== undefined) {
        return Object.freeze({ status: 'invalid' })
      }
      const expiresAt = dateValue(invitation.expires_at)
      if (!expiresAt || expiresAt <= currentTime() || !maskEmail(invitation.email)) {
        return Object.freeze({ status: 'invalid' })
      }

      return Object.freeze({
        status: 'valid',
        invitation: Object.freeze({
          firstName: invitation.first_name,
          lastName: invitation.last_name,
          maskedEmail: maskEmail(invitation.email),
          expiresAt,
        }),
      })
    },

    async acceptInvitation({ token, password, response = null } = {}) {
      let tokenHash
      try {
        tokenHash = hashToken(token)
      } catch {
        return Object.freeze({ status: 'invalid' })
      }

      const passwordErrors = validatePassword(password)
      if (passwordErrors.length) throw new PasswordPolicyError(passwordErrors)

      try {
        const result = await withTransaction(pool, async client => {
          const invitation = await repository.findDoctorInvitationByTokenHash(tokenHash, {
            queryable: client,
            forUpdate: true,
          })
          if (!invitation) return Object.freeze({ status: 'invalid' })
          if (invitation.revoked_at !== null && invitation.revoked_at !== undefined) {
            return Object.freeze({ status: 'invalid' })
          }
          if (invitation.accepted_at !== null && invitation.accepted_at !== undefined
            || invitation.accepted_user_id !== null && invitation.accepted_user_id !== undefined) {
            return Object.freeze({ status: 'already_accepted' })
          }

          const timestamp = currentTime()
          const expiresAt = dateValue(invitation.expires_at)
          if (!expiresAt || expiresAt <= timestamp) return Object.freeze({ status: 'expired' })
          const email = normalizeEmail(invitation.email)
          if (!email) return Object.freeze({ status: 'invalid' })
          const createdAt = dateValue(invitation.created_at)
          if (!createdAt) throw new Error('Doctor invitation creation time is invalid.')
          const acceptedAt = timestamp < createdAt ? createdAt : timestamp

          const existingUser = await repository.findUserByEmail(email, {
            queryable: client,
            forUpdate: true,
          })
          if (existingUser) return Object.freeze({ status: 'account_exists' })

          const passwordHash = await passwordHasher(password)
          const user = await repository.insertUser({
            email,
            passwordHash,
            firstName: invitation.first_name,
            lastName: invitation.last_name,
            phone: invitation.phone ?? null,
            role: 'doctor',
            status: 'active',
          }, { queryable: client })
          if (!user?.id) throw new Error('Invited Doctor account was not created.')

          const verifiedUser = await repository.setEmailVerifiedAt(user.id, acceptedAt, {
            queryable: client,
          })
          if (!verifiedUser) throw new Error('Invited Doctor email verification was not recorded.')

          const profile = await repository.insertDoctorProfile({
            userId: user.id,
            approvalStatus: 'pending',
          }, { queryable: client })
          if (!profile?.id) throw new Error('Invited Doctor profile was not created.')

          const acceptedInvitation = await repository.acceptDoctorInvitation(
            invitation.id,
            user.id,
            acceptedAt,
            { queryable: client },
          )
          if (!acceptedInvitation) throw new Error('Doctor invitation could not be accepted.')

          await auditService.record({
            eventType: 'invitation_accepted',
            userId: user.id,
            success: true,
            metadata: { role: 'doctor', authMethod: 'invitation_token' },
          }, { queryable: client })

          return Object.freeze({
            status: 'accepted',
            user: Object.freeze({
              id: String(user.id),
              email,
              name: `${invitation.first_name} ${invitation.last_name}`.trim(),
              role: 'DOCTOR',
            }),
            profile: Object.freeze({
              approvalStatus: profile.approval_status,
            }),
          })
        })
        if (sessionService && response && result?.status === 'accepted' && result.user?.id) {
          await sessionService.createSession({
            userId: result.user.id,
            role: 'doctor',
            rememberMe: false,
            response,
          })
        }
        return result
      } catch (error) {
        if (isDuplicateUserError(error)) return Object.freeze({ status: 'account_exists' })
        throw error
      }
    },

    async createInvitation({ firstName: rawFirstName, lastName: rawLastName, email: rawEmail, phone: rawPhone, actorUserId, ip = null } = {}) {
      const firstName = normalizeName(rawFirstName, 'first name')
      const lastName = normalizeName(rawLastName, 'last name')
      const email = normalizeEmail(rawEmail)
      const phone = normalizePhone(rawPhone)
      const timestamp = currentTime()
      const expiresAt = new Date(timestamp.getTime() + INVITATION_TTL_MS)
      const token = generateSecureToken()
      const tokenHash = hashToken(token)

      let invitation
      try {
        invitation = await withTransaction(pool, async client => {
          const actor = await requireAdmin(actorUserId, client)
          await repository.expirePendingDoctorInvitations(email, timestamp, { queryable: client })

          const existingUser = await repository.findUserByEmail(email, {
            queryable: client,
            forUpdate: true,
          })
          if (existingUser) throw new DoctorInvitationConflictError('existing_account')

          const existingInvitation = await repository.findPendingDoctorInvitationByEmail(email, timestamp, {
            queryable: client,
          })
          if (existingInvitation) throw new DoctorInvitationConflictError('pending_invitation')

          const created = await repository.insertDoctorInvitation({
            email,
            firstName,
            lastName,
            phone,
            tokenHash,
            invitedByUserId: actor.id,
            invitedByEmail: actor.email,
            expiresAt,
          }, { queryable: client })
          if (!created) throw new Error('Doctor invitation was not created.')

          await auditService.record({
            eventType: 'invitation_created',
            userId: actor.id,
            success: true,
            ip,
            metadata: { role: 'doctor' },
          }, { queryable: client })
          return { id: created.id, email: created.email, firstName: created.first_name }
        })
      } catch (error) {
        if (error instanceof DoctorInvitationAuthorizationError
          || error instanceof DoctorInvitationConflictError) {
          throw error
        }
        if (isDuplicatePendingEmailError(error)) throw new DoctorInvitationConflictError('pending_invitation')
        throw error
      }

      try {
        await emailSender.sendEmail({
          to: invitation.email,
          ...buildInvitationEmail({
            firstName: invitation.firstName,
            invitationUrl: buildInvitationUrl(parsedOrigin.origin, token),
          }),
        })
        // Structured, non-sensitive events only: never the recipient, the token,
        // SMTP credentials, or the raw provider response. These make it possible
        // to confirm whether the provider accepted the invitation email without
        // exposing anything.
        console.log('doctor_invitation_email_delivery_ok', {
          event: 'doctor_invitation_email_delivery_ok',
        })
      } catch {
        console.error('doctor_invitation_email_delivery_failed', {
          event: 'doctor_invitation_email_delivery_failed',
        })
        await invalidateAfterDeliveryFailure(invitation.id, actorUserId, ip)
        throw new DoctorInvitationDeliveryError()
      }

      return Object.freeze({
        status: 'sent',
        invitation: Object.freeze({
          id: String(invitation.id),
          expiresAt,
        }),
      })
    },

    async listInvitations() {
      const timestamp = currentTime()
      const rows = await repository.listDoctorInvitations(DOCTOR_INVITATION_LIST_LIMIT)
      return Object.freeze({
        status: 'listed',
        invitations: Object.freeze(rows.map(row => invitationRecord(row, timestamp))),
      })
    },

    async revokeInvitation({ invitationId, actorUserId, ip = null } = {}) {
      const revokedAt = currentTime()
      return withTransaction(pool, async client => {
        const actor = await requireAdmin(actorUserId, client)
        const invitation = await repository.revokeDoctorInvitation(
          invitationId,
          revokedAt,
          { queryable: client },
        )
        if (!invitation) return Object.freeze({ status: 'not_revocable' })

        await auditService.record({
          eventType: 'invitation_revoked',
          userId: actor.id,
          success: true,
          ip,
          metadata: { role: 'doctor', reason: 'admin_action' },
        }, { queryable: client })
        return Object.freeze({ status: 'revoked' })
      })
    },

    async resendInvitation({ email: rawEmail, actorUserId, ip = null } = {}) {
      const email = normalizeEmail(rawEmail)
      const timestamp = currentTime()

      const pendingDetails = await withTransaction(pool, async client => {
        const actor = await requireAdmin(actorUserId, client)
        await repository.expirePendingDoctorInvitations(email, timestamp, { queryable: client })
        const pending = await repository.findPendingDoctorInvitationByEmail(email, timestamp, {
          queryable: client,
        })
        if (!pending) return null

        const revoked = await repository.revokeDoctorInvitation(pending.id, timestamp, {
          queryable: client,
        })
        if (!revoked) return null

        await auditService.record({
          eventType: 'invitation_revoked',
          userId: actor.id,
          success: true,
          ip,
          metadata: { role: 'doctor', reason: 'admin_action' },
        }, { queryable: client })
        return {
          firstName: pending.first_name,
          lastName: pending.last_name,
          phone: pending.phone ?? null,
          email: pending.email,
        }
      })

      if (!pendingDetails) return Object.freeze({ status: 'not_pending' })

      // The replacement invitation reuses the exact create-invitation flow:
      // fresh secure token, account-conflict protection, expiry sweep, audit,
      // and safe delivery-failure invalidation.
      const created = await service.createInvitation({
        firstName: pendingDetails.firstName,
        lastName: pendingDetails.lastName,
        email: pendingDetails.email,
        phone: pendingDetails.phone,
        actorUserId,
        ip,
      })
      return Object.freeze({ status: 'sent', invitation: created.invitation })
    },
  })

  return service
}

export default createDoctorInvitationService
