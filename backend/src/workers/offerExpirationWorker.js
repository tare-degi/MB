import { withTransaction } from '../db/transaction.js'

const DEFAULT_INTERVAL_MS = 60_000
const BATCH_LIMIT = 100

/**
 * Parse and validate an expiration worker interval in milliseconds.
 * Rejects non-positive, non-integer, or unsafe numeric values.
 */
export function resolveExpirationIntervalMs(
  explicitIntervalMs,
  env = process.env,
) {
  if (explicitIntervalMs !== undefined) {
    if (!Number.isSafeInteger(explicitIntervalMs) || explicitIntervalMs <= 0) {
      throw new TypeError('intervalMs must be a positive safe integer.')
    }
    return explicitIntervalMs
  }

  const raw = env?.OFFER_EXPIRATION_INTERVAL_MS
  if (raw === undefined || raw === '') {
    return DEFAULT_INTERVAL_MS
  }
  if (typeof raw !== 'string' || !/^[1-9]\d*$/.test(raw.trim())) {
    throw new TypeError('OFFER_EXPIRATION_INTERVAL_MS must be a positive integer.')
  }
  const parsed = Number(raw.trim())
  if (!Number.isSafeInteger(parsed) || parsed <= 0) {
    throw new TypeError('OFFER_EXPIRATION_INTERVAL_MS must be a positive integer.')
  }
  return parsed
}

/**
 * Background worker that atomically expires eligible Appointment Offers
 * (`draft` or `published` with `expires_at <= now()`) in bounded batches
 * using `FOR UPDATE SKIP LOCKED` and per-offer `SAVEPOINT` isolation.
 */
export function createOfferExpirationWorker({
  pool,
  auditService,
  intervalMs,
  env = process.env,
  logger = console,
} = {}) {
  if (!pool || typeof pool.connect !== 'function') {
    throw new TypeError('A PostgreSQL pool with connect() is required.')
  }
  if (!auditService || typeof auditService.record !== 'function') {
    throw new TypeError('An audit service with record() is required.')
  }

  const effectiveIntervalMs = resolveExpirationIntervalMs(intervalMs, env)
  let running = false
  let timer = null

  async function expireBatch() {
    return withTransaction(pool, async client => {
      const { rows: offers } = await client.query(`
        SELECT id::text AS id,
               doctor_id::text AS doctor_id,
               patient_id::text AS patient_id,
               status
          FROM appointment_offers
         WHERE status IN ('draft', 'published')
           AND expires_at IS NOT NULL
           AND expires_at <= now()
         ORDER BY expires_at ASC, id ASC
         LIMIT $1
           FOR UPDATE SKIP LOCKED
      `, [BATCH_LIMIT])

      let expiredCount = 0
      let failedCount = 0

      for (const offer of offers) {
        await client.query('SAVEPOINT expire_offer')
        try {
          await client.query(`
            UPDATE appointment_offers
               SET status = 'expired',
                   expired_at = now(),
                   updated_at = now()
             WHERE id = $1
          `, [offer.id])

          await client.query(`
            UPDATE appointment_offer_slots
               SET status = 'withdrawn',
                   withdrawn_at = now(),
                   updated_at = now()
             WHERE offer_id = $1
               AND status = 'available'
          `, [offer.id])

          await auditService.record({
            eventType: 'offer_expired',
            userId: null,
            success: true,
            metadata: {
              offerId: offer.id,
              doctorId: offer.doctor_id,
              patientId: offer.patient_id,
              previousStatus: offer.status,
              newStatus: 'expired',
            },
          }, { queryable: client })

          await client.query('RELEASE SAVEPOINT expire_offer')
          expiredCount += 1
        } catch (error) {
          await client.query('ROLLBACK TO SAVEPOINT expire_offer')
          await client.query('RELEASE SAVEPOINT expire_offer')
          failedCount += 1
          logger?.error?.(`[OfferExpiration] failed for offer ${offer.id}:`, error?.message ?? 'unknown error')
        }
      }

      return { skipped: false, expiredCount, failedCount }
    })
  }

  async function runOnce() {
    if (running) {
      return { skipped: true, expiredCount: 0, failedCount: 0 }
    }
    running = true
    try {
      return await expireBatch()
    } finally {
      running = false
    }
  }

  async function tick() {
    try {
      await runOnce()
    } catch (error) {
      logger?.error?.('[OfferExpiration] batch error:', error?.message ?? 'unknown error')
    }
  }

  return Object.freeze({
    intervalMs: effectiveIntervalMs,
    runOnce,
    start() {
      if (timer !== null) return
      timer = setInterval(() => {
        void tick()
      }, effectiveIntervalMs)
      if (typeof timer.unref === 'function') {
        timer.unref()
      }
      void tick()
    },
    stop() {
      if (timer !== null) {
        clearInterval(timer)
        timer = null
      }
    },
  })
}

export default createOfferExpirationWorker
