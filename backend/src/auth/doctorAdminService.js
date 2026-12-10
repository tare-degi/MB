import { withTransaction } from '../db/transaction.js'

const DEFAULT_PAGE = 1
const DEFAULT_LIMIT = 20
const MAX_LIMIT = 100
const MAX_PAGE = Math.floor(Number.MAX_SAFE_INTEGER / MAX_LIMIT)
const MAX_DATABASE_ID = 9_223_372_036_854_775_807n

const VALID_ACCOUNT_STATUSES = new Set(['active', 'inactive', 'suspended'])
const VALID_LIST_STATUSES = new Set(['active', 'inactive', 'suspended', 'pending', 'deleted'])
const VALID_APPROVAL_STATUSES = new Set(['pending', 'approved', 'rejected'])
const VALID_DIRECTORY_STATUSES = new Set(['available', 'unavailable', 'on_leave'])
const VALID_SORT_KEYS = new Set(['created_at', 'name', 'status', 'approval_status', 'approvalStatus', 'directory_status', 'directoryStatus'])
const VALID_SORT_ORDERS = new Set(['asc', 'desc'])

export class AdminDoctorInputError extends Error {
  constructor(message = 'Parameters are invalid.') {
    super(message)
    this.name = 'AdminDoctorInputError'
  }
}

export class AdminDoctorNotFoundError extends Error {
  constructor(message = 'Doctor account was not found.') {
    super(message)
    this.name = 'AdminDoctorNotFoundError'
  }
}

export class AdminDoctorConflictError extends Error {
  constructor(message = 'The doctor account is not eligible for this operation.') {
    super(message)
    this.name = 'AdminDoctorConflictError'
  }
}

function parsePositiveInteger(value, fallback, maximum) {
  if (value === undefined) return fallback
  if (typeof value === 'number') {
    if (!Number.isSafeInteger(value) || value < 1 || value > maximum) {
      throw new AdminDoctorInputError()
    }
    return value
  }
  if (typeof value !== 'string' || !/^[1-9]\d*$/.test(value)) {
    throw new AdminDoctorInputError()
  }
  const parsed = Number(value)
  if (!Number.isSafeInteger(parsed) || parsed > maximum) {
    throw new AdminDoctorInputError()
  }
  return parsed
}

function normalizeDoctorId(value) {
  let id
  if (typeof value === 'bigint') id = value
  else if (typeof value === 'number' && Number.isSafeInteger(value)) id = BigInt(value)
  else if (typeof value === 'string' && /^\d+$/.test(value)) id = BigInt(value)
  else throw new AdminDoctorInputError('Doctor ID is invalid.')

  if (id < 1n || id > MAX_DATABASE_ID) throw new AdminDoctorInputError('Doctor ID is invalid.')
  return id.toString()
}

function normalizeActorId(value) {
  if (typeof value === 'string' && value.trim()) return value.trim()
  if (typeof value === 'number' && Number.isSafeInteger(value)) return String(value)
  if (typeof value === 'bigint') return value.toString()
  return null
}

