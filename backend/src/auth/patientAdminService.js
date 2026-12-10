import { withTransaction } from '../db/transaction.js'

const DEFAULT_PAGE = 1
const DEFAULT_LIMIT = 20
const MAX_LIMIT = 100
const MAX_PAGE = Math.floor(Number.MAX_SAFE_INTEGER / MAX_LIMIT)
const MAX_DATABASE_ID = 9_223_372_036_854_775_807n

export class AdminPatientInputError extends Error {
  constructor(message = 'Pagination parameters are invalid.') {
    super(message)
    this.name = 'AdminPatientInputError'
  }
}

export class AdminPatientNotFoundError extends Error {
  constructor() {
    super('Patient account was not found.')
    this.name = 'AdminPatientNotFoundError'
  }
}

export class AdminPatientAuthorizationError extends Error {
  constructor() {
    super('An active Administrator account is required.')
    this.name = 'AdminPatientAuthorizationError'
  }
}

function parsePositiveInteger(value, fallback, maximum) {
  if (value === undefined) return fallback
  if (typeof value !== 'string' || !/^[1-9]\d*$/.test(value)) {
    throw new AdminPatientInputError()
  }
  const parsed = Number(value)
  if (!Number.isSafeInteger(parsed) || parsed > maximum) {
    throw new AdminPatientInputError()
  }
  return parsed
}

function normalizeAccountId(value) {
  if (typeof value !== 'string' || !/^\d+$/.test(value)) {
    throw new AdminPatientInputError('Patient ID is invalid.')
  }
  const id = BigInt(value)
  if (id < 1n || id > MAX_DATABASE_ID) {
    throw new AdminPatientInputError('Patient ID is invalid.')
  }
  return id.toString()
}

const ALLOWED_STATUSES = new Set(['active', 'inactive', 'suspended'])

function safePatient(account) {
  if (!account || typeof account !== 'object'
    || typeof account.id !== 'string'
    || typeof account.email !== 'string'
    || typeof account.status !== 'string') {
    throw new Error('Patient repository returned an invalid patient record.')
  }
  const createdAtRaw = account.createdAt ?? account.created_at ?? account.account_created_at
  const createdAt = createdAtRaw instanceof Date ? createdAtRaw : new Date(createdAtRaw)
  const firstName = account.firstName ?? account.first_name ?? ''
  const lastName = account.lastName ?? account.last_name ?? ''
  const name = account.name || `${firstName} ${lastName}`.trim() || account.email
  return Object.freeze({
    id: account.id,
    name,
    firstName: firstName || undefined,
    lastName: lastName || undefined,
    email: account.email,
    phone: account.phone ?? null,
    status: account.status,
    emailVerified: account.emailVerified === true || Boolean(account.email_verified_at),
    createdAt: Number.isFinite(createdAt?.getTime()) ? createdAt.toISOString() : new Date().toISOString(),
    dateOfBirth: account.dateOfBirth ?? account.date_of_birth ?? null,
    gender: account.gender ?? null,
    address: account.address ?? null,
  })
}

export function createPatientAdminService({ pool, repository, auditService } = {}) {
  if (!repository || typeof repository.listPatients !== 'function') {
    throw new TypeError('A Patient admin repository is required.')
  }

  async function listPatients({ page: rawPage, limit: rawLimit, search, status, sortBy, sortOrder } = {}) {
    const page = parsePositiveInteger(rawPage, DEFAULT_PAGE, MAX_PAGE)
    const limit = parsePositiveInteger(rawLimit, DEFAULT_LIMIT, MAX_LIMIT)
    const offset = (page - 1) * limit

    const result = await repository.listPatients({ limit, offset, search, status, sortBy, sortOrder })
    const total = Number(result?.total)
    if (!Number.isSafeInteger(total) || total < 0 || !Array.isArray(result?.patients)) {
      throw new Error('Patient repository returned invalid pagination data.')
    }

    return Object.freeze({
      patients: Object.freeze(result.patients.map(safePatient)),
      pagination: Object.freeze({
        page,
        limit,
        total,
        totalPages: Math.ceil(total / limit),
      }),
    })
  }

  async function getPatientStats() {
    if (typeof repository.getPatientStats !== 'function') {
      return { total: 0, active: 0, inactive: 0, suspended: 0, verified: 0, newThisMonth: 0 }
    }
    return repository.getPatientStats()
  }

  async function findPatientProfile(userId) {
    const row = await repository.findPatientProfile(userId)
    if (!row) return null
    return safePatient(row)
  }

  async function updatePatientStatus({ userId, status, actorUserId = null, ip = null, reason = null } = {}) {
    const normalizedId = normalizeAccountId(userId)
    if (!status || typeof status !== 'string' || !ALLOWED_STATUSES.has(status.toLowerCase())) {
      throw new AdminPatientInputError(`Status must be one of: ${Array.from(ALLOWED_STATUSES).join(', ')}.`)
    }
    const cleanStatus = status.toLowerCase()
    const existing = await repository.findPatientProfile(normalizedId)
    if (!existing) {
      throw new AdminPatientNotFoundError()
    }

    const updated = await repository.updatePatientStatus({
      userId: normalizedId,
      status: cleanStatus,
    })
    if (!updated) {
      throw new AdminPatientNotFoundError()
    }

    if (typeof repository.insertAuditEvent === 'function') {
      try {
        await repository.insertAuditEvent({
          userId: actorUserId,
          eventType: 'admin_patient_status_updated',
          success: true,
          ip,
          metadata: {
            patientId: normalizedId,
            previousStatus: existing.status,
            newStatus: cleanStatus,
            reason: typeof reason === 'string' && reason.trim() ? reason.trim() : null,
          },
        })
      } catch (err) {
        console.error('Failed to log admin patient audit event:', err)
      }
    }

    return safePatient({
      ...existing,
      ...updated,
      status: cleanStatus,
    })
  }

  async function listPatientAppointments(userId) {
    const rows = await repository.listPatientAppointments(userId)
    return rows.map(row => Object.freeze({
      id: row.id,
      scheduledDate: row.scheduled_date,
      scheduledTime: row.scheduled_time,
      durationMinutes: row.duration_minutes,
      visitType: row.visit_type,
      consultationMode: row.consultation_mode,
      reason: row.reason,
      status: row.status,
      reference: row.reference,
      createdAt: row.created_at,
      reviewed: row.reviewed === true,
      doctor: Object.freeze({
        id: String(row.doctor_id),
        name: [row.doctor_first_name, row.doctor_last_name]
          .filter(value => typeof value === 'string' && value.trim())
          .join(' '),
        specialty: row.specialty ?? null,
        practiceLocation: row.doctor_practice_location ?? null,
      }),
    }))
  }

  return Object.freeze({
    listPatients,
    getPatientStats,
    findPatientProfile,
    updatePatientStatus,
    listPatientAppointments,
  })
}

export default createPatientAdminService
