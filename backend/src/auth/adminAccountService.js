import { withTransaction } from '../db/transaction.js'

const DEFAULT_PAGE = 1
const DEFAULT_LIMIT = 20
const MAX_LIMIT = 100
const MAX_PAGE = Math.floor(Number.MAX_SAFE_INTEGER / MAX_LIMIT)
const MAX_DATABASE_ID = 9_223_372_036_854_775_807n

export class AdminAccountInputError extends Error {
  constructor(message = 'Pagination parameters are invalid.') {
    super(message)
    this.name = 'AdminAccountInputError'
  }
}

export class AdminAccountNotFoundError extends Error {
  constructor() {
    super('Admin account was not found.')
    this.name = 'AdminAccountNotFoundError'
  }
}

export class AdminAccountConflictError extends Error {
  constructor() {
    super('The account is not eligible for this status change.')
    this.name = 'AdminAccountConflictError'
  }
}

export class AdminAccountAuthorizationError extends Error {
  constructor() {
    super('An active Super Admin account is required.')
    this.name = 'AdminAccountAuthorizationError'
  }
}

function parsePositiveInteger(value, fallback, maximum) {
  if (value === undefined) return fallback
  if (typeof value !== 'string' || !/^[1-9]\d*$/.test(value)) {
    throw new AdminAccountInputError()
  }
  const parsed = Number(value)
  if (!Number.isSafeInteger(parsed) || parsed > maximum) {
    throw new AdminAccountInputError()
  }
  return parsed
}

function normalizeAccountId(value) {
  if (typeof value !== 'string' || !/^\d+$/.test(value)) {
    throw new AdminAccountInputError('Account ID is invalid.')
  }
  const id = BigInt(value)
  if (id < 1n || id > MAX_DATABASE_ID) {
    throw new AdminAccountInputError('Account ID is invalid.')
  }
  return id.toString()
}

function safeAccount(account) {
  if (!account || typeof account !== 'object'
    || typeof account.id !== 'string'
    || typeof account.name !== 'string'
    || typeof account.email !== 'string'
    || account.role !== 'admin'
    || typeof account.status !== 'string'
    || typeof account.createdAt !== 'string' && !(account.createdAt instanceof Date)) {
    throw new Error('Admin account repository returned an invalid account record.')
  }
  const createdAt = account.createdAt instanceof Date
    ? account.createdAt
    : new Date(account.createdAt)
  if (!Number.isFinite(createdAt.getTime())) {
    throw new Error('Admin account repository returned an invalid creation date.')
  }
  return Object.freeze({
    id: account.id,
    name: account.name,
    email: account.email,
    role: 'ADMIN',
    status: account.status,
    createdAt: createdAt.toISOString(),
  })
}

export function createAdminAccountService({ pool, repository, auditService } = {}) {
  if (!repository || typeof repository.listAdminAccounts !== 'function') {
    throw new TypeError('An Admin account repository is required.')
  }

  async function changeAccountStatus({ accountId, actorUserId, action, ip = null } = {}) {
    if (typeof repository.findUserById !== 'function'
      || typeof repository.updateAdminAccountStatus !== 'function') {
      throw new TypeError('An Admin account repository with status-management methods is required.')
    }
    if (!pool || typeof pool.connect !== 'function') {
      throw new TypeError('A PostgreSQL pool with connect() is required.')
    }
    if (!auditService || typeof auditService.record !== 'function') {
      throw new TypeError('An audit service with record() is required.')
    }
    const targetId = normalizeAccountId(accountId)
    if (action !== 'activated' && action !== 'deactivated') {
      throw new TypeError('Admin account status action is invalid.')
    }

    return withTransaction(pool, async queryable => {
      const actor = await repository.findUserById(actorUserId, {
        queryable,
        forUpdate: true,
      })
      if (!actor || actor.role !== 'super_admin' || actor.status !== 'active') {
        throw new AdminAccountAuthorizationError()
      }

      const account = await repository.findUserById(targetId, {
        queryable,
        forUpdate: true,
      })
      if (!account) throw new AdminAccountNotFoundError()
      if (account.role !== 'admin') throw new AdminAccountConflictError()

      const requestedStatus = action === 'activated' ? 'active' : 'inactive'
      const previousStatus = action === 'activated' ? 'inactive' : 'active'
      if (account.status === requestedStatus) {
        return Object.freeze({ id: String(account.id), status: account.status })
      }
      if (account.status !== previousStatus) {
        throw new AdminAccountConflictError()
      }

      const updated = await repository.updateAdminAccountStatus({
        userId: targetId,
        previousStatus,
        newStatus: requestedStatus,
      }, { queryable })
      if (!updated || updated.role !== 'admin' || updated.status !== requestedStatus) {
        throw new Error('Admin account status update did not return the expected account.')
      }

      await auditService.record({
        eventType: 'account_status_changed',
        userId: actor.id,
        success: true,
        ip,
        metadata: {
          targetUserId: updated.id,
          action,
          previousStatus,
          newStatus: requestedStatus,
        },
      }, { queryable })

      return Object.freeze({ id: String(updated.id), status: updated.status })
    })
  }

  return Object.freeze({
    async listAccounts({ page: rawPage, limit: rawLimit } = {}) {
      const page = parsePositiveInteger(rawPage, DEFAULT_PAGE, MAX_PAGE)
      const limit = parsePositiveInteger(rawLimit, DEFAULT_LIMIT, MAX_LIMIT)
      const offset = (page - 1) * limit
      const result = await repository.listAdminAccounts({ limit, offset })
      const total = Number(result?.total)
      if (!Number.isSafeInteger(total) || total < 0 || !Array.isArray(result?.accounts)) {
        throw new Error('Admin account repository returned invalid pagination data.')
      }

      return Object.freeze({
        accounts: Object.freeze(result.accounts.map(safeAccount)),
        pagination: Object.freeze({
          page,
          limit,
          total,
          totalPages: Math.ceil(total / limit),
        }),
      })
    },
    async activateAccount(input = {}) {
      return changeAccountStatus({ ...input, action: 'activated' })
    },
    async deactivateAccount(input = {}) {
      return changeAccountStatus({ ...input, action: 'deactivated' })
    },
  })
}

export default createAdminAccountService
