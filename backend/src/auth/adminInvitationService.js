import { generateSecureToken, hashToken } from './secureTokens.js'
import { withTransaction } from '../db/transaction.js'

const DEFAULT_INVITATION_TTL_MS = 7 * 24 * 60 * 60 * 1000
const MAX_EMAIL_LENGTH = 254
const MAX_FULL_NAME_LENGTH = 200
const EMAIL_PATTERN = /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/
const DUPLICATE_EMAIL_CONSTRAINT = 'admin_invitations_pending_email_key'

export class AdminInvitationInputError extends Error {
  constructor(message) {
    super(message)
    this.name = 'AdminInvitationInputError'
    this.status = 400
  }
}

export class AdminInvitationAuthorizationError extends Error {
  constructor() {
    super('An active Super Admin account is required.')
    this.name = 'AdminInvitationAuthorizationError'
    this.status = 403
  }
}

export class AdminInvitationConflictError extends Error {
  constructor() {
    super('An account or pending Admin invitation already exists for this email.')
    this.name = 'AdminInvitationConflictError'
    this.status = 409
  }
}

export class AdminInvitationDeliveryError extends Error {
  constructor({ invalidationFailed = false } = {}) {
    super(invalidationFailed
      ? 'Invitation email delivery failed and the invitation could not be safely invalidated. Contact support.'
      : 'Invitation email could not be sent; the invitation was invalidated.')
    this.name = 'AdminInvitationDeliveryError'
    this.status = 503
  }
}

function normalizeEmail(value) {
  if (typeof value !== 'string' || value.length > MAX_EMAIL_LENGTH || /[\r\n\0]/.test(value)) {
    throw new AdminInvitationInputError('Enter a valid email address.')
  }
  const email = value.replace(/^ +| +$/g, '').toLowerCase()
  if (!EMAIL_PATTERN.test(email)) {
    throw new AdminInvitationInputError('Enter a valid email address.')
  }
  return email
}

function splitFullName(value) {
  if (typeof value !== 'string'
    || value.length > MAX_FULL_NAME_LENGTH
    || /[\r\n\0]/.test(value)) {
    throw new AdminInvitationInputError("Enter the invitee's first and last name.")
  }
  const words = value.trim().split(/\s+/u).filter(Boolean)
  if (words.length < 2) {
    throw new AdminInvitationInputError("Enter the invitee's first and last name.")
  }
  return { firstName: words[0], lastName: words.slice(1).join(' ') }
}

function validDate(value) {
  return value instanceof Date && Number.isFinite(value.getTime())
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
  const url = new URL('/admin/invite', frontendOrigin)
  url.hash = `token=${encodeURIComponent(token)}`
  return url.toString()
}

function buildInvitationEmail({ firstName, invitationUrl, expiresIn }) {
  const safeName = escapeHtml(firstName)
  const safeUrl = escapeHtml(invitationUrl)
  const text = [
    `Hello ${firstName},`,
    '',
    'You have been invited to create an administrator account for Carepoint.',
    'Use this secure, one-time link to complete your account setup:',
    '',
    invitationUrl,
    '',
    `This invitation expires in ${expiresIn} and can only be used once.`,
    'If you were not expecting this invitation, you can ignore this email.',
    '',
    'Warm regards,',
    'The Carepoint team',
  ].join('\n')
  const html = `<!doctype html>
<html lang="en">
<head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>Carepoint administrator invitation</title></head>
<body style="margin:0;padding:32px 12px;background:#f3f8fa;color:#18313b;font-family:Arial,Helvetica,sans-serif;">
  <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0"><tr><td align="center">
    <table role="presentation" width="100%" cellspacing="0" cellpadding="0" border="0" style="max-width:560px;background:#fff;border:1px solid #dce9ec;border-radius:16px;">
      <tr><td style="padding:26px 32px;background:#e9f5f6;border-bottom:1px solid #dce9ec;"><div style="font-size:23px;font-weight:700;color:#145b66;">Carepoint</div></td></tr>
      <tr><td style="padding:32px;">
        <h1 style="margin:0 0 16px;font-size:24px;color:#18313b;">Administrator invitation</h1>
        <p style="font-size:16px;line-height:1.65;color:#36515b;">Hello ${safeName},</p>
        <p style="font-size:15px;line-height:1.65;color:#49616a;">You have been invited to create an administrator account for Carepoint. Complete setup using the secure link below.</p>
        <p style="margin:24px 0;text-align:center;"><a href="${safeUrl}" style="display:inline-block;padding:14px 24px;border-radius:9px;background:#caff54;color:#22251f;font-weight:700;text-decoration:none;">Accept invitation</a></p>
        <p style="font-size:14px;line-height:1.6;color:#49616a;"><strong>This invitation expires in ${expiresIn} and can only be used once.</strong></p>
        <p style="font-size:13px;line-height:1.6;color:#647b82;">If the button does not work, copy this address into your browser:<br><a href="${safeUrl}" style="overflow-wrap:anywhere;color:#126b75;">${safeUrl}</a></p>
        <p style="font-size:14px;line-height:1.6;color:#36515b;">Warm regards,<br><strong>The Carepoint team</strong></p>
      </td></tr>
    </table>
  </td></tr></table>
</body>
</html>`
  return Object.freeze({
    subject: 'You are invited to Carepoint administration',
    text,
    html,
  })
}

function formatInvitationLifetime(milliseconds) {
  const minute = 60 * 1000
  const hour = 60 * minute
  const day = 24 * hour
  if (milliseconds % day === 0) {
    const days = milliseconds / day
    return `${days} ${days === 1 ? 'day' : 'days'}`
  }
  if (milliseconds % hour === 0) {
    const hours = milliseconds / hour
    return `${hours} ${hours === 1 ? 'hour' : 'hours'}`
  }
  const minutes = Math.ceil(milliseconds / minute)
  return `${minutes} ${minutes === 1 ? 'minute' : 'minutes'}`
}

