export const AUTH_AUDIT_EVENT_TYPES = Object.freeze([
  'registration_succeeded',
  'registration_failed',
  'email_verification_succeeded',
  'email_verification_failed',
  'email_verification_resent',
  'login_succeeded',
  'login_failed',
  'logout',
  'password_reset_requested',
  'password_reset_succeeded',
  'password_reset_failed',
  'password_changed',
  'admin_2fa_succeeded',
  'admin_2fa_failed',
  'initial_super_admin_created',
  'invitation_created',
  'invitation_accepted',
  'invitation_acceptance_failed',
  'invitation_revoked',
  'session_revoked',
  'account_access_denied',
  'account_status_changed',
  'appointment_status_changed',
  'appointment_requested',
  'doctor_profile_submitted',
  // Qualifications workflow foundation (events not emitted until workflow is approved/activated).
  'doctor_qualification_draft_created',
  'doctor_qualification_draft_saved',
  'doctor_qualification_submitted',
  'doctor_qualification_document_attached',
  'doctor_qualification_document_detached',
  'doctor_qualification_prefilled_from_rejected',
  'doctor_qualification_review_approved',
  'doctor_qualification_review_rejected',
  'doctor_qualification_approval_applied',
  'offer_created',
  'offer_published',
  'offer_withdrawn',
  'offer_booked',
  'offer_expired',
  'patient_registration_submitted',
  'patient_registration_approved',
  'patient_registration_rejected',
  'patient_registration_deletion_requested',
  'patient_registration_deletion_finalized',
])
const EVENT_TYPES = new Set(AUTH_AUDIT_EVENT_TYPES)

const METADATA_VALUES = Object.freeze({
  role: new Set(['patient', 'doctor', 'admin', 'super_admin']),
  accountStatus: new Set(['active', 'inactive', 'suspended', 'pending', 'deleted']),
  reason: new Set([
    'invalid_credentials',
    'email_unverified',
    'account_inactive',
    'account_suspended',
    'account_deleted',
    'expired',
    'revoked',
    'rate_limited',
    'user_requested',
    'admin_action',
    'policy_violation',
  ]),
  authMethod: new Set(['password', 'email_otp', 'invitation_token', 'session_cookie']),
  channel: new Set(['email']),
})
// Professional-profile submission metadata. The transition is described by the
// previous and next approval status so a reviewer can reconstruct what a
// submission changed; the initial submission carries no previous status.
const PROFILE_SUBMISSION_METADATA_KEYS = new Set([
  'previousApprovalStatus',
  'newApprovalStatus',
  'resubmission',
])
const PROFILE_APPROVAL_STATUSES = new Set(['pending', 'rejected', 'approved'])
const ACCOUNT_STATUS_ACTIONS = new Set(['activated', 'deactivated'])
const ACCOUNT_STATUS_VALUES = METADATA_VALUES.accountStatus
const ACCOUNT_STATUS_METADATA_KEYS = new Set([
  'targetUserId',
  'action',
  'previousStatus',
  'newStatus',
])
const MAX_DATABASE_ID = 9_223_372_036_854_775_807n

