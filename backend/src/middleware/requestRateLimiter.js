import { createHash } from 'node:crypto'

const DEFAULT_MAX_BUCKETS = 10_000

function digest(value) {
  return createHash('sha256').update(value).digest('hex')
}

function normalizeEmailKey(value) {
  if (typeof value !== 'string' || value.length > 254 || /[\r\n\0]/.test(value)) return null
  const normalized = value.replace(/^ +| +$/g, '').toLowerCase()
  return normalized && /^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(normalized)
    ? digest(normalized)
    : null
}

/** A bounded, process-local fixed-window limiter. Keys are hashed before storage. */
export function createRequestRateLimiter({
  windowMs,
  ipLimit,
  emailLimit = null,
  now = Date.now,
  maxBuckets = DEFAULT_MAX_BUCKETS,
} = {}) {
  if (!Number.isSafeInteger(windowMs) || windowMs < 1
      || !Number.isSafeInteger(ipLimit) || ipLimit < 1
      || (emailLimit !== null && (!Number.isSafeInteger(emailLimit) || emailLimit < 1))
      || typeof now !== 'function'
      || !Number.isSafeInteger(maxBuckets) || maxBuckets < 1) {
    throw new TypeError('Rate limiter configuration is invalid.')
  }

  const buckets = new Map()
  let requestCount = 0

  function pruneExpired(timestamp) {
    for (const [key, bucket] of buckets) {
      if (bucket.resetAt <= timestamp) buckets.delete(key)
    }
  }

  function consume(key, limit, timestamp) {
    let bucket = buckets.get(key)
    if (!bucket || bucket.resetAt <= timestamp) {
      if (buckets.size >= maxBuckets) {
        pruneExpired(timestamp)
        if (buckets.size >= maxBuckets) buckets.delete(buckets.keys().next().value)
      }
      bucket = { count: 0, resetAt: timestamp + windowMs }
      buckets.set(key, bucket)
    }
    if (bucket.count >= limit) return { allowed: false, retryAfterMs: bucket.resetAt - timestamp }
    bucket.count += 1
    return { allowed: true, retryAfterMs: 0 }
  }

  return function requestRateLimiter(req, res, next) {
    const timestamp = now()
    if (!Number.isFinite(timestamp)) return next(new TypeError('Rate limiter clock returned an invalid time.'))
    requestCount += 1
    if (requestCount % 128 === 0) pruneExpired(timestamp)

    const ip = typeof req.ip === 'string' && req.ip ? req.ip : req.socket?.remoteAddress || 'unknown'
    const checks = [consume(`ip:${digest(ip)}`, ipLimit, timestamp)]
    const emailHash = normalizeEmailKey(req.body?.email)
    if (emailLimit !== null && emailHash) checks.push(consume(`email:${emailHash}`, emailLimit, timestamp))

    const rejected = checks.filter((check) => !check.allowed)
    if (rejected.length) {
      const retryAfterSeconds = Math.max(1, Math.ceil(Math.max(...rejected.map((entry) => entry.retryAfterMs)) / 1000))
      res.set('Retry-After', String(retryAfterSeconds))
      return res.status(429).json({ error: 'Too many requests. Please try again later.' })
    }
    return next()
  }
}

export const PATIENT_AUTH_RATE_LIMIT_POLICIES = Object.freeze({
  registration: Object.freeze({ windowMs: 60 * 60 * 1000, ipLimit: 10, emailLimit: 3 }),
  login: Object.freeze({ windowMs: 15 * 60 * 1000, ipLimit: 30, emailLimit: 10 }),
  verification: Object.freeze({ windowMs: 15 * 60 * 1000, ipLimit: 60, emailLimit: 10 }),
  resend: Object.freeze({ windowMs: 60 * 60 * 1000, ipLimit: 20, emailLimit: 3 }),
  resendCooldown: Object.freeze({ windowMs: 60 * 1000, ipLimit: 10, emailLimit: 1 }),
  passwordResetRequest: Object.freeze({ windowMs: 15 * 60 * 1000, ipLimit: 10, emailLimit: 3 }),
  passwordResetCompletion: Object.freeze({ windowMs: 15 * 60 * 1000, ipLimit: 20, emailLimit: null }),
})