export function createDoctorAdminService({ pool, repository, auditService } = {}) {
  if (!repository || typeof repository.listDoctors !== 'function') {
    throw new TypeError('A doctor admin repository is required.')
  }

  async function executeWork(work) {
    if (pool && typeof pool.connect === 'function') {
      return withTransaction(pool, work)
    }
    return work(null)
  }

  return Object.freeze({
    async listDoctors({
      page: rawPage,
      limit: rawLimit,
      search,
      specialty,
      status,
      approvalStatus,
      directoryStatus,
      sortBy,
      sortOrder,
    } = {}) {
      const page = parsePositiveInteger(rawPage, DEFAULT_PAGE, MAX_PAGE)
      const limit = parsePositiveInteger(rawLimit, DEFAULT_LIMIT, MAX_LIMIT)
      const offset = (page - 1) * limit

      if (status && !VALID_LIST_STATUSES.has(status)) {
        throw new AdminDoctorInputError('Status filter is invalid.')
      }
      if (approvalStatus && !VALID_APPROVAL_STATUSES.has(approvalStatus)) {
        throw new AdminDoctorInputError('Approval status filter is invalid.')
      }
      if (directoryStatus && !VALID_DIRECTORY_STATUSES.has(directoryStatus)) {
        throw new AdminDoctorInputError('Directory status filter is invalid.')
      }
      if (sortBy && !VALID_SORT_KEYS.has(sortBy)) {
        throw new AdminDoctorInputError('Sort key is invalid.')
      }
      if (sortOrder && !VALID_SORT_ORDERS.has(sortOrder.toLowerCase())) {
        throw new AdminDoctorInputError('Sort order is invalid.')
      }

      const cleanSearch = typeof search === 'string' && search.trim() ? search.trim() : undefined
      const cleanSpecialty = typeof specialty === 'string' && specialty.trim() ? specialty.trim() : undefined

      const result = await repository.listDoctors({
        limit,
        offset,
        search: cleanSearch,
        specialty: cleanSpecialty,
        status,
        approvalStatus,
        directoryStatus,
        sortBy,
        sortOrder,
      })
      const total = Number(result?.total || 0)

      return Object.freeze({
        doctors: Object.freeze(result?.doctors || []),
        pagination: Object.freeze({
          page,
          limit,
          total,
          totalPages: Math.ceil(total / limit),
        }),
      })
    },

    async findDoctorProfile(userId) {
      if (typeof repository.findDoctorProfile !== 'function') return null
      const normalizedId = normalizeDoctorId(userId)
      return repository.findDoctorProfile(normalizedId)
    },

    async updateDoctorStatus({ doctorId, status, actorUserId, ip = null } = {}) {
      if (!status || !VALID_ACCOUNT_STATUSES.has(status)) {
        throw new AdminDoctorInputError('Account status must be active, inactive, or suspended.')
      }
      const targetId = normalizeDoctorId(doctorId)
      const actorId = normalizeActorId(actorUserId)

      return executeWork(async (queryable) => {
        const doctor = await repository.findDoctorProfile(targetId, { queryable, forUpdate: true })
        if (!doctor) throw new AdminDoctorNotFoundError()

        const previousStatus = doctor.status
        if (previousStatus === status) {
          return doctor
        }

        const updated = await repository.updateDoctorStatus({
          userId: targetId,
          status,
        }, { queryable })

        const action = status === 'active' ? 'activated' : status === 'suspended' ? 'suspended' : 'deactivated'
        const auditEvent = {
          userId: actorId,
          eventType: 'account_status_changed',
          success: true,
          ip,
          metadata: {
            targetUserId: targetId,
            action: action === 'suspended' ? 'deactivated' : action,
            previousStatus: previousStatus === 'suspended' ? 'inactive' : previousStatus,
            newStatus: status === 'suspended' ? 'inactive' : status,
          },
        }

        // Record in auth_audit_log
        if (typeof repository.insertAuditEvent === 'function') {
          await repository.insertAuditEvent({
            userId: actorId,
            eventType: 'doctor_status_changed',
            success: true,
            ip,
            metadata: {
              targetDoctorId: targetId,
              action,
              previousStatus,
              newStatus: status,
            },
          }, { queryable })
        } else if (auditService && typeof auditService.record === 'function') {
          try {
            await auditService.record(auditEvent, { queryable })
          } catch {
            // Fall through safely if auditService rejects extended metadata
          }
        }

        return repository.findDoctorProfile(targetId, { queryable })
      })
    },

    async reviewDoctorApproval({ doctorId, approvalStatus, approvalNotes = null, actorUserId, ip = null } = {}) {
      if (!approvalStatus || !VALID_APPROVAL_STATUSES.has(approvalStatus) || approvalStatus === 'pending') {
        throw new AdminDoctorInputError('Approval decision must be approved or rejected.')
      }
      if (approvalNotes !== null && typeof approvalNotes !== 'string') {
        throw new AdminDoctorInputError('Approval notes must be a string or null.')
      }
      if (typeof approvalNotes === 'string' && approvalNotes.length > 2000) {
        throw new AdminDoctorInputError('Approval notes may not exceed 2000 characters.')
      }

      const targetId = normalizeDoctorId(doctorId)
      const actorId = normalizeActorId(actorUserId)
      const cleanNotes = typeof approvalNotes === 'string' && approvalNotes.trim() ? approvalNotes.trim() : null

      return executeWork(async (queryable) => {
        const doctor = await repository.findDoctorProfile(targetId, { queryable, forUpdate: true })
        if (!doctor) throw new AdminDoctorNotFoundError()

        const previousApprovalStatus = doctor.profile?.approvalStatus ?? 'pending'

        await repository.updateDoctorApproval({
          userId: targetId,
          approvalStatus,
          approvalNotes: cleanNotes,
          actorUserId: actorId,
        }, { queryable })

        const eventType = approvalStatus === 'approved'
          ? 'doctor_qualification_review_approved'
          : 'doctor_qualification_review_rejected'

        if (typeof repository.insertAuditEvent === 'function') {
          await repository.insertAuditEvent({
            userId: actorId,
            eventType,
            success: true,
            ip,
            metadata: {
              targetDoctorId: targetId,
              reviewerUserId: actorId,
              previousApprovalStatus,
              newApprovalStatus: approvalStatus,
              notes: cleanNotes,
            },
          }, { queryable })
        }

        return repository.findDoctorProfile(targetId, { queryable })
      })
    },

    async updateDoctorDirectoryStatus({ doctorId, directoryStatus, actorUserId, ip = null } = {}) {
      if (!directoryStatus || !VALID_DIRECTORY_STATUSES.has(directoryStatus)) {
        throw new AdminDoctorInputError('Directory status must be available, unavailable, or on_leave.')
      }
      const targetId = normalizeDoctorId(doctorId)
      const actorId = normalizeActorId(actorUserId)

      return executeWork(async (queryable) => {
        const doctor = await repository.findDoctorProfile(targetId, { queryable, forUpdate: true })
        if (!doctor) throw new AdminDoctorNotFoundError()

        const previousDirectoryStatus = doctor.profile?.directoryStatus ?? 'available'
        if (previousDirectoryStatus === directoryStatus) {
          return doctor
        }

        await repository.updateDoctorDirectoryStatus({
          userId: targetId,
          directoryStatus,
        }, { queryable })

        if (typeof repository.insertAuditEvent === 'function') {
          await repository.insertAuditEvent({
            userId: actorId,
            eventType: 'doctor_directory_status_changed',
            success: true,
            ip,
            metadata: {
              targetDoctorId: targetId,
              actorUserId: actorId,
              previousDirectoryStatus,
              newDirectoryStatus: directoryStatus,
            },
          }, { queryable })
        }

        return repository.findDoctorProfile(targetId, { queryable })
      })
    },
  })
}

export default createDoctorAdminService