const QUALIFICATION_SUBMISSION_STATES = new Set(['draft', 'under_review', 'approved', 'rejected'])
const QUALIFICATION_REVIEW_OUTCOMES = new Set(['approved', 'rejected'])
// Safe metadata only: IDs/status/counts/flags/request correlation. Never rejection feedback,
// document contents, storage paths/keys/URLs, file bytes, tokens, passwords, or secrets.
const QUALIFICATION_METADATA_SCHEMAS = Object.freeze({
  doctor_qualification_draft_created: Object.freeze({
    required: Object.freeze(['doctorUserId']),
    optional: Object.freeze(['requestId']),
  }),
  doctor_qualification_draft_saved: Object.freeze({
    required: Object.freeze(['doctorUserId', 'submissionState']),
    optional: Object.freeze(['requestId']),
    enums: Object.freeze({ submissionState: QUALIFICATION_SUBMISSION_STATES }),
  }),
  doctor_qualification_submitted: Object.freeze({
    required: Object.freeze(['doctorUserId', 'previousSubmissionState', 'newSubmissionState']),
    optional: Object.freeze(['resubmission', 'requestId']),
    enums: Object.freeze({ previousSubmissionState: QUALIFICATION_SUBMISSION_STATES, newSubmissionState: QUALIFICATION_SUBMISSION_STATES }),
    booleans: Object.freeze(['resubmission']),
  }),
  doctor_qualification_document_attached: Object.freeze({
    required: Object.freeze(['doctorUserId', 'documentKind']),
    optional: Object.freeze(['documentCount', 'requestId']),
    enums: Object.freeze({ documentKind: new Set(['pdf', 'jpeg', 'png']) }),
    counts: Object.freeze(['documentCount']),
  }),
  doctor_qualification_document_detached: Object.freeze({
    required: Object.freeze(['doctorUserId']),
    optional: Object.freeze(['documentCount', 'requestId']),
    counts: Object.freeze(['documentCount']),
  }),
  doctor_qualification_prefilled_from_rejected: Object.freeze({
    required: Object.freeze(['doctorUserId']),
    optional: Object.freeze(['hasEducation', 'hasExperience', 'hasDocuments', 'requestId']),
    booleans: Object.freeze(['hasEducation', 'hasExperience', 'hasDocuments']),
  }),
  doctor_qualification_review_approved: Object.freeze({
    required: Object.freeze(['doctorUserId', 'reviewerUserId', 'previousSubmissionState', 'newSubmissionState']),
    optional: Object.freeze(['requestId']),
    ids: Object.freeze(['doctorUserId', 'reviewerUserId']),
    enums: Object.freeze({ previousSubmissionState: QUALIFICATION_SUBMISSION_STATES, newSubmissionState: QUALIFICATION_SUBMISSION_STATES }),
  }),
  doctor_qualification_review_rejected: Object.freeze({
    required: Object.freeze(['doctorUserId', 'reviewerUserId', 'previousSubmissionState', 'newSubmissionState']),
    optional: Object.freeze(['requestId']),
    ids: Object.freeze(['doctorUserId', 'reviewerUserId']),
    enums: Object.freeze({ previousSubmissionState: QUALIFICATION_SUBMISSION_STATES, newSubmissionState: QUALIFICATION_SUBMISSION_STATES }),
  }),
  doctor_qualification_approval_applied: Object.freeze({
    required: Object.freeze(['doctorUserId', 'reviewerUserId']),
    optional: Object.freeze(['specialtyCount', 'requestId']),
    ids: Object.freeze(['doctorUserId', 'reviewerUserId']),
    counts: Object.freeze(['specialtyCount']),
  }),
})

const FORBIDDEN_METADATA_KEYS = new Set([
  'password', 'passwordHash', 'otp', 'otpHmac', 'token', 'tokenHash', 'sessionId',
  'authorization', 'secret', 'feedback', 'rejectionFeedback', 'reviewNotes', 'notes',
  'comment', 'comments', 'document', 'contents', 'content', 'file', 'filePath',
  'path', 'storagePath', 'storageKey', 'key', 'url', 'fileUrl', 'documentUrl',
  'downloadUrl', 'bytes', 'buffer', 'payload',
])

const REQUEST_ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i
const METADATA_KEYS = new Set([...Object.keys(METADATA_VALUES), 'requestId'])
const APPOINTMENT_REQUESTED_KEYS = new Set(['appointmentId', 'doctorId', 'scheduledDate', 'scheduledTime', 'reference'])
const OFFER_EVENT_TYPES = new Set([
  'offer_created',
  'offer_published',
  'offer_withdrawn',
  'offer_booked',
  'offer_expired',
])
const OFFER_METADATA_KEYS = new Set([
  'offerId',
  'doctorId',
  'patientId',
  'slotId',
  'appointmentId',
  'slotCount',
  'previousStatus',
  'newStatus',
  'requestId',
])

