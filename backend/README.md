# Carepoint Backend

A small Express API for Carepoint. It provides HTTP health checks, a read-only
specialty catalogue, a public doctor directory, patient registration with email
verification, patient login/logout with server-side sessions, password reset,
and read-only access to the signed-in patient's own profile and appointments.

Doctor workspaces, admin and account-management APIs, and appointment booking
(create, cancel, reschedule) are not implemented yet. The PostgreSQL schema,
specialty seed, and auth migrations are provided separately and are never
applied by npm scripts.

- **Runtime:** Node.js 24 LTS recommended for development and deployment
- **Framework:** Express 5
- **Database:** PostgreSQL via the official [`pg`](https://www.npmjs.com/package/pg) package (`node-postgres`)
- **Modules:** ES modules (`"type": "module"`)

## 1. Install PostgreSQL on Windows

Use the official installer:

1. Download it from <https://www.postgresql.org/download/windows/> (the EDB
   installer is the recommended option).
2. Run the installer and pick an install directory (the default
   `C:\Program Files\PostgreSQL\<version>` is fine).
3. Keep the default port **5432** — the backend expects it unless you set
   `PGPORT`.
4. Choose a superuser password and **remember it**. You need it for the
   administrator steps below (creating the application role and the database).
   The backend does not connect as the superuser; it connects as
   `carepoint_app`, whose password you set in the next section.
5. Leave *Stack Builder* unchecked when it offers extra components.

> The installer normally registers a Windows service named
> `postgresql-x64-<version>` and starts it automatically. You can verify with
> `services.msc` or `Get-Service postgresql*` in PowerShell.

