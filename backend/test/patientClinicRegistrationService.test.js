import test from 'node:test'
import assert from 'node:assert/strict'

function createMockPool(overrides = {}) {
  const queryResults = new Map()
  let queryCount = 0
  const client = {
    query: async (sql, params) => {
      const key = String(sql)
      if (queryResults.has(key)) {
        const result = queryResults.get(key)
        if (typeof result === 'function') return result(params)
        return result
      }
      queryCount += 1
      return { rows: [], rowCount: 0 }
    },
    connect: async () => client,
    release: () => {},
    query: async (sql, params) => {
      const key = String(sql)
      if (queryResults.has(key)) {
        const result = queryResults.get(key)
        if (typeof result === 'function') return result(params)
        return result
      }
      return { rows: [], rowCount: 0 }
    },
  }
  return {
    pool: {
      connect: async () => client,
      query: async (sql, params) => {
        const key = String(sql)
        if (queryResults.has(key)) {
          const result = queryResults.get(key)
          if (typeof result === 'function') return result(params)
          return result
        }
        return { rows: [], rowCount: 0 }
      },
    },
    client,
    setQueryResult: (sql, result) => queryResults.set(String(sql), result),
    clearQueryResults: () => queryResults.clear(),
    getQueryCount: () => queryCount,
  }
}

function createMockNotificationService() {
  const calls = []
  return {
    createNotificationOnClient: async (client, payload) => {
      calls.push(payload)
      return { notificationId: 'n1', createdAt: new Date() }
    },
    getCalls: () => calls,
    clearCalls: () => { calls.length = 0 },
  }
}

function createMockAuditService() {
  const calls = []
  return {
    record: async (event, options) => {
      calls.push({ event, options })
    },
    getCalls: () => calls,
    clearCalls: () => { calls.length = 0 },
  }
}

function createMockDocumentStorage() {
  return {
    storeDocument: async (buffer, originalFilename, mimeType, userId) => ({
      storageKey: `pcr_test_key_${Math.random().toString(36).slice(2)}`,
      originalFilename,
      mimeType,
      fileExtension: mimeType.split('/')[1],
      sizeBytes: buffer.length,
      sha256Hex: 'abc123',
    }),
    getDocument: async () => null,
    listDocuments: async () => [],
    unlinkDocument: async () => true,
    storageDir: '/tmp/pcr-test',
    maxFileSize: 5 * 1024 * 1024,
  }
}

test('PCRI checkApproval returns false when user has no profile', async t => {
  const { pool, client } = createMockPool()
  client.query = async (sql) => {
    if (String(sql).includes('patient_profiles')) {
      return { rows: [], rowCount: 0 }
    }
    return { rows: [], rowCount: 0 }
  }

  const { createPatientClinicRegistrationService } = await import('../src/auth/patientClinicRegistrationService.js')
  const service = createPatientClinicRegistrationService({
    pool,
    patientNotificationService: createMockNotificationService(),
    auditService: createMockAuditService(),
    documentStorage: createMockDocumentStorage(),
  })

  const result = await service.checkApproval('999')
  assert.equal(result, false)
})

test('PCRI checkApproval returns false when no approved submission exists', async t => {
  const { pool } = createMockPool()
  const client = await pool.connect()
  client.query = async (sql) => {
    const s = String(sql)
    if (s.includes('patient_profiles')) {
      return { rows: [{ patient_profile_id: '42' }], rowCount: 1 }
    }
    if (s.includes('patient_clinic_registration_submissions')) {
      return { rows: [], rowCount: 0 }
    }
    return { rows: [], rowCount: 0 }
  }

  const { createPatientClinicRegistrationService } = await import('../src/auth/patientClinicRegistrationService.js')
  const service = createPatientClinicRegistrationService({
    pool,
    patientNotificationService: createMockNotificationService(),
    auditService: createMockAuditService(),
    documentStorage: createMockDocumentStorage(),
  })

  const result = await service.checkApproval('1')
  assert.equal(result, false)
})

test('PCRI checkApproval returns true when approved submission exists', async t => {
  const { pool } = createMockPool()
  const client = await pool.connect()
  client.query = async (sql) => {
    const s = String(sql)
    if (s.includes('patient_profiles')) {
      return { rows: [{ patient_profile_id: '42' }], rowCount: 1 }
    }
    if (s.includes('patient_clinic_registration_submissions') && s.includes("status = 'approved'")) {
      return { rows: [{ submission_id: '100' }], rowCount: 1 }
    }
    return { rows: [], rowCount: 0 }
  }

  const { createPatientClinicRegistrationService } = await import('../src/auth/patientClinicRegistrationService.js')
  const service = createPatientClinicRegistrationService({
    pool,
    patientNotificationService: createMockNotificationService(),
    auditService: createMockAuditService(),
    documentStorage: createMockDocumentStorage(),
  })

  const result = await service.checkApproval('1')
  assert.equal(result, true)
})

test('PCRI service constructor requires pool', async t => {
  const { createPatientClinicRegistrationService } = await import('../src/auth/patientClinicRegistrationService.js')
  assert.throws(
    () => createPatientClinicRegistrationService({}),
    /A PostgreSQL pool with connect\(\) is required/
  )
})

test('PCRI service constructor requires notification service', async t => {
  const { createPatientClinicRegistrationService } = await import('../src/auth/patientClinicRegistrationService.js')
  assert.throws(
    () => createPatientClinicRegistrationService({
      pool: { connect: async () => ({ query: async () => ({ rows: [] }), release: () => {} }) },
    }),
    /A patient notification service with createNotificationOnClient\(\) is required/
  )
})

test('PCRI service constructor requires audit service', async t => {
  const { createPatientClinicRegistrationService } = await import('../src/auth/patientClinicRegistrationService.js')
  assert.throws(
    () => createPatientClinicRegistrationService({
      pool: { connect: async () => ({ query: async () => ({ rows: [] }), release: () => {} }) },
      patientNotificationService: createMockNotificationService(),
    }),
    /An audit service with record\(\) is required/
  )
})

test('PCRI service constructor requires document storage', async t => {
  const { createPatientClinicRegistrationService } = await import('../src/auth/patientClinicRegistrationService.js')
  assert.throws(
    () => createPatientClinicRegistrationService({
      pool: { connect: async () => ({ query: async () => ({ rows: [] }), release: () => {} }) },
      patientNotificationService: createMockNotificationService(),
      auditService: createMockAuditService(),
    }),
    /A document storage service is required/
  )
})

test('PCRI getSubmissionStatus returns null when no submission', async t => {
  const { pool } = createMockPool()
  const client = await pool.connect()
  client.query = async (sql) => {
    const s = String(sql)
    if (s.includes('patient_clinic_registration_submissions')) {
      return { rows: [], rowCount: 0 }
    }
    return { rows: [], rowCount: 0 }
  }

  const { createPatientClinicRegistrationService } = await import('../src/auth/patientClinicRegistrationService.js')
  const service = createPatientClinicRegistrationService({
    pool,
    patientNotificationService: createMockNotificationService(),
    auditService: createMockAuditService(),
    documentStorage: createMockDocumentStorage(),
  })

  const result = await service.getSubmissionStatus('1')
  assert.equal(result, null)
})
