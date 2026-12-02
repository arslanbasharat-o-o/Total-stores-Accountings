# Total Stores Management

Accounts payable and bank reconciliation for teams managing bills, payroll,
payments and bank activity across multiple stores.

- **Stack:** Next.js 15 (App Router) · React 19 · TypeScript · Prisma · PostgreSQL
- **Money:** stored as **integer minor units (cents)** everywhere — never floats
- **Access:** role-based, store-scoped, with separation of duties
- **Reconciliation:** deterministic scoring engine with human confirmation

---

## Overview

Each store incurs recurring expenses (rent, internet, alarm, electricity),
salaries, and one-off bills. Finance needs to answer three separate questions
about every one of them, and the system keeps them deliberately distinct:

1. **Was the obligation raised?** (a payable exists, with the right amount)
2. **Was it marked paid?** (an internal payment was recorded)
3. **Did the bank actually process it?** (a matching bank transaction was found)

The first two are claims made inside the app. Only the third is independent
evidence. Cash is the exception: cash has no bank trail, so it is verified
against retained evidence and is **never** counted as a bank-verified payment.

---

## Feature list

| Screen | What it does |
| --- | --- |
| **Dashboard** | Shows payable totals, overdue bills, payment verification and reconciliation work. The header notification inbox surfaces recorded payments missing from a covering bank statement. |
| **Payables** | Create and maintain bills, enter variable amounts, add adjustments, cancel bills and record payments. |
| **Payments** | Record payments across bills, approve or reverse them, and verify cash with evidence. |
| **Salaries** | Calculate hourly pay from saved employee rates and hours, preview a salary file and create salary records and payables. |
| **Recurring expenses** | Maintain recurring templates and generate payables for a selected period. |
| **Statements** | Upload a statement, add its source, review transactions and match recorded payments. |
| **Reconciliation** | Review suggested matches, match transactions manually, reverse confirmed matches and resolve exceptions. |
| **Reports** | View payable, aging, expense matrix, store profile and monthly comparison reports; export supported reports to XLSX. |
| **Stores and employees** | Maintain store and employee records used by payables and salary imports. |
| **Settings** | Configure the supported company defaults, upload limits and reconciliation rules. |
| **Profile** | View the signed-in account and change its password. |

Vendor and category records are used as form options, but there are no in-app
editors for them. The data model also contains companies, roles, audit records
and attachments; dedicated management screens for those records are not
available.

---

## The three-stage lifecycle

Money moves through three states, tracked by three independent fields on each
payable. They are **not** the same thing, and the system never collapses them.

| Stage | Field | Meaning | Set by |
| --- | --- | --- | --- |
| 1. Obligation | `obligationStatus` | `AWAITING_AMOUNT` → `UPCOMING` → `DUE` → `OVERDUE` (or `CANCELLED`) | Due dates, recurring generation, variable-amount entry |
| 2. Marked paid | `paymentStatus` | `UNPAID` → `PARTIALLY_PAID` → `PAID` / `OVERPAID` / `REVERSED` | Recording internal payments |
| 3. Bank verified | `bankStatus` | `UNRECONCILED` → `PARTIALLY_RECONCILED` → `RECONCILED` | Confirmed reconciliation match against an imported bank transaction |

**Cash evidence is separate.** A cash payment can never reach `RECONCILED`; it
reaches `CASH_EVIDENCE_VERIFIED` only after an operator records evidence notes,
and it does not create a bank match.

The reconciliation engine will only auto-confirm a match when it is
**high-confidence**, the amount is **exact**, there is **strong evidence**
(check number, reference, store code, vendor/employee name or account number),
and neither side is ambiguous (no competing near-equal candidates). Everything
else becomes a suggestion for a human. Amount agreement alone is never enough.

---

## Architecture

```
Browser ──HTTPS──► Next.js 15 (App Router, route handlers under /api)
                        │
                        ├─ React Server/Client Components  (UI + dashboard)
                        ├─ src/server/services/*           (domain logic)
                        │      payables · payments · salary · statements
                        │      reconciliation · exceptions · reports
                        └─ Prisma Client ──► PostgreSQL
                                              + private uploads volume
```

