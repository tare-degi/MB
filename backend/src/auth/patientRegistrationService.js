import { hashPassword, validatePassword, PasswordPolicyError } from './password.js'
import { generateOtp, createOtpDigest, verifyOtpDigest, getOtpLength, loadOtpKeyring } from './otp.js'
import { isExpired, truncateExpiryToWholeSeconds } from './secureTokens.js'
import { withTransaction } from '../db/transaction.js'
import { buildVerificationEmail } from './verificationEmail.js'

const DEFAULT_VERIFICATION_TTL_MS = 15 * 60 * 1000
const DEFAULT_MAX_VERIFICATION_ATTEMPTS = 5
const MAX_EMAIL_LENGTH = 254
const MAX_FULL_NAME_LENGTH = 200
const MAX_PHONE_LENGTH = 40
const MAX_ADDRESS_LENGTH = 1_000
const GENERIC_REGISTRATION_RESPONSE = Object.freeze({
  message: 'If this address can be registered, Carepoint will send verification instructions.',
})

export class RegistrationInputError extends Error {
  constructor(message) {
    super(message)
    this.name = 'RegistrationInputError'
    this.status = 400
  }
}

export class VerificationEmailDeliveryError extends Error {
  constructor(message = 'Verification email could not be sent.', { reason } = {}) {
    super(message)
    this.name = 'VerificationEmailDeliveryError'
    this.status = 503
    this.reason = reason
  }
}

function verifySmtpSubmission(result, recipient) {
  if (!result || typeof result !== 'object') return
  const normalizedRecipient = typeof recipient === 'string' ? recipient.trim().toLowerCase() : ''
  if (!normalizedRecipient) return

  if (Array.isArray(result.rejected) && result.rejected.length > 0) {
    const isRejected = result.rejected.some((item) => {
      const address = typeof item === 'string' ? item : item?.address
      return typeof address === 'string' && address.trim().toLowerCase() === normalizedRecipient
    })
    if (isRejected) {
      throw new VerificationEmailDeliveryError('Verification email was rejected by the SMTP server.', { reason: 'smtp_rejected_recipient' })
    }
  }

  if (Array.isArray(result.accepted)) {
    const isAccepted = result.accepted.some((item) => {
      const address = typeof item === 'string' ? item : item?.address
      return typeof address === 'string' && address.trim().toLowerCase() === normalizedRecipient
    })
    if (!isAccepted) {
      throw new VerificationEmailDeliveryError('Verification email recipient was not accepted by the SMTP server.', { reason: 'smtp_not_accepted' })
    }
  }
}

function normalizeEmail(email) {
  if (typeof email !== 'string' || email.includes('\0') || /[\r\n]/.test(email)) {
    throw new RegistrationInputError('Enter a valid email address.')
  }
  // Match lower(btrim(email)): PostgreSQL's default btrim removes ASCII spaces.
  const normalized = email.replace(/^ +| +$/g, '').toLowerCase()
  if (normalized.length > MAX_EMAIL_LENGTH || !/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(normalized)) {
    throw new RegistrationInputError('Enter a valid email address.')
  }
  return normalized
}

function splitFullName(fullName) {
  if (typeof fullName !== 'string' || fullName.length > MAX_FULL_NAME_LENGTH || /[\r\n\0]/.test(fullName)) {
    throw new RegistrationInputError('Enter your first and last name.')
  }
  const words = fullName.trim().split(/\s+/u).filter(Boolean)
  if (words.length < 2) throw new RegistrationInputError('Enter your first and last name.')
  return { firstName: words[0], lastName: words.slice(1).join(' ') }
}

function validateOptionalText(value, field, maxLength) {
  if (value === undefined || value === null || value === '') return null
  if (typeof value !== 'string' || value.length > maxLength || /[\0]/.test(value)) {
    throw new RegistrationInputError(`${field} is invalid.`)
  }
  return value.trim() || null
}

function validateDateOfBirth(value, now) {
  if (value === undefined || value === null || value === '') return null
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    throw new RegistrationInputError('Date of birth must use YYYY-MM-DD format.')
  }
  const parsed = new Date(`${value}T00:00:00.000Z`)
  if (!Number.isFinite(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== value
      || parsed.getTime() > Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate())) {
    throw new RegistrationInputError('Date of birth is invalid.')
  }
  return value
}

function validateGender(value) {
  if (value === undefined || value === null || value === '') return null
  if (value !== 'male' && value !== 'female') {
    throw new RegistrationInputError('Gender is invalid.')
  }
  return value
}