function validateCount(value, key) {
  if (!Number.isSafeInteger(value) || value < 0 || value > 10_000) {
    throw new TypeError(`Audit metadata ${key} must be a safe non-negative count.`)
  }
  return value
}

const QUALIFICATION_METADATA_MAX_STRING = 120
const QUALIFICATION_FORBIDDEN_SUBSTRINGS = Object.freeze([
  'password', 'secret', 'token', 'session', 'authorization', 'cookie',
  'feedback', 'reviewnote', 'comment', 'note',
  'storagekey', 'storagepath', 'filepath', 'download', 'documenturl', 'fileurl',
  'content', 'payload', 'buffer', 'bytes', 'base64', 'filename', 'file_name',
])

function sanitizeQualificationMetadata(metadata, eventType) {
  const schema = QUALIFICATION_METADATA_SCHEMAS[eventType]
  if (!schema) return null

  const allowed = new Set([...(schema.required || []), ...(schema.optional || [])])
  for (const key of Object.keys(metadata)) {
    if (FORBIDDEN_METADATA_KEYS.has(key)) {
      throw new TypeError(`Audit metadata key is not allowed: ${key}.`)
    }
    // Heuristic guard for unknown/sensitive-looking keys; schema-allowed keys remain valid.
    if (!allowed.has(key)) {
      const normalized = key.toLowerCase().replace(/[^a-z0-9]/g, '')
      if (QUALIFICATION_FORBIDDEN_SUBSTRINGS.some(part => normalized.includes(part))) {
        throw new TypeError(`Audit metadata key is not allowed: ${key}.`)
      }
    }
  }

  for (const key of schema.required) {
    if (!Object.hasOwn(metadata, key)) {
      throw new TypeError(`Qualification audit metadata requires ${key}.`)
    }
  }

  for (const key of Object.keys(metadata)) {
    if (!allowed.has(key)) {
      throw new TypeError(`Audit metadata key is not allowed: ${key}.`)
    }
  }

  const sanitized = {}
  for (const [key, value] of Object.entries(metadata)) {
    if (typeof value === 'string' && value.length > QUALIFICATION_METADATA_MAX_STRING) {
      throw new TypeError(`Qualification audit metadata ${key} is too large.`)
    }
    if (key === 'requestId') {
      if (typeof value !== 'string' || !REQUEST_ID_PATTERN.test(value)) {
        throw new TypeError('Audit requestId must be a UUID.')
      }
      sanitized[key] = value
      continue
    }
    if ((schema.ids || []).includes(key)) {
      sanitized[key] = normalizeAuditUserId(value, `Qualification audit ${key}`)
      continue
    }
    if (schema.booleans?.includes(key)) {
      if (typeof value !== 'boolean') throw new TypeError(`Qualification audit ${key} must be boolean.`)
      sanitized[key] = value
      continue
    }
    if (schema.counts?.includes(key)) {
      sanitized[key] = validateCount(value, key)
      continue
    }
    const enumSet = schema.enums?.[key]
    if (enumSet) {
      if (typeof value !== 'string' || !enumSet.has(value)) {
        throw new TypeError(`Qualification audit ${key} is invalid.`)
      }
      sanitized[key] = value
      continue
    }
    if (key === 'doctorUserId') {
      sanitized[key] = normalizeAuditUserId(value, 'Qualification audit doctorUserId')
      continue
    }
    throw new TypeError(`Qualification audit metadata value is invalid for ${key}.`)
  }
  return sanitized
}