function isDuplicatePendingEmailError(error) {
  return error?.code === '23505' && error?.constraint === DUPLICATE_EMAIL_CONSTRAINT
}

export function createAdminInvitationService({
  pool,
  repository,
  emailSender,
  auditService,
  frontendOrigin,
  invitationTtlMs = DEFAULT_INVITATION_TTL_MS,
  now = () => new Date(),
} = {}) {
  if (!pool || typeof pool.connect !== 'function') {
    throw new TypeError('An injected PostgreSQL pool is required.')
  }
  const repositoryMethods = [
    'findUserById',
    'findUserByEmail',
    'insertAdminInvitation',
    'expirePendingAdminInvitations',
    'revokeAdminInvitation',
  ]
  if (!repository || repositoryMethods.some(method => typeof repository[method] !== 'function')) {
    throw new TypeError('An Admin invitation repository is required.')
  }
  if (!emailSender || typeof emailSender.sendEmail !== 'function') {
    throw new TypeError('An email sender is required.')
  }
  if (!auditService || typeof auditService.record !== 'function') {
    throw new TypeError('An audit service is required.')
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
  if (!Number.isSafeInteger(invitationTtlMs)
    || invitationTtlMs < 60_000
    || invitationTtlMs > 30 * 24 * 60 * 60 * 1000) {
    throw new TypeError('Admin invitation lifetime must be between one minute and 30 days.')
  }
  if (typeof now !== 'function') throw new TypeError('An Admin invitation clock must be a function.')

  async function requireSuperAdmin(actorUserId, queryable) {
    const actor = await repository.findUserById(actorUserId, {
      queryable,
      forUpdate: true,
    })
    if (!actor || actor.role !== 'super_admin' || actor.status !== 'active') {
      throw new AdminInvitationAuthorizationError()
    }
    return actor
  }

  function currentTime() {
    const timestamp = now()
    if (!validDate(timestamp)) throw new TypeError('Admin invitation clock returned an invalid date.')
    return timestamp
  }

  async function invalidateAfterDeliveryFailure(invitationId, actorUserId, ip) {
    try {
      await withTransaction(pool, async client => {
        await requireSuperAdmin(actorUserId, client)
        const revokedAt = currentTime()
        const revoked = await repository.revokeAdminInvitation(invitationId, revokedAt, {
          queryable: client,
        })
        if (revoked) {
          await auditService.record({
            eventType: 'invitation_revoked',
            userId: actorUserId,
            success: true,
            ip,
            metadata: { role: 'admin', reason: 'admin_action' },
          }, { queryable: client })
        }
      })
    } catch {
      throw new AdminInvitationDeliveryError({ invalidationFailed: true })
    }
  }

  return Object.freeze({
    async createInvitation({ fullName, email: rawEmail, actorUserId, ip = null } = {}) {
      const { firstName, lastName } = splitFullName(fullName)
      const email = normalizeEmail(rawEmail)
      const timestamp = currentTime()
      const expiresAt = new Date(timestamp.getTime() + invitationTtlMs)
      const token = generateSecureToken()
      const tokenHash = hashToken(token)

      let invitation
      try {
        invitation = await withTransaction(pool, async client => {
          const actor = await requireSuperAdmin(actorUserId, client)
          const existingUser = await repository.findUserByEmail(email, {
            queryable: client,
            forUpdate: true,
          })
          if (existingUser) throw new AdminInvitationConflictError()

          await repository.expirePendingAdminInvitations(email, timestamp, {
            queryable: client,
          })
          const created = await repository.insertAdminInvitation({
            email,
            firstName,
            lastName,
            tokenHash,
            invitedByUserId: actor.id,
            invitedByEmail: actor.email,
            expiresAt,
          }, { queryable: client })
          if (!created) throw new Error('Admin invitation was not created.')

          await auditService.record({
            eventType: 'invitation_created',
            userId: actor.id,
            success: true,
            ip,
            metadata: { role: 'admin' },
          }, { queryable: client })
          return { id: created.id, email: created.email, firstName: created.first_name }
        })
      } catch (error) {
        if (error instanceof AdminInvitationAuthorizationError
          || error instanceof AdminInvitationConflictError) {
          throw error
        }
        if (isDuplicatePendingEmailError(error)) {
          throw new AdminInvitationConflictError()
        }
        throw error
      }

      const expiresIn = formatInvitationLifetime(invitationTtlMs)
      try {
        await emailSender.sendEmail({
          to: invitation.email,
          ...buildInvitationEmail({
            firstName: invitation.firstName,
            invitationUrl: buildInvitationUrl(parsedOrigin.origin, token),
            expiresIn,
          }),
        })
      } catch {
        await invalidateAfterDeliveryFailure(invitation.id, actorUserId, ip)
        throw new AdminInvitationDeliveryError()
      }

      return Object.freeze({
        status: 'sent',
        invitation: Object.freeze({
          id: String(invitation.id),
          expiresAt,
        }),
      })
    },

    async revokeInvitation({ invitationId, actorUserId, ip = null } = {}) {
      const revokedAt = currentTime()
      return withTransaction(pool, async client => {
        const actor = await requireSuperAdmin(actorUserId, client)
        const invitation = await repository.revokeAdminInvitation(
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
          metadata: { role: 'admin', reason: 'admin_action' },
        }, { queryable: client })
        return Object.freeze({ status: 'revoked' })
      })
    },
  })
}

export default createAdminInvitationService