export function createPatientAuthRateLimiters({ now = Date.now, policies = {} } = {}) {
  const limiters = Object.fromEntries(Object.entries(PATIENT_AUTH_RATE_LIMIT_POLICIES).map(([name, defaults]) => [
    name,
    createRequestRateLimiter({ ...defaults, ...policies[name], now }),
  ]))
  return Object.freeze(limiters)
}

export const ADMIN_AUTH_RATE_LIMIT_POLICIES = Object.freeze({
  login: Object.freeze({ windowMs: 15 * 60 * 1000, ipLimit: 10, emailLimit: 5 }),
  twoFactor: Object.freeze({ windowMs: 15 * 60 * 1000, ipLimit: 30, emailLimit: null }),
  resend: Object.freeze({ windowMs: 60 * 60 * 1000, ipLimit: 10, emailLimit: 3 }),
  resendCooldown: Object.freeze({ windowMs: 60 * 1000, ipLimit: 5, emailLimit: 1 }),
})

export function createAdminAuthRateLimiters({ now = Date.now, policies = {} } = {}) {
  const limiters = Object.fromEntries(Object.entries(ADMIN_AUTH_RATE_LIMIT_POLICIES).map(([name, defaults]) => [
    name,
    createRequestRateLimiter({ ...defaults, ...policies[name], now }),
  ]))
  return Object.freeze(limiters)
}

export const DOCTOR_AUTH_RATE_POLICIES = Object.freeze({
  login: Object.freeze({ windowMs: 15 * 60 * 1000, ipLimit: 10, emailLimit: 5 }),
})

export function createDoctorAuthRateLimiters({ now = Date.now, policies = {} } = {}) {
  const limiters = Object.fromEntries(Object.entries(DOCTOR_AUTH_RATE_POLICIES).map(([name, defaults]) => [
    name,
    createRequestRateLimiter({ ...defaults, ...policies[name], now }),
  ]))
  return Object.freeze(limiters)
}

// A Doctor edits and resubmits their professional profile by hand, so the
// window is generous while still bounding how often the write path can run.
export const DOCTOR_DATA_RATE_POLICIES = Object.freeze({
  profileSubmission: Object.freeze({ windowMs: 15 * 60 * 1000, ipLimit: 20, emailLimit: null }),
  photoUpload: Object.freeze({ windowMs: 15 * 60 * 1000, ipLimit: 12, emailLimit: null }),
  photoRemoval: Object.freeze({ windowMs: 15 * 60 * 1000, ipLimit: 20, emailLimit: null }),
})

export function createDoctorDataRateLimiters({ now = Date.now, policies = {} } = {}) {
  const limiters = Object.fromEntries(Object.entries(DOCTOR_DATA_RATE_POLICIES).map(([name, defaults]) => [
    name,
    createRequestRateLimiter({ ...defaults, ...policies[name], now }),
  ]))
  return Object.freeze(limiters)
}

// Qualification workflow rate-limit policies (foundation only; no routes activate these yet).
// Windows are conservative for write actions and slightly broader for authenticated reads.
export const DOCTOR_QUALIFICATION_RATE_POLICIES = Object.freeze({
  draftSave: Object.freeze({ windowMs: 15 * 60 * 1000, ipLimit: 30, emailLimit: null }),
  submission: Object.freeze({ windowMs: 15 * 60 * 1000, ipLimit: 10, emailLimit: null }),
  documentUpload: Object.freeze({ windowMs: 15 * 60 * 1000, ipLimit: 12, emailLimit: null }),
  documentDownload: Object.freeze({ windowMs: 15 * 60 * 1000, ipLimit: 60, emailLimit: null }),
  adminReview: Object.freeze({ windowMs: 15 * 60 * 1000, ipLimit: 30, emailLimit: null }),
})

export function createDoctorQualificationRateLimiters({ now = Date.now, policies = {} } = {}) {
  const limiters = Object.fromEntries(Object.entries(DOCTOR_QUALIFICATION_RATE_POLICIES).map(([name, defaults]) => [
    name,
    createRequestRateLimiter({ ...defaults, ...policies[name], now }),
  ]))
  return Object.freeze(limiters)
}