function normalizeAuditUserId(value, label) {
  let id
  if (typeof value === 'bigint') {
    id = value
  } else if (typeof value === 'number' && Number.isSafeInteger(value)) {
    id = BigInt(value)
  } else if (typeof value === 'string' && /^\d+$/.test(value)) {
    id = BigInt(value)
  } else {
    throw new TypeError(`${label} must be a positive PostgreSQL BIGINT.`)
  }
  if (id < 1n || id > MAX_DATABASE_ID) {
    throw new TypeError(`${label} must be a positive PostgreSQL BIGINT.`)
  }
  return id.toString()
}

function sanitizeMetadata(metadata, eventType) {
  if (metadata === undefined) return {}
  if (!metadata || typeof metadata !== 'object' || Array.isArray(metadata)) {
    throw new TypeError('Audit metadata must be an object.')
  }
  const prototype = Object.getPrototypeOf(metadata)
  if (prototype !== Object.prototype && prototype !== null) {
    throw new TypeError('Audit metadata must be a plain object.')
  }

  if (QUALIFICATION_METADATA_SCHEMAS[eventType]) {
    return sanitizeQualificationMetadata(metadata, eventType)
  }

  if (eventType === 'account_status_changed') {
    for (const key of ACCOUNT_STATUS_METADATA_KEYS) {
      if (!Object.hasOwn(metadata, key)) {
        throw new TypeError(`Account status audit metadata requires ${key}.`)
      }
    }
    if (!ACCOUNT_STATUS_ACTIONS.has(metadata.action)) {
      throw new TypeError('Account status audit action is invalid.')
    }
    if (!ACCOUNT_STATUS_VALUES.has(metadata.previousStatus)
      || !ACCOUNT_STATUS_VALUES.has(metadata.newStatus)) {
      throw new TypeError('Account status audit status is invalid.')
    }
    const expectedTransition = metadata.action === 'activated'
      ? ['inactive', 'active']
      : ['active', 'inactive']
    if (metadata.previousStatus !== expectedTransition[0]
      || metadata.newStatus !== expectedTransition[1]) {
      throw new TypeError('Account status audit transition does not match its action.')
    }
  }

  if (eventType === 'doctor_profile_submitted') {
    if (!PROFILE_APPROVAL_STATUSES.has(metadata.newApprovalStatus)) {
      throw new TypeError('Doctor profile submission requires a valid approval status.')
    }
    if (metadata.previousApprovalStatus !== null
      && !PROFILE_APPROVAL_STATUSES.has(metadata.previousApprovalStatus)) {
      throw new TypeError('Doctor profile submission previous approval status is invalid.')
    }
    if (typeof metadata.resubmission !== 'boolean') {
      throw new TypeError('Doctor profile submission requires a resubmission flag.')
    }
  }

  if (eventType === 'appointment_requested') {
    const out = {}
    for (const [key, value] of Object.entries(metadata)) {
      if (!APPOINTMENT_REQUESTED_KEYS.has(key)) {
        throw new TypeError(`Audit metadata key is not allowed: ${key}.`)
      }
      if (typeof value !== 'string' || !value.trim() || value.length > 120) {
        throw new TypeError(`Audit metadata value is invalid for ${key}.`)
      }
      out[key] = value
    }
    return out
  }

  if (OFFER_EVENT_TYPES.has(eventType)) {
    const out = {}
    for (const [key, value] of Object.entries(metadata)) {
      if (FORBIDDEN_METADATA_KEYS.has(key) || !OFFER_METADATA_KEYS.has(key)) {
        throw new TypeError(`Audit metadata key is not allowed: ${key}.`)
      }
      if (key === 'requestId') {
        if (typeof value !== 'string' || !REQUEST_ID_PATTERN.test(value)) {
          throw new TypeError('Audit requestId must be a UUID.')
        }
        out[key] = value
        continue
      }
      if (typeof value !== 'string' || !value.trim() || value.length > 120) {
        throw new TypeError(`Audit metadata value is invalid for ${key}.`)
      }
      out[key] = value
    }
    return out
  }

  const PCRI_EVENT_TYPES = new Set([
    'patient_registration_submitted',
    'patient_registration_approved',
    'patient_registration_rejected',
    'patient_registration_deletion_requested',
    'patient_registration_deletion_finalized',
  ])
  const PCRI_METADATA_KEYS = new Set([
    'patientId', 'submissionId', 'reviewerUserId', 'versionNumber', 'requestId',
  ])

  if (PCRI_EVENT_TYPES.has(eventType)) {
    const out = {}
    for (const [key, value] of Object.entries(metadata)) {
      if (!PCRI_METADATA_KEYS.has(key)) {
        throw new TypeError(`Audit metadata key is not allowed: ${key}.`)
      }
      if (key === 'requestId') {
        if (typeof value !== 'string' || !REQUEST_ID_PATTERN.test(value)) {
          throw new TypeError('Audit requestId must be a UUID.')
        }
        out[key] = value
        continue
      }
      if (key === 'versionNumber') {
        if (!Number.isSafeInteger(value) || value < 1) {
          throw new TypeError(`Audit metadata ${key} must be a positive integer.`)
        }
        out[key] = value
        continue
      }
      if (typeof value !== 'string' || !value.trim() || value.length > 120) {
        throw new TypeError(`Audit metadata value is invalid for ${key}.`)
      }
      out[key] = value
    }
    return out
  }

  const sanitized = {}
  for (const [key, value] of Object.entries(metadata)) {
    let sanitizedValue = value
    if (eventType === 'doctor_profile_submitted' && PROFILE_SUBMISSION_METADATA_KEYS.has(key)) {
      sanitizedValue = value
    } else if (eventType === 'account_status_changed' && key === 'targetUserId') {
      sanitizedValue = normalizeAuditUserId(value, 'Audit target user ID')
    } else if (eventType === 'account_status_changed' && key === 'action') {
      sanitizedValue = value
    } else if (eventType === 'account_status_changed'
      && (key === 'previousStatus' || key === 'newStatus')) {
      sanitizedValue = value
    } else if (eventType === 'appointment_status_changed'
      && (key === 'appointmentId' || key === 'previousStatus' || key === 'newStatus')) {
      sanitizedValue = value
    } else if (!METADATA_KEYS.has(key)) {
      throw new TypeError(`Audit metadata key is not allowed: ${key}.`)
    } else if (key === 'requestId') {
      if (typeof value !== 'string' || !REQUEST_ID_PATTERN.test(value)) {
        throw new TypeError('Audit requestId must be a UUID.')
      }
    } else if (typeof value !== 'string' || !METADATA_VALUES[key].has(value)) {
      throw new TypeError(`Audit metadata value is invalid for ${key}.`)
    }
    sanitized[key] = sanitizedValue
  }
  return sanitized
}

/** Create an audit service using the repository's insertAuditEvent method. */
export function createAuditService({ repository } = {}) {
  if (!repository || typeof repository.insertAuditEvent !== 'function') {
    throw new TypeError('An authentication repository with insertAuditEvent() is required.')
  }

  return Object.freeze({
    async record({ eventType, userId = null, success, ip = null, metadata } = {}, { queryable } = {}) {
      if (!EVENT_TYPES.has(eventType)) throw new TypeError('Audit event type is invalid.')
      if (typeof success !== 'boolean') throw new TypeError('Audit success flag must be boolean.')
      if (ip !== null && (typeof ip !== 'string' || !ip.trim() || ip.length > 45 || /[\r\n\0]/.test(ip))) {
        throw new TypeError('Audit IP must be a non-empty address string or null.')
      }

      const actorUserId = eventType === 'account_status_changed'
        ? normalizeAuditUserId(userId, 'Audit actor user ID')
        : userId
      const safeMetadata = sanitizeMetadata(metadata, eventType)
      return repository.insertAuditEvent({
        userId: actorUserId,
        eventType,
        success,
        ip,
        metadata: safeMetadata,
      }, { queryable })
    },
  })
}
