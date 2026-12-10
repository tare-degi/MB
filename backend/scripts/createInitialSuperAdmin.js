import { createInterface } from 'node:readline/promises'
import { pathToFileURL } from 'node:url'
import { resolve } from 'node:path'
import { pool, closePool } from '../src/db/pool.js'
import { createAuthRepository } from '../src/auth/authRepository.js'
import { createAuditService } from '../src/auth/auditService.js'
import { hashPassword, validatePassword } from '../src/auth/password.js'
import { withTransaction } from '../src/db/transaction.js'

const SUPER_ADMIN_MIGRATION = '0004_auth_roles_and_account_management'
const ADVISORY_LOCK_CLASS = 0x43505254
const ADVISORY_LOCK_ID = 1
const MAX_EMAIL_LENGTH = 254
const MAX_FULL_NAME_LENGTH = 200

export class InitialSuperAdminBootstrapError extends Error {
  constructor(message) {
    super(message)
    this.name = 'InitialSuperAdminBootstrapError'
  }
}

function parseFullName(value) {
  if (typeof value !== 'string'
    || value.length > MAX_FULL_NAME_LENGTH
    || /[\r\n\0]/.test(value)) {
    throw new InitialSuperAdminBootstrapError('Enter your first and last name.')
  }
  const words = value.trim().split(/\s+/u).filter(Boolean)
  if (words.length < 2) {
    throw new InitialSuperAdminBootstrapError('Enter your first and last name.')
  }
  return { firstName: words[0], lastName: words.slice(1).join(' ') }
}

function normalizeEmail(value) {
  if (typeof value !== 'string' || value.length > MAX_EMAIL_LENGTH || /[\r\n\0]/.test(value)) {
    throw new InitialSuperAdminBootstrapError('Enter a valid email address.')
  }
  const email = value.replace(/^ +| +$/g, '').toLowerCase()
  if (!/^[^\s@<>]+@[^\s@<>]+\.[^\s@<>]+$/.test(email)) {
    throw new InitialSuperAdminBootstrapError('Enter a valid email address.')
  }
  return email
}

function readHiddenPassword(input, output) {
  return new Promise((resolvePassword, rejectPassword) => {
    const wasRaw = input.isRaw
    let password = ''
    let settled = false

    function cleanup() {
      input.removeListener('data', onData)
      input.setRawMode(wasRaw === true)
      input.pause()
    }

    function finish(error) {
      if (settled) return
      settled = true
      cleanup()
      if (error) rejectPassword(error)
      else resolvePassword(password)
    }

    function onData(chunk) {
      for (const character of chunk.toString('utf8')) {
        if (character === '\u0003') {
          output.write('\n')
          finish(new InitialSuperAdminBootstrapError('Password entry was cancelled.'))
          return
        }
        if (character === '\r' || character === '\n') {
          output.write('\n')
          finish()
          return
        }
        if (character === '\u007f' || character === '\b') {
          password = Array.from(password).slice(0, -1).join('')
          continue
        }
        if (character >= ' ') password += character
      }
    }

    input.setRawMode(true)
    input.setEncoding('utf8')
    input.resume()
    input.on('data', onData)
    output.write('Password (input hidden): ')
  })
}

async function promptCredentials(input, output) {
  const readline = createInterface({ input, output })
  let fullName
  let email
  try {
    fullName = await readline.question('Full name: ')
    email = await readline.question('Email: ')
  } finally {
    readline.close()
  }
  const password = await readHiddenPassword(input, output)
  return { fullName, email, password }
}

/**
 * Create the first Super Admin with injected dependencies for safe testing.
 * The interactive CLI owns pool shutdown; this function never creates a session.
 */
export async function createInitialSuperAdmin({
  isTTY,
  prompt = () => promptCredentials(process.stdin, process.stdout),
  output = (message) => console.log(message),
  pool: databasePool,
  repository,
  auditService,
  passwordHasher = hashPassword,
} = {}) {
  if (isTTY !== true) {
    throw new InitialSuperAdminBootstrapError('Run this command from an interactive terminal.')
  }
  if (!databasePool || typeof databasePool.connect !== 'function') {
    throw new TypeError('A PostgreSQL pool with connect() is required.')
  }
  if (!repository
    || typeof repository.findSuperAdmin !== 'function'
    || typeof repository.insertUser !== 'function') {
    throw new TypeError('A repository with Super Admin lookup and user insertion is required.')
  }
  if (!auditService || typeof auditService.record !== 'function') {
    throw new TypeError('An audit service with record() is required.')
  }
  if (typeof passwordHasher !== 'function') {
    throw new TypeError('A password hasher is required.')
  }

  let credentials
  let password
  try {
    credentials = await prompt()
    password = credentials?.password
    const { firstName, lastName } = parseFullName(credentials?.fullName)
    const email = normalizeEmail(credentials?.email)
    const passwordErrors = validatePassword(password)
    if (passwordErrors.length) {
      throw new InitialSuperAdminBootstrapError(passwordErrors.join(' '))
    }
    const passwordHash = await passwordHasher(password)

    const user = await withTransaction(databasePool, async (client) => {
      await client.query('SELECT pg_advisory_xact_lock($1::integer, $2::integer)', [
        ADVISORY_LOCK_CLASS,
        ADVISORY_LOCK_ID,
      ])

      const migration = await client.query(
        'SELECT name FROM schema_migrations WHERE name = $1',
        [SUPER_ADMIN_MIGRATION],
      )
      if (!migration.rows?.some((row) => row.name === SUPER_ADMIN_MIGRATION)) {
        throw new InitialSuperAdminBootstrapError(
          'Migration 0004 is not recorded as applied; no account was created.',
        )
      }

      if (await repository.findSuperAdmin({ queryable: client })) {
        throw new InitialSuperAdminBootstrapError(
          'A Super Admin already exists; initial setup is not allowed.',
        )
      }

      const createdUser = await repository.insertUser({
        email,
        passwordHash,
        firstName,
        lastName,
        role: 'super_admin',
        status: 'active',
      }, { queryable: client })

      await auditService.record({
        eventType: 'initial_super_admin_created',
        userId: createdUser.id,
        success: true,
        metadata: { role: 'super_admin' },
      }, { queryable: client })

      return createdUser
    })

    output(`Initial Super Admin created for ${user.email}. Sign in at /admin/login and complete email OTP verification.`)
    return user
  } finally {
    password = ''
    credentials = null
  }
}

export async function main() {
  if (!process.stdin.isTTY || !process.stdout.isTTY || typeof process.stdin.setRawMode !== 'function') {
    throw new InitialSuperAdminBootstrapError('Run this command from an interactive terminal.')
  }

  const repository = createAuthRepository({ pool })
  const auditService = createAuditService({ repository })
  try {
    await createInitialSuperAdmin({
      isTTY: true,
      pool,
      repository,
      auditService,
    })
  } finally {
    await closePool()
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(resolve(process.argv[1])).href) {
  main().catch((error) => {
    if (error instanceof InitialSuperAdminBootstrapError) {
      console.error(error.message)
    } else {
      console.error('Initial Super Admin setup command failed.')
    }
    process.exitCode = 1
  })
}
