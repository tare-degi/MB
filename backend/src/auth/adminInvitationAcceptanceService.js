import { hashToken } from './secureTokens.js'
import { hashPassword, validatePassword, PasswordPolicyError } from './password.js'
import { withTransaction } from '../db/transaction.js'

const EMAIL_PATTERN = /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/
const DUPLICATE_EMAIL_CONSTRAINT = 'users_email_lower_key'

function normalizeEmail(email) {
  if (typeof email !== 'string' || email.length > 254 || /[\r\n\0]/.test(email)) return null
  const normalized = email.replace(/^ +| +$/g, '').toLowerCase()
  return EMAIL_PATTERN.test(normalized) ? normalized : null
}

function validDate(value) {
  if (value === null || value === undefined) return null
  const date = value instanceof Date ? value : new Date(value)
  return Number.isFinite(date.getTime()) ? date : null
}

function maskEmail(email) {
  const normalized = normalizeEmail(email)
  if (!normalized) return null
  const separator = normalized.lastIndexOf('@')
  return `${normalized[0]}***${normalized.slice(separator)}`
}

function getTokenHash(token) {
  if (typeof token !== 'string') return null
  try {
    return hashToken(token)
  } catch {
    return null
  }
}

function isDuplicateEmailError(error) {
  return error?.code === '23505' && error?.constraint === DUPLICATE_EMAIL_CONSTRAINT
}

export function createAdminInvitationAcceptanceService({
  pool,
  repository,
  auditService,
  passwordHasher = hashPassword,
  now = () => new Date(),
} = {}) {
  if (!pool || typeof pool.connect !== 'function') {
    throw new TypeError('An injected PostgreSQL pool is required.')
  }
  const repositoryMethods = [
    'findAdminInvitationByTokenHash',
    'findUserByEmail',
    'insertUser',
    'setEmailVerifiedAt',
    'acceptAdminInvitation',
  ]
  if (!repository || repositoryMethods.some(method => typeof repository[method] !== 'function')) {
    throw new TypeError('An Admin invitation acceptance repository is required.')
  }
  if (!auditService || typeof auditService.record !== 'function') {
    throw new TypeError('An audit service is required.')
  }
  if (typeof passwordHasher !== 'function' || typeof now !== 'function') {
    throw new TypeError('Password hasher and clock must be functions.')
  }

  function currentTime() {
    const timestamp = now()
    if (!validDate(timestamp)) throw new TypeError('Admin invitation clock returned an invalid date.')
    return timestamp
  }

  async function findInvitation(tokenHash, { queryable, forUpdate = false } = {}) {
    return repository.findAdminInvitationByTokenHash(tokenHash, {
      queryable,
      forUpdate,
    })
  }

  function invitationStatus(invitation, timestamp) {
    if (!invitation || invitation.invited_role !== 'admin' || invitation.revoked_at !== null) {
      return 'invalid'
    }
    if (invitation.accepted_at !== null || invitation.accepted_user_id !== null) {
      return 'already_accepted'
    }
    const expiresAt = validDate(invitation.expires_at)
    if (!expiresAt || expiresAt <= timestamp) return 'expired'
    if (!normalizeEmail(invitation.email)) return 'invalid'
    return 'valid'
  }

  return Object.freeze({
    async validateInvitation({ token } = {}) {
      const tokenHash = getTokenHash(token)
      if (!tokenHash) return Object.freeze({ status: 'invalid' })

      const timestamp = currentTime()
      const invitation = await findInvitation(tokenHash)
      const status = invitationStatus(invitation, timestamp)
      if (status !== 'valid') return Object.freeze({ status })

      const expiresAt = validDate(invitation.expires_at)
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

    async acceptInvitation({ token, password } = {}) {
      const tokenHash = getTokenHash(token)
      if (!tokenHash) return Object.freeze({ status: 'invalid' })

      const passwordErrors = validatePassword(password)
      if (passwordErrors.length) throw new PasswordPolicyError(passwordErrors)
      const timestamp = currentTime()

      try {
        return await withTransaction(pool, async client => {
          const invitation = await findInvitation(tokenHash, {
            queryable: client,
            forUpdate: true,
          })
          const status = invitationStatus(invitation, timestamp)
          if (status !== 'valid') return Object.freeze({ status })
          const createdAt = validDate(invitation.created_at)
          if (!createdAt) throw new Error('Admin invitation creation time is invalid.')
          const acceptedAt = timestamp < createdAt ? createdAt : timestamp

          const email = normalizeEmail(invitation.email)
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
            role: 'admin',
            status: 'active',
          }, { queryable: client })
          if (!user?.id) throw new Error('Invited Admin account was not created.')

          const verifiedUser = await repository.setEmailVerifiedAt(user.id, acceptedAt, {
            queryable: client,
          })
          if (!verifiedUser) throw new Error('Invited Admin email verification was not recorded.')

          const acceptedInvitation = await repository.acceptAdminInvitation(
            invitation.id,
            user.id,
            acceptedAt,
            { queryable: client },
          )
          if (!acceptedInvitation) throw new Error('Admin invitation could not be accepted.')

          await auditService.record({
            eventType: 'invitation_accepted',
            userId: user.id,
            success: true,
            metadata: { role: 'admin', authMethod: 'invitation_token' },
          }, { queryable: client })

          return Object.freeze({
            status: 'accepted',
            user: Object.freeze({
              id: String(user.id),
              email,
              name: `${invitation.first_name} ${invitation.last_name}`.trim(),
              role: 'ADMIN',
              emailVerifiedAt: verifiedUser.email_verified_at ?? timestamp,
            }),
          })
        })
      } catch (error) {
        if (isDuplicateEmailError(error)) return Object.freeze({ status: 'account_exists' })
        throw error
      }
    },
  })
}

export default createAdminInvitationAcceptanceService
