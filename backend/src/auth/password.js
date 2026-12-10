import argon2 from 'argon2'
import { isCommonPassword } from './commonPasswords.js'

// OWASP's minimum recommended Argon2id profile: 19 MiB memory, two iterations,
// and one lane. node-argon2 generates a unique cryptographic salt and stores
// the parameters and salt in its encoded hash string.
export const ARGON2_OPTIONS = Object.freeze({
  type: argon2.argon2id,
  memoryCost: 19_456,
  timeCost: 2,
  parallelism: 1,
  hashLength: 32,
})

const MAX_PASSWORD_LENGTH = 128

export class PasswordPolicyError extends Error {
  constructor(errors) {
    super('Password does not meet the required policy.')
    this.name = 'PasswordPolicyError'
    this.status = 400
    this.validationErrors = errors
  }
}

/** Return a list of policy violations; an empty list means the password passes. */
export function validatePassword(password) {
  const errors = []

  if (typeof password !== 'string') {
    return ['Password must be a string.']
  }

  const passwordLength = Array.from(password).length
  if (passwordLength < 8) errors.push('Use at least 8 characters.')
  if (passwordLength > MAX_PASSWORD_LENGTH) errors.push('Use no more than 128 characters.')
  if (!/[A-Z]/.test(password)) errors.push('Include at least one uppercase letter.')
  if (!/[a-z]/.test(password)) errors.push('Include at least one lowercase letter.')
  if (!/[0-9]/.test(password)) errors.push('Include at least one number.')
  if (!/[^A-Za-z0-9]/.test(password)) errors.push('Include at least one special character.')
  if (isCommonPassword(password)) errors.push('Choose a less common password.')

  return errors
}

/** Hash a policy-compliant password with Argon2id and a unique random salt. */
export async function hashPassword(password) {
  const errors = validatePassword(password)
  if (errors.length) throw new PasswordPolicyError(errors)

  return argon2.hash(password, ARGON2_OPTIONS)
}

/** Verify an encoded Argon2id hash. Malformed hashes fail closed without leaking details. */
export async function verifyPassword(password, hash) {
  if (typeof password !== 'string' || typeof hash !== 'string' || !hash) return false

  try {
    return await argon2.verify(hash, password, { type: argon2.argon2id })
  } catch {
    return false
  }
}