Alternatively, with [winget](https://learn.microsoft.com/windows/package-manager/winget/):

```powershell
winget install PostgreSQL.PostgreSQL.18
```

## 2. Create a local Carepoint database

Open **SQL Shell (psql)** from the Start menu (or `psql -U postgres` from a
prompt where `psql` is on the PATH) and run:

```sql
-- A dedicated login for the app (use your own password):
CREATE ROLE carepoint_app WITH LOGIN PASSWORD 'your-local-password';

-- The database the backend connects to. postgres keeps ownership, matching the
-- verified live setup; the app role owns the tables it creates.
CREATE DATABASE carepoint OWNER postgres;

-- Switch to the new database, then let the application role create and use
-- objects in the public schema. These grants are needed because public belongs
-- to the database owner (postgres), and PostgreSQL 15+ no longer grants CREATE
-- on public to every role by default.
\connect carepoint
GRANT CONNECT ON DATABASE carepoint TO carepoint_app;
GRANT USAGE, CREATE ON SCHEMA public TO carepoint_app;
```

Confirm the database exists:

```sql
\l
```

Four migrations exist and must be applied in order:

- `migrations/0001_initial_schema.sql` — base schema.
- `migrations/0002_seed_specialties.sql` — specialty catalogue seed data.
- `migrations/0003_auth.sql` — adds server-side login sessions, email and phone
  verification codes, password-reset records, admin email-code login
  challenges, optional TOTP two-factor with one-time recovery codes for patients
  and doctors, authentication/security audit events, and administrator-managed
  doctor invitations. It deliberately creates no administrator account,
  password, session, or secret, so the first Super Admin needs a separate
  controlled bootstrap.
- `migrations/0004_auth_roles_and_account_management.sql` — adds the
  `super_admin` role while preserving patient, doctor, and admin; a terminal
  `deleted` state with an anonymization marker that prevents PII from being
  reintroduced; administrator invitations restricted to the admin role; doctor
  professional approval and qualifications; pending doctor professional-change
  requests; account deletion requests; and the `bookable_doctors` view plus
  `doctor_booking_eligible()`. Its header states that authorization is not
  enforced in the database and that every backend path inserting an appointment
  must call   `doctor_booking_eligible()` inside the same transaction as that
  insert.
- `migrations/0005_auth_session_two_factor_ordering_fix.sql` — removes only
  the invalid session constraint that required Admin OTP verification time to
  be at or after session creation. The application still requires successful
  OTP verification and rejects future-dated 2FA timestamps.

Apply `0001`, `0002`, `0003`, `0004`, then `0005`. `0003` requires `0001` to be
applied and recorded in `schema_migrations`, `0004` requires `0003` (and
therefore `0001` and `0002`), and `0005` requires `0001` through `0004` plus
the expected constraint definition to be recorded and present. Matching
rollback scripts are present for `0001` through `0004`; `0005` intentionally
has no rollback because restoring the invalid constraint would reject valid
Admin sessions. These are manual database operations: neither `npm start` nor
`npm run dev` applies migrations. Review the migration and rollback files
before anyone applies them to a database.

Apply the migrations as `carepoint_app`, not as `postgres`: every migration and
rollback file includes a `psql -U carepoint_app` command. The role must own the
tables it creates, because later migrations add columns and constraints to them
with `ALTER TABLE`, which only the owner can do.

## Create the initial Super Admin

After applying migration `0004_auth_roles_and_account_management`, an authorized
operator can create the first Super Admin from the backend directory:

```powershell
npm run create-initial-super-admin
```

The command requires an interactive terminal. It prompts for the person's full
name and email, then requests a password without echoing the typed characters.
It validates the password with the existing password policy and stores only an
Argon2id hash. Inside a transaction, it acquires a PostgreSQL advisory lock,
checks that migration 0004 is recorded in `schema_migrations`, refuses if any
Super Admin already exists, inserts an active `super_admin` account, and records
an `initial_super_admin_created` audit event. Any failure rolls the transaction
back. The command creates no session and cannot be used as a public registration
flow.

Use this command only for initial setup. If a Super Admin already exists, it
refuses to create another initial account. The new account must sign in through
the existing Admin login at `/admin/login` with its email and password, then
complete the emailed one-time verification code before a session is created.

## 3. Configure the environment

```powershell
cd backend
Copy-Item .env.example .env
```

Then edit `.env` and set real local values. `.env.example` is a template, not a
working configuration: the backend validates the values under **Required before
startup** below and exits with an error instead of listening when one is missing
or malformed.

### Required before startup (some variables only in production)

| Variable                    | Meaning                                                    | Local default |
| --------------------------- | ---------------------------------------------------------- | ------------- |
| `SMTP_HOST`                 | Outbound SMTP hostname                                     | —             |
| `SMTP_PORT`                 | SMTP port; `465` requires `SMTP_SECURE=true`, `587` requires `false` | —    |
| `SMTP_SECURE`               | `true` or `false`; cross-checked against ports `465` and `587` only | —      |
| `SMTP_USER`                 | SMTP account, also used as the `From` address              | —             |
| `SMTP_APP_PASSWORD`         | SMTP app password                                          | —             |
| `AUTH_OTP_HMAC_KEY_VERSION` | Version of the active verification-code signing key; `1` is an example, there is no fallback | — |
| `AUTH_OTP_HMAC_SECRET`      | Base64 signing secret for that key (see below)             | —             |
| `CAREPOINT_FRONTEND_URL`    | Base URL for emailed password-reset links; required in production (see below) | `http://localhost:5173` outside production |

Outside production `CAREPOINT_FRONTEND_URL` falls back to
`http://localhost:5173`; in production it has no fallback and the server refuses
to start without it.

### PostgreSQL and HTTP

Unset values fall back to the defaults shown; a database is not required for the
process to start.

| Variable     | Meaning                             | Local default   |
| ------------ | ----------------------------------- | --------------- |
| `PORT`       | HTTP port the API listens on        | `5050`          |
| `PGHOST`     | PostgreSQL host                     | `localhost`     |
| `PGPORT`     | PostgreSQL port                     | `5432`          |
| `PGDATABASE` | Database name                       | `carepoint`     |
| `PGUSER`     | Login role                          | `carepoint_app` |
| `PGPASSWORD` | Password for that role (local only) | —               |

### Optional

| Variable                      | Meaning                                                                                            | Default                                                       |
| ----------------------------- | -------------------------------------------------------------------------------------------------- | ------------------------------------------------------------- |
| `NODE_ENV`                    | `production` enables `Secure` session cookies and removes the localhost frontend-origin fallback   | unset                                                         |
| `AUTH_OTP_HMAC_PREVIOUS_KEYS` | JSON object of retained key version to base64 secret, so codes issued before a rotation still verify | unset                                                         |
| `AUTH_OTP_LENGTH`             | Verification-code length, `6`–`10` digits                                                          | `6`                                                           |

Notes:

- `.env` is **gitignored**; `.env.example` holds placeholders only. Never put
  real credentials in `.env.example`, source code, or commits.
- If `PGPASSWORD` is unset, `pg` sends no password and relies on the server's
  authentication method. `peer` authentication is a Unix-socket method and is
  **not used on Windows**; a local Windows install normally uses password
  authentication (`scram-sha-256`), so set `PGPASSWORD` for `carepoint_app`
  (or use a `pgpass` file).
- Both `npm start` and `npm run dev` load `.env` from the current backend
  directory using Node's `--env-file` option. Create the file before running
  either script; environment variables already set by the process take
  precedence over values in `.env`.
- Copying `.env.example` unchanged does **not** give you a running server. The
  OTP secret must be replaced with a generated value, or startup fails.

### Verification-code signing secret

`AUTH_OTP_HMAC_SECRET` must be canonical base64 that decodes to **at least 32
bytes**. Generate one and paste it into `.env`:

```powershell
node -e "console.log(require('node:crypto').randomBytes(32).toString('base64'))"
```

The keyring is loaded during startup, before the listener opens. A missing or
malformed value raises `OtpKeyConfigurationError` and the process exits, so the
placeholder in `.env.example` must be replaced.

When rotating keys, increment `AUTH_OTP_HMAC_KEY_VERSION` and move the previous
key into `AUTH_OTP_HMAC_PREVIOUS_KEYS`; codes already issued stay verifiable
while the old key is retained.

### SMTP credentials

The five `SMTP_*` values are format-checked at startup. Port `465` requires
`SMTP_SECURE=true` and port `587` requires `SMTP_SECURE=false`; no other port is
constrained by that pairing rule. Format-valid placeholders allow the process to
start, but no verification or password-reset email can be delivered until the
values identify a real mailbox. Connection, TLS and authentication are probed
once at startup: success is logged as `smtp_transport_verify_ok`, and a failure
is logged as `smtp_transport_verify_failed` and does not stop the server.

### Password-reset link origin

`CAREPOINT_FRONTEND_URL` must be a bare HTTP(S) origin: scheme, host, and
optional port, with no path, query, or hash. A value such as
`http://localhost:5173/app` is rejected during startup. It defaults to
`http://localhost:5173` outside production, but in production there is no
fallback and the server refuses to start until the variable is set.

## 4. Start the backend

```powershell
cd backend
npm install     # first time only
npm start       # loads .env, then runs src/server.js
# or, with auto-restart while editing:
npm run dev
```

Startup validates SMTP, verification-code signing, and the password-reset link
origin before it opens the listener, so a missing or malformed `SMTP_*` value or
`AUTH_OTP_HMAC_SECRET` makes `npm start` exit with an error rather than listen.
The same applies in production when `CAREPOINT_FRONTEND_URL` is unset. See
section 3.

You should see:

```

======================================
       CAREPOINT BACKEND STATUS
======================================
Backend status: RUNNING
Backend URL: http://localhost:5050
Health check: http://localhost:5050/api/health
Database health: http://localhost:5050/api/health/db

Checking PostgreSQL connection...
PostgreSQL status: CONNECTED
Database: carepoint
Connection check: 4 ms
======================================

```

On shutdown (Ctrl+C) the server stops accepting requests and closes the
database pool cleanly. Startup checks database connectivity but leaves the API
running if PostgreSQL is unavailable.

## 5. Check the API and database health

**API liveness** — always available, no database needed:

```
GET http://localhost:5050/api/health
200 {"status":"ok","service":"carepoint-backend","message":"Carepoint's backend is running.","timestamp":"..."}
```

**Database connectivity** — performs a short `SELECT 1` probe:

```
GET http://localhost:5050/api/health/db
```

- PostgreSQL reachable:

  ```
  200 {"status":"ok","connected":true,"latencyMs":3,"target":{"host":"localhost","port":5432,"database":"carepoint"}}
  ```

- PostgreSQL not reachable (server stopped, wrong credentials, missing database):

  ```
  503 {"status":"unavailable","connected":false,"message":"database is not accepting connections (is PostgreSQL running?)","latencyMs":2001,"target":{...}}
  ```

The `/db` endpoint never returns passwords, connection strings, or raw driver
errors, and the API keeps running normally while the database is down.

## 6. Available API endpoints

### Public (no session required)

- `GET /api/health` — liveness response; does not require PostgreSQL.
- `GET /api/health/db` — PostgreSQL connectivity check; returns HTTP 503 when
  the database is unavailable.
- `GET /api/specialties` — read-only specialty catalogue, ordered
  case-insensitively by name.
- `GET /api/doctors` — read-only directory of active doctors, with their
  specialties.
- `GET /api/doctors/:id` — one public doctor profile by doctor account id.

### Authentication (`/api/auth`)

- `POST /api/auth/register` — `202` with a generic message; never reveals
  whether an address is already registered.
- `POST /api/auth/verify-email` — `200` verified; `400` invalid, expired, or
  attempt limit reached; `409` already verified.
- `POST /api/auth/resend-verification` — `202` with the same generic message.
- `POST /api/auth/login` — `200` with the session user; sets the session
  cookies. Requires `patient` role.
- `GET /api/auth/session` — `200` with the current session user. Mounted for the
  `patient` role only.
- `POST /api/auth/logout` — `204`; revokes the session and clears both cookies.
- `POST /api/auth/forgot-password` — `202` with a generic message.
- `POST /api/auth/reset-password` — `200` on success; `400` invalid or already
  used; `410` expired.

### Patient data (`/api/patient`, session required)

- `GET /api/patient/profile` — the signed-in patient's own profile only.
- `GET /api/patient/appointments` — the signed-in patient's own appointments
  only.

Notes:

- State-changing requests on authenticated routes must echo the CSRF token in
  the `X-CSRF-Token` header; the value is read from the
  `carepoint_session_csrf` cookie. A missing or incorrect token is rejected with
  `403`. Today that means `POST /api/auth/logout`, plus any future
  `/api/patient` write endpoints.
- The public authentication endpoints — `register`, `verify-email`,
  `resend-verification`, `login`, `forgot-password`, and `reset-password` — do
  not require the CSRF header.
- Repeated attempts are rate limited per route and answer with `429` plus
  `Retry-After`.
- Only patients can sign in today. Doctor workspaces and admin or
  account-management endpoints are not implemented, and there is no
  two-factor endpoint yet.

## 7. Authentication and sessions

- **Login.** `POST /api/auth/login` verifies the password with Argon2id and
  creates a server-side session row. The response returns a public user object
  (`role: 'PATIENT'`); the session itself is carried by cookies only.
- **Cookies.** `carepoint_session` is `HttpOnly`, scoped to `path=/api`, and
  `SameSite=Lax`; it is marked `Secure` only when `NODE_ENV=production`.
  `carepoint_session_csrf` is intentionally readable by JavaScript, scoped to
  `path=/`, and is echoed back in the `X-CSRF-Token` header.
- **Lifetimes.** A session lasts 24 hours. With `rememberMe` it lasts 30 days
  and the cookie is persistent (`Expires`); otherwise it is a browser-session
  cookie that disappears when the browser closes.
- **CSRF.** Every state-changing request on an authenticated route is checked
  against a hash stored with the session; a missing or incorrect token returns
  `403`. A revoked or expired session is rejected earlier by the session lookup
  and returns `401`, and the public authentication endpoints do not require the
  header at all.
- **Session eligibility.** `GET /api/auth/session` and `/api/patient/*` require
  the `patient` role. The middleware accepts `patient`, `doctor`, `admin` and
  `super_admin`, requires a verified email for patients and doctors, and
  requires a completed two-factor step for admin roles.
- **Current limitation.** `createSession()` refuses admin roles (it reports that
  admin sessions need the protected email 2FA workflow, which does not exist
  yet), and login is patient-only. A doctor or admin therefore cannot obtain a
  session today.
- **Logout.** `POST /api/auth/logout` revokes the session row and clears both
  cookies.

## 8. Project structure

```
backend/
├── .env.example               # placeholder configuration (no secrets)
├── .gitignore                 # ignores .env, node_modules, logs
├── package.json
├── package-lock.json
├── migrations/
│   ├── 0001_initial_schema.sql
│   ├── 0001_rollback.sql
│   ├── 0002_seed_specialties.sql
│   ├── 0002_rollback.sql
│   ├── 0003_auth.sql
│   ├── 0003_auth_rollback.sql
│   ├── 0004_auth_roles_and_account_management.sql
│   └── 0004_auth_roles_and_account_management_rollback.sql
├── test/                      # node:test suites; fake pools, no live database
└── src/
    ├── server.js              # entry point: composes auth runtime, listen, shutdown
    ├── app.js                 # Express app: JSON parsing, routes, 404, error handler
    ├── routes/
    │   ├── health.routes.js          # liveness and database health
    │   ├── specialties.routes.js     # public specialty catalogue
    │   ├── doctors.routes.js         # public doctor directory and profile
    │   ├── patientAuth.routes.js     # registration, verification, login, reset
    │   └── patientData.routes.js     # signed-in patient profile and appointments
    ├── auth/
    │   ├── patientAuthRuntime.js     # composes auth services at startup
    │   ├── authMiddleware.js         # session authentication and role checks
    │   ├── authRepository.js         # parameterized auth queries
    │   ├── patientAuthService.js     # password login and session identity
    │   ├── patientRegistrationService.js
    │   ├── passwordResetService.js
    │   ├── sessionService.js         # lifetimes, revocation, CSRF validation
    │   ├── sessionCookies.js         # session and CSRF cookie attributes
    │   ├── secureTokens.js           # token generation and hashing
    │   ├── otp.js                    # verification codes and HMAC keyring
    │   ├── password.js               # Argon2id hashing and policy
    │   ├── commonPasswords.js
    │   ├── verificationEmail.js      # verification email template
    │   ├── passwordResetEmail.js     # reset email template
    │   ├── emailSender.js            # validated message delivery
    │   ├── smtpTransport.js          # SMTP adapter with startup self-check
    │   ├── auditService.js           # allowlisted auth audit events
    │   ├── patientDataService.js     # patient profile and appointment mapping
    │   └── patientDataRepository.js  # session-scoped patient reads
    ├── db/
    │   ├── pool.js            # PostgreSQL connection pool (env-driven)
    │   ├── healthCheck.js     # safe connectivity probe
    │   └── transaction.js     # BEGIN/COMMIT/ROLLBACK helper
    └── middleware/
        ├── notFound.js            # JSON 404 for unknown routes
        ├── errorHandler.js        # centralized error handling
        └── requestRateLimiter.js  # per-route rate limiting
```