function safeDate(value) {
  const date = value instanceof Date ? value : new Date(value)
  return Number.isFinite(date.getTime()) ? date : null
}

function validOtp(code, length) {
  return typeof code === 'string' && new RegExp(`^\\d{${length}}$`).test(code)
}

/** Patient-only registration and email verification; all persistence is injected. */
export function createPatientRegistrationService({
  pool,
  repository,
  emailSender,
  auditService,
  otpKeyring = loadOtpKeyring(),
  otpLength = getOtpLength(),
  verificationTtlMs = DEFAULT_VERIFICATION_TTL_MS,
  maxVerificationAttempts = DEFAULT_MAX_VERIFICATION_ATTEMPTS,
  passwordHasher = hashPassword,
  now = () => new Date(),
} = {}) {
  if (!pool || typeof pool.connect !== 'function') throw new TypeError('An injected PostgreSQL pool is required.')
  const requiredRepositoryMethods = [
    'findUserByEmail', 'insertUser', 'insertPatientProfile', 'insertVerificationCode',
    'findVerificationCodes', 'incrementVerificationCodeAttempts', 'consumeVerificationCode',
    'setEmailVerifiedAt',
  ]
  if (!repository || requiredRepositoryMethods.some((method) => typeof repository[method] !== 'function')) {
    throw new TypeError('An authentication repository with patient verification methods is required.')
  }
  if (!emailSender || typeof emailSender.sendEmail !== 'function') {
    throw new TypeError('An email sender with sendEmail() is required.')
  }
  if (!auditService || typeof auditService.record !== 'function') {
    throw new TypeError('An audit service with record() is required.')
  }
  if (!Number.isInteger(otpLength) || otpLength < 6 || otpLength > 10) {
    throw new TypeError('OTP length must be an integer from 6 through 10.')
  }
  if (!Number.isSafeInteger(verificationTtlMs) || verificationTtlMs < 1) {
    throw new TypeError('Verification-code lifetime must be a positive integer in milliseconds.')
  }
  if (!Number.isInteger(maxVerificationAttempts) || maxVerificationAttempts < 1) {
    throw new TypeError('Maximum verification attempts must be a positive integer.')
  }
  if (typeof passwordHasher !== 'function' || typeof now !== 'function') {
    throw new TypeError('Password hasher and clock must be functions.')
  }

  async function recordAudit(event, client) {
    return auditService.record(event, { queryable: client })
  }

  const methods = {
    async registerPatient(input = {}) {
      const email = normalizeEmail(input.email)
      const { firstName, lastName } = splitFullName(input.fullName)
      const timestamp = now()
      if (!(timestamp instanceof Date) || !Number.isFinite(timestamp.getTime())) {
        throw new TypeError('Registration clock returned an invalid date.')
      }
      const phone = validateOptionalText(input.phone, 'Phone', MAX_PHONE_LENGTH)
      const address = validateOptionalText(input.address, 'Address', MAX_ADDRESS_LENGTH)
      const dateOfBirth = validateDateOfBirth(input.dateOfBirth, timestamp)
      const gender = validateGender(input.gender)
      const passwordErrors = validatePassword(input.password)
      if (passwordErrors.length) throw new PasswordPolicyError(passwordErrors)

      // Hash before checking for duplicates so the common path does comparable
      // password work without revealing email existence through timing.
      const passwordHash = await passwordHasher(input.password)
      let registration
      try {
        registration = await withTransaction(pool, async (client) => {
          const existing = await repository.findUserByEmail(email, { queryable: client, forUpdate: true })
          if (existing) {
            await recordAudit({
              eventType: 'registration_failed', userId: existing.id, success: false,
            }, client)
            return { duplicate: true }
          }

          const user = await repository.insertUser({
            email,
            passwordHash,
            firstName,
            lastName,
            phone,
            role: 'patient',
            status: 'active',
          }, { queryable: client })
          await repository.insertPatientProfile({
            userId: user.id,
            dateOfBirth,
            gender,
            address,
          }, { queryable: client })

          const code = generateOtp({ digits: otpLength })
          const expiresAt = truncateExpiryToWholeSeconds(new Date(timestamp.getTime() + verificationTtlMs))
          const keyVersion = otpKeyring.currentVersion
          const codeHmac = createOtpDigest({
            keyVersion,
            userId: user.id,
            purpose: 'email_verification',
            channel: 'email',
            destination: email,
            expiresAt,
            otp: code,
          }, otpKeyring, { otpLength })
          await repository.insertVerificationCode({
            userId: user.id,
            purpose: 'email_verification',
            channel: 'email',
            destination: email,
            codeHmac,
            hmacKeyVersion: keyVersion,
            expiresAt,
          }, { queryable: client })

          await recordAudit({
            eventType: 'registration_succeeded',
            userId: user.id,
            success: true,
            metadata: { role: 'patient', channel: 'email' },
          }, client)
          return { duplicate: false, userId: user.id, email, firstName, code }
        })
      } catch (error) {
        // A concurrent insert can win after the in-transaction lookup. Do not
        // reveal that race (or a duplicate phone) through the public response.
        if (error?.code === '23505') return GENERIC_REGISTRATION_RESPONSE
        throw error
      }

      if (registration.duplicate) return GENERIC_REGISTRATION_RESPONSE

      try {
        const message = buildVerificationEmail({
          firstName: registration.firstName,
          code: registration.code,
          expiresInMinutes: Math.ceil(verificationTtlMs / 60_000),
        })
        const deliveryResult = await emailSender.sendEmail({
          to: registration.email,
          ...message,
        })
        verifySmtpSubmission(deliveryResult, registration.email)
        console.log('patient_verification_email_delivery_ok', {
          event: 'patient_verification_email_delivery_ok',
        })
      } catch (error) {
        // Do not expose provider errors or OTP content. Registration has already
        // committed; the public response remains generic to prevent enumeration.
        // Static event only: never log the recipient, OTP, provider response,
        // SMTP credentials, or message content.
        console.error('patient_verification_email_delivery_failed', {
          event: 'patient_verification_email_delivery_failed',
        })
        throw (error instanceof VerificationEmailDeliveryError ? error : new VerificationEmailDeliveryError())
      }

      return GENERIC_REGISTRATION_RESPONSE
    },

    async resendVerification({ email: rawEmail } = {}) {
      const email = normalizeEmail(rawEmail)
      const timestamp = now()
      if (!(timestamp instanceof Date) || !Number.isFinite(timestamp.getTime())) {
        throw new TypeError('Verification clock returned an invalid date.')
      }

      const resend = await withTransaction(pool, async (client) => {
        const user = await repository.findUserByEmail(email, { queryable: client, forUpdate: true })
        if (!user || !['patient', 'doctor'].includes(user.role) || user.status !== 'active' || user.email_verified_at) {
          return { shouldSend: false }
        }

        const records = await repository.findVerificationCodes({
          userId: user.id,
          purpose: 'email_verification',
          destination: email,
        }, { queryable: client, forUpdate: true })
        for (const record of records) {
          if (record.consumed_at === null) {
            const consumed = await repository.consumeVerificationCode(record.id, timestamp, { queryable: client })
            if (!consumed) throw new Error('Unable to invalidate a previous verification code.')
          }
        }

        const code = generateOtp({ digits: otpLength })
        const expiresAt = truncateExpiryToWholeSeconds(new Date(timestamp.getTime() + verificationTtlMs))
        const keyVersion = otpKeyring.currentVersion
        const codeHmac = createOtpDigest({
          keyVersion,
          userId: user.id,
          purpose: 'email_verification',
          channel: 'email',
          destination: email,
          expiresAt,
          otp: code,
        }, otpKeyring, { otpLength })
        await repository.insertVerificationCode({
          userId: user.id,
          purpose: 'email_verification',
          channel: 'email',
          destination: email,
          codeHmac,
          hmacKeyVersion: keyVersion,
          expiresAt,
        }, { queryable: client })
        await recordAudit({
          eventType: 'email_verification_resent',
          userId: user.id,
          success: true,
          metadata: { role: 'patient', channel: 'email' },
        }, client)
        return { shouldSend: true, email, firstName: user.first_name, code }
      })

      if (!resend.shouldSend) {
        console.error('patient_verification_resend_not_eligible', {
          event: 'patient_verification_resend_not_eligible',
        })
        return GENERIC_REGISTRATION_RESPONSE
      }
      try {
        const deliveryResult = await emailSender.sendEmail({
          to: resend.email,
          ...buildVerificationEmail({
            firstName: resend.firstName,
            code: resend.code,
            expiresInMinutes: Math.ceil(verificationTtlMs / 60_000),
          }),
        })
        verifySmtpSubmission(deliveryResult, resend.email)
        console.log('patient_verification_email_delivery_ok', {
          event: 'patient_verification_email_delivery_ok',
        })
      } catch (error) {
        // Static event only: never log the recipient, OTP, provider response,
        // SMTP credentials, or message content.
        console.error('patient_verification_email_delivery_failed', {
          event: 'patient_verification_email_delivery_failed',
        })
        throw (error instanceof VerificationEmailDeliveryError ? error : new VerificationEmailDeliveryError())
      }
      return GENERIC_REGISTRATION_RESPONSE
    },

    async verifyEmailResult({ email: rawEmail, code } = {}) {
      const email = normalizeEmail(rawEmail)
      const timestamp = now()
      if (!(timestamp instanceof Date) || !Number.isFinite(timestamp.getTime())) {
        throw new TypeError('Verification clock returned an invalid date.')
      }
      if (typeof code !== 'string' || code.length > 10) return Object.freeze({ status: 'invalid' })

      return withTransaction(pool, async (client) => {
        const user = await repository.findUserByEmail(email, { queryable: client, forUpdate: true })
        if (!user || !['patient', 'doctor'].includes(user.role) || user.status !== 'active') {
          await recordAudit({
            eventType: 'email_verification_failed', userId: user?.id ?? null, success: false,
          }, client)
          return Object.freeze({ status: 'invalid' })
        }
        if (user.email_verified_at) {
          await recordAudit({
            eventType: 'email_verification_failed', userId: user.id, success: false,
          }, client)
          return Object.freeze({ status: 'already_verified' })
        }

        const records = await repository.findVerificationCodes({
          userId: user.id,
          purpose: 'email_verification',
          destination: email,
        }, { queryable: client, forUpdate: true })
        const record = records[0]
        const expiresAt = record ? safeDate(record.expires_at) : null
        if (record && Number.isInteger(record.attempts) && record.attempts >= maxVerificationAttempts) {
          await recordAudit({
            eventType: 'email_verification_failed', userId: user.id, success: false,
          }, client)
          return Object.freeze({ status: 'attempt_limit' })
        }
        if (record && record.consumed_at !== null) {
          await recordAudit({
            eventType: 'email_verification_failed', userId: user.id, success: false,
          }, client)
          return Object.freeze({ status: 'invalid' })
        }
        if (record && expiresAt && isExpired(expiresAt, timestamp)) {
          await recordAudit({
            eventType: 'email_verification_failed', userId: user.id, success: false,
          }, client)
          return Object.freeze({ status: 'expired' })
        }
        const available = record
          && record.channel === 'email'
          && record.purpose === 'email_verification'
          && record.challenge_hash === null
          && record.consumed_at === null
          && Number.isInteger(record.attempts)
          && record.attempts < maxVerificationAttempts
          && expiresAt
          && !isExpired(expiresAt, timestamp)

        if (!available) {
          await recordAudit({
            eventType: 'email_verification_failed', userId: user.id, success: false,
          }, client)
          return Object.freeze({ status: 'invalid' })
        }

        const otpMatches = validOtp(code, otpLength) && verifyOtpDigest({
          keyVersion: record.hmac_key_version,
          userId: user.id,
          purpose: record.purpose,
          channel: record.channel,
          destination: record.destination,
          expiresAt,
          otp: code,
        }, record.code_hmac, otpKeyring, { otpLength })

        if (!otpMatches) {
          await repository.incrementVerificationCodeAttempts(record.id, { queryable: client })
          await recordAudit({
            eventType: 'email_verification_failed', userId: user.id, success: false,
          }, client)
          return Object.freeze({
            status: record.attempts + 1 >= maxVerificationAttempts ? 'attempt_limit' : 'invalid',
          })
        }

        const consumed = await repository.consumeVerificationCode(record.id, timestamp, { queryable: client })
        if (!consumed) {
          await recordAudit({
            eventType: 'email_verification_failed', userId: user.id, success: false,
          }, client)
          return Object.freeze({ status: 'invalid' })
        }
        const verified = await repository.setEmailVerifiedAt(user.id, timestamp, { queryable: client })
        if (!verified) throw new Error('Email verification account update failed.')

        await recordAudit({
          eventType: 'email_verification_succeeded', userId: user.id, success: true,
          metadata: { role: 'patient', channel: 'email' },
        }, client)
        return Object.freeze({ status: 'verified' })
      })
    },

    async verifyEmail(input) {
      const result = await methods.verifyEmailResult(input)
      return result.status === 'verified'
    },
  }

  return Object.freeze(methods)
}