- **Money** is integer cents (`Int`/`BigInt`-safe arithmetic helpers in `src/lib/money.ts`).
- **Salary calculation** uses hours × the employee's saved hourly rate when net pay is blank. Fixed salaries use the saved monthly amount. Overtime pay, bonuses and deductions adjust the base; a supplied net amount stays authoritative. The app does not calculate payroll taxes.
- **Sessions** are opaque random tokens; only a SHA-256 hash is stored, the
  token lives in an `httpOnly`, `SameSite=Lax` cookie (secure in production).
- **Imports** are always two-phase: *preview* (parse, map, validate, detect
  duplicates) then *confirm* (persist), so bad files never write half a period.
- Storage is a private directory (`STORAGE_DIR`), never a public URL.
- `next.config.ts` enables `output: "standalone"`; the provided Docker image
  intentionally also keeps the full build + Prisma CLI so it can run schema
  commands at startup.

### Tech stack

| Layer | Choice |
| --- | --- |
| Framework | Next.js `15.5.29` (App Router, React Server Components) |
| UI | React `19`, Tailwind CSS, TanStack Table, Recharts, lucide-react |
| Language | TypeScript `5.7` (strict) |
| Database | PostgreSQL (`postgres:16-alpine` in Compose) |
| ORM | Prisma `6` (`prisma` CLI + `@prisma/client`) |
| Auth | `bcryptjs` password hashing and opaque, hashed database sessions |
| Files | `exceljs` (XLSX read/write), `papaparse` (CSV) |
| Tests | `vitest` |
| Runtime | Node.js 22 LTS (Alpine in Docker) |

---

## Quick start (local)

### Prerequisites

- **Node.js 22.11+** (LTS) and npm
- **PostgreSQL 14+** running locally (or use the Docker `db` service)
- `openssl` available if you want to generate a session secret

### 1. Configure environment

```bash
cp .env.example .env
```

Edit `.env` and set at least `DATABASE_URL`, `SESSION_SECRET`, and `APP_URL`.
Generate a secret with:

```bash
openssl rand -base64 48
```

### 2. Create the database

```bash
createdb total_stores     # or: psql -c 'CREATE DATABASE total_stores;'
```

### 3. Install and set up the workspace

```bash
npm install
npm run db:generate       # generate the Prisma client
npm run db:deploy         # apply the committed migrations
npm run bootstrap         # create the workspace and first administrator
```

> `db:push` is convenient for local development. The repository includes a
> versioned initial migration, and Docker deployments apply committed
> migrations with `npm run db:deploy`. Initial setup requires the administrator
> email and password in `.env`; it uses USD and America/Chicago and creates no
> sample business data.

### 4. Run the app

```bash
npm run dev
# http://localhost:3000/login
```

Initial setup reads the administrator email and password from `.env`. It is a
one-time operation and refuses to run when application records already exist.
The workspace uses USD and the America/Chicago time zone. After setup, add the
stores, employees, vendors and expenses in the app.

---

## Environment variables

| Variable | Required | Default | Description |
| --- | --- | --- | --- |
| `DATABASE_URL` | ✅ | — | PostgreSQL connection string (`?schema=public`). |
| `SESSION_SECRET` | ✅ | — | 32+ char secret for signing session material. Generate with `openssl rand -base64 48`. |
| `APP_URL` | ✅ | `http://localhost:3000` | Public origin, used for absolute links (e.g. password reset). |
| `SESSION_TTL_HOURS` | — | `12` | Session lifetime in hours. |
| `STORAGE_DIR` | — | `./storage/uploads` | Private directory for uploaded statements and salary files. |
| `MAX_UPLOAD_MB` | — | `25` | Maximum upload size in megabytes. |
| `BOOTSTRAP_ADMIN_EMAIL` | first setup | — | Email address for the first administrator. |
| `BOOTSTRAP_ADMIN_PASSWORD` | first setup | — | Initial password; must meet the app's password policy. |

---

## Scripts

All scripts come from `package.json`:

| Script | Command | Purpose |
| --- | --- | --- |
| `npm run dev` | `TZ=America/Chicago next dev -p 3000` | Development server using the workspace time zone. |
| `npm run build` | `TZ=America/Chicago next build` | Production build. |
| `npm start` | `TZ=America/Chicago next start -p 3000` | Serve the production build using the workspace time zone. |
| `npm run lint` | `eslint .` | ESLint. |
| `npm run typecheck` | `tsc --noEmit` | Type-check without emitting. |
| `npm run db:generate` | `prisma generate` | Generate the Prisma client. |
| `npm run db:migrate` | `prisma migrate dev` | Create/apply a migration (creates `prisma/migrations`). |
| `npm run db:deploy` | `prisma migrate deploy` | Apply committed migrations (production). |
| `npm run db:push` | `prisma db push` | Push the schema without migrations. |
| `npm run bootstrap` | `TZ=America/Chicago tsx prisma/bootstrap.ts` | Create built-in roles, defaults, the workspace and first administrator on an empty database. |
| `npm run db:reset` | `prisma migrate reset --force` | Drop and re-apply migrations. It does not create sample data. |
| `npm run setup` | `prisma generate && prisma migrate deploy && npm run bootstrap` | Apply migrations and perform first-run setup. |
| `npm run test` | `TZ=America/Chicago vitest run` | Run the test suite once. |
| `npm run test:watch` | `vitest` | Run tests in watch mode. |

---

## Docker quick start

The repository includes a multi-stage `Dockerfile` and a `docker-compose.yml`
with PostgreSQL. Docker was **not** executed as part of producing this
documentation — the commands below are the supported way to run it.

```bash
# 1. Provide a real session secret (do not ship the default)
export SESSION_SECRET="$(openssl rand -base64 48)"
export POSTGRES_PASSWORD="$(openssl rand -hex 32)"

# 2. Set the first administrator email and password in .env
#    (BOOTSTRAP_ADMIN_EMAIL, BOOTSTRAP_ADMIN_PASSWORD)

# 3. Build and start the database + app
docker compose up -d --build

# 4. Initialize an empty database once; this adds no stores or transactions
docker compose --profile bootstrap run --rm bootstrap

# 5. Watch the app come up (it runs `prisma migrate deploy` before `npm start`)
docker compose logs -f app

# 6. Open the login page
open http://localhost:3000/login
```

- The `db` service is `postgres:16-alpine` with a `pg_isready` healthcheck and a
  named `pgdata` volume.
- The `app` service waits for the database to be healthy, applies committed
  migrations with `npx prisma migrate deploy`, then runs `npm start`.
- Uploaded documents persist in the named `uploads` volume, writable by the
  non-root app user.
- Set `POSTGRES_PASSWORD` and `SESSION_SECRET`; Compose uses these to build the
  private database connection. Override `APP_URL`, `MAX_UPLOAD_MB`,
  and the `BOOTSTRAP_*` values through `.env` before running first-time setup.

See **[docs/deployment.md](docs/deployment.md)** for production hardening,
reverse proxy configuration and the migration runbook.

---

## Project structure

```
.
├── Dockerfile                     # multi-stage production image
├── docker-compose.yml             # db + app (+ one-time bootstrap profile)
├── .dockerignore
├── next.config.ts                 # standalone output, 25 MB server-action limit
├── package.json                   # scripts + dependencies
├── prisma/
│   ├── schema.prisma              # full data model (money as Int cents)
│   └── bootstrap.ts               # built-in roles and workspace first-run setup
├── docs/
│   ├── finance-user-guide.md
│   ├── admin-guide.md
│   ├── deployment.md
│   ├── backup-restore.md
│   └── security.md
├── src/
│   ├── app/
│   │   ├── (app)/                 # authenticated shell + dashboard
│   │   ├── api/                   # REST route handlers (all modules)
│   │   ├── login/                 # public pages
│   │   ├── forgot-password/
│   │   └── reset-password/
│   ├── components/                # shared UI (app shell, forms, tables)
│   ├── lib/                       # constants, money, dates, auth, settings
│   │   └── auth/                  # session, access control, password policy
│   └── server/
│       ├── services/              # domain logic (payables, reconciliation, …)
│       ├── import/                # tabular parsing + column mapping
│       ├── storage.ts             # private file storage
│       └── upload.ts              # upload validation
└── storage/                       # runtime uploads (git-ignored, volume)
```

