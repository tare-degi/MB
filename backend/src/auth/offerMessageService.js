const MAX_BODY_LENGTH = 2000
const DEFAULT_LIMIT = 50
const MAX_LIMIT = 100

export class OfferMessageError extends Error {
  constructor(message, status, code = 'offer_message_error') {
    super(message)
    this.name = 'OfferMessageError'
    this.status = status
    this.code = code
  }
}

function normalizePositiveId(value, label) {
  if (typeof value === 'number' && Number.isSafeInteger(value) && value > 0) {
    return String(value)
  }
  if (typeof value === 'string' && /^\d+$/.test(value.trim()) && BigInt(value.trim()) > 0n) {
    return value.trim()
  }
  throw new OfferMessageError(`${label} is invalid.`, 400, 'invalid_id')
}

function encodeCursor(createdAt, id) {
  const iso = createdAt instanceof Date ? createdAt.toISOString() : String(createdAt)
  return Buffer.from(JSON.stringify({ createdAt: iso, id: String(id) }), 'utf8').toString('base64url')
}

function decodeCursor(cursorParam) {
  if (cursorParam === undefined || cursorParam === null || cursorParam === '') return null
  if (typeof cursorParam !== 'string' || cursorParam.length > 256) {
    throw new OfferMessageError('Pagination cursor is invalid.', 400, 'invalid_cursor')
  }
  try {
    const parsed = JSON.parse(Buffer.from(cursorParam, 'base64url').toString('utf8'))
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) {
      throw new Error('bad cursor shape')
    }
    const ms = Date.parse(parsed.createdAt)
    if (!Number.isFinite(ms) || typeof parsed.id !== 'string' || !/^\d+$/.test(parsed.id) || BigInt(parsed.id) < 1n) {
      throw new Error('bad cursor fields')
    }
    return { createdAt: new Date(ms).toISOString(), id: parsed.id }
  } catch {
    throw new OfferMessageError('Pagination cursor is invalid.', 400, 'invalid_cursor')
  }
}

function normalizeLimit(limitParam) {
  if (limitParam === undefined || limitParam === null || limitParam === '') return DEFAULT_LIMIT
  const parsed = typeof limitParam === 'number' ? limitParam : Number.parseInt(String(limitParam), 10)
  if (!Number.isInteger(parsed) || parsed < 1 || parsed > MAX_LIMIT) {
    throw new OfferMessageError(`Limit must be an integer between 1 and ${MAX_LIMIT}.`, 400, 'invalid_limit')
  }
  return parsed
}

/** Stage 4 Secure Private Messaging service for Appointment Offers. */
export function createOfferMessageService({ repository, crypto } = {}) {
  if (!repository
    || typeof repository.listMessages !== 'function'
    || typeof repository.sendMessage !== 'function') {
    throw new TypeError('An offer message repository is required.')
  }
  if (!crypto
    || typeof crypto.encrypt !== 'function'
    || typeof crypto.decrypt !== 'function') {
    throw new TypeError('An offer message crypto provider is required.')
  }

  return Object.freeze({
    async listMessages({ offerId, userId, limit, cursor } = {}) {
      const normalizedOfferId = normalizePositiveId(offerId, 'Offer ID')
      const normalizedUserId = normalizePositiveId(userId, 'User ID')
      const normalizedLimit = normalizeLimit(limit)
      const decodedCursor = decodeCursor(cursor)

      const outcome = await repository.listMessages({
        offerId: normalizedOfferId,
        userId: normalizedUserId,
        limit: normalizedLimit,
        cursor: decodedCursor,
      })

      if (outcome.status === 'offer_not_found') {
        throw new OfferMessageError('Offer not found.', 404, 'offer_not_found')
      }
      if (outcome.status === 'draft_blocked') {
        throw new OfferMessageError('Messaging is not available for draft offers.', 409, 'offer_draft')
      }

      const messages = outcome.rows.map(row => {
        let body
        try {
          body = crypto.decrypt({
            ciphertext: row.ciphertext,
            iv: row.iv,
            authTag: row.auth_tag,
            keyVersion: Number(row.key_version),
            offerId: normalizedOfferId,
            senderUserId: row.sender_user_id,
          })
        } catch {
          throw new OfferMessageError('Message could not be decrypted.', 500, 'decryption_failed')
        }
        return {
          id: row.id,
          conversationId: row.conversation_id,
          senderUserId: row.sender_user_id,
          senderRole: row.sender_role,
          body,
          createdAt: row.created_at,
        }
      })

      const lastRow = outcome.rows[outcome.rows.length - 1]
      const nextCursor = outcome.hasMore && lastRow
        ? encodeCursor(lastRow.created_at, lastRow.id)
        : null

      return {
        offerId: outcome.offerId,
        conversationId: outcome.conversationId,
        messages,
        nextCursor,
        hasMore: outcome.hasMore,
      }
    },

    async sendMessage({ offerId, senderUserId, body } = {}) {
      const normalizedOfferId = normalizePositiveId(offerId, 'Offer ID')
      const normalizedSenderId = normalizePositiveId(senderUserId, 'Sender User ID')

      if (typeof body !== 'string') {
        throw new OfferMessageError('Message body must be a string.', 400, 'invalid_body')
      }
      const trimmedBody = body.trim()
      if (!trimmedBody) {
        throw new OfferMessageError('Message body must not be empty.', 400, 'empty_body')
      }
      if (trimmedBody.length > MAX_BODY_LENGTH) {
        throw new OfferMessageError(
          `Message body must not exceed ${MAX_BODY_LENGTH} characters.`,
          400,
          'body_too_long'
        )
      }

      const encrypted = crypto.encrypt(trimmedBody, {
        offerId: normalizedOfferId,
        senderUserId: normalizedSenderId,
      })

      const outcome = await repository.sendMessage({
        offerId: normalizedOfferId,
        senderUserId: normalizedSenderId,
        encrypted,
      })

      if (outcome.status === 'offer_not_found') {
        throw new OfferMessageError('Offer not found.', 404, 'offer_not_found')
      }
      if (outcome.status === 'draft_blocked') {
        throw new OfferMessageError('Messaging is not available for draft offers.', 409, 'offer_draft')
      }

      return {
        ...outcome.message,
        body: trimmedBody,
      }
    },
  })
}

export default createOfferMessageService
