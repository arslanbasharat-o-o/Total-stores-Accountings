# Total Stores Management

Accounts payable, employee pay tracking, and bank reconciliation for teams with multiple stores.

## What it does

- Track store expenses, recurring bills, and one-off payables.
- Calculate employee pay from saved hourly rates and hours; import payroll files with a review step.
- Record how a bill was paid, then verify it against uploaded bank statements.
- Review suggested payment matches, exceptions, and financial reports.
- Manage store-scoped access and operational settings.

A payment marked **paid** is an internal record. The reconciliation runner can automatically confirm high-confidence matches with strong evidence and no competing candidate; review the remaining suggestions before confirming them. Cash is tracked with separate evidence and is never bank-verified. The app does not connect to bank feeds, initiate transfers, or calculate payroll taxes.

## Run locally

Requires Node.js 22.11+, npm, and PostgreSQL. For the environment settings, see [.env.example](.env.example).

```bash
cp .env.example .env
# Set DATABASE_URL, SESSION_SECRET, APP_URL, BOOTSTRAP_ADMIN_EMAIL,
# and BOOTSTRAP_ADMIN_PASSWORD in .env.
npm ci
npm run setup
npm run dev
```

Open [http://localhost:3000/login](http://localhost:3000/login). Initial setup creates the first administrator and workspace settings; it does not create demo stores or financial records.

For Docker Compose, production setup, or first-time server deployment, follow the [deployment guide](docs/deployment.md).

## Check changes and deploy

Open a pull request to `main`. Required CI applies database migrations, runs lint, typecheck and tests, builds the app and Docker image, then starts the image against the CI database and checks `/api/health`. Merge only when the required `checks` status passes.

Deployment is a manual server step after `main` is green:

```bash
./scripts/deploy-server.sh
```

The script only updates a clean checkout on `main`. It fast-forwards from GitHub and rebuilds the app with Docker Compose.

## Common commands

| Command | Purpose |
| --- | --- |
| `npm run lint` | Check code style and common errors. |
| `npm run typecheck` | Run TypeScript checks. |
| `npm test` | Run the test suite. |
| `npm run build` | Build the production app. |
| `npm run db:generate` | Generate the Prisma client. |
| `npm run db:deploy` | Apply committed database migrations. |

## Project guides

- [Finance user guide](docs/finance-user-guide.md) — bills, salaries, payments, statements, reconciliation, and reports.
- [Admin guide](docs/admin-guide.md) — access, settings, and available administration tasks.
- [Security guide](docs/security.md) — sessions, roles, data handling, and security limits.
- [Deployment guide](docs/deployment.md) — local setup, Docker, production configuration, and releases.
- [Backup and restore](docs/backup-restore.md) — back up and restore the database and uploaded files together.
- [Changelog](CHANGELOG.md) — upcoming changes and released versions.