---

## Testing

The test suite runs once with Vitest. Integration tests use a dedicated
PostgreSQL database and truncate its tables before each scenario, so never point
`TEST_DATABASE_URL` at development or production data.

```bash
npm run test
npm run typecheck
npm run lint
npm run build
```

The test setup uses `TEST_DATABASE_URL` when provided. Its local fallback is
`postgresql://arslanbasharat@localhost:5432/total_stores_test?schema=public`.
Create that test database and apply the Prisma schema before running integration
tests.

Coverage includes money parsing, dates, status derivation, reconciliation
scoring, payables, payments, bank statement imports, salary calculation and
in-app bank verification notifications. Tests exercise service and unit
behavior; they do not cover browser workflows, API route handlers, responsive
layouts, external email delivery or Docker runtime behavior.

GitHub Actions runs the migrations, lint, typecheck, tests, production build, and
Docker image build on every push and pull request to `main`. Merge only after
`CI / checks` passes. Once `main` is green, deploy from the server with
`./scripts/deploy-server.sh`. See **[docs/deployment.md](docs/deployment.md)** for
the branch, server access, and deployment steps.

---

## Known limitations

- **Password recovery:** there is no email delivery or administrator reset
  screen. Development can show a reset URL; production password recovery is
  unavailable until an email or administrator recovery workflow is added.
- **Administration:** the app has no company, user, role, permission or
  audit-log management screens. Settings expose a limited set of operational
  controls. Payment alerts appear in the in-app inbox; email and push delivery
  are not configured. Vendor and category records are form choices without
  in-app editors.
- **Period close:** the app does not provide a close/reopen workflow.
- **Statements:** there is no external bank feed. The statement screen accepts
  CSV and Excel files; PDF import is not exposed.
- **Recurring work:** payables are generated manually from the Recurring
  expenses screen. There is no scheduled background job.
- **Currency:** amounts use one currency per company. Foreign-exchange
  conversion and multi-currency reporting are not implemented.
- **Two-factor authentication:** the data model has a flag, but no enrollment
  or verification flow is implemented.
- **File storage:** uploads use local `STORAGE_DIR`; object storage is not
  implemented.
- **Container verification:** the local workspace has no Docker daemon, so the
  Docker image is not built locally. GitHub Actions now builds it on every CI
  run; the server-side container runtime still needs verification on the target
  host.

---

## Security notes

- **Auth:** login issues an opaque 256-bit token; only its SHA-256 hash is
  stored. The cookie is `httpOnly`, `SameSite=Lax`, and `Secure` in production.
- **Passwords:** bcrypt (cost 12) and a policy requiring ≥10 chars with upper,
  lower, digit and symbol. Failed logins are counted and lock the account.
- **Roles & scoping:** five roles (Super Admin, Finance Manager, Accountant,
  Store Manager, Auditor); per-role permissions; store managers only see
  assigned stores.
- **Separation of duties:** approval/reconciliation permissions are separated
  from data-entry permissions, and the Accountant role cannot independently
  verify bank matches.
- **Never auto-verified by amount alone:** reconciliation requires exact amount
  **and** strong evidence **and** no ambiguity before auto-confirming.
- **Cash evidence rule:** cash can only reach `CASH_EVIDENCE_VERIFIED` with
  recorded evidence; it never becomes `RECONCILED` and never creates a bank match.
- **Uploads:** allow-listed extensions, size-capped (`MAX_UPLOAD_MB`), stored
  privately, and never served from a public URL.
- **Audit:** financial, access and configuration actions are written to
  `AuditLog` with before/after values.

Full details in **[docs/security.md](docs/security.md)**.

---

## Documentation

- [Finance user guide](docs/finance-user-guide.md) — payables, salary import,
  statements, reconciliation and reports.
- [Admin guide](docs/admin-guide.md) — current administration and access
  limitations.
- [Deployment](docs/deployment.md) — local, Docker Compose, production
  hardening, reverse proxy, migrations and health checks.
- [Backup & restore](docs/backup-restore.md) — `pg_dump`/`pg_restore` and
  storage-directory backup.
- [Security](docs/security.md) — sessions, password policy, roles, separation
  of duties and audit logging.
