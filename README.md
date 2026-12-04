# Total Stores Management

Accounts payable, employee pay tracking, and bank reconciliation for teams with multiple stores.

## What it does

- Track store expenses, recurring bills, and one-off payables.
- Calculate employee pay from saved hourly rates and hours; import payroll files with a review step.
- Record how a bill was paid, then verify it against uploaded bank statements.
- Review suggested payment matches, exceptions, and financial reports.
- Manage store-scoped access and operational settings.
- Order store supplies and estimate demand from order history.

A payment marked **paid** is an internal record. The reconciliation runner can automatically confirm high-confidence matches with strong evidence and no competing candidate; review the remaining suggestions before confirming them. Cash is tracked with separate evidence and is never bank-verified. The app does not connect to bank feeds, initiate transfers, or calculate payroll taxes.

## Import store and accounting data

Open **Stores → Upload sheet** and review the suggested columns. When a workbook
has a visible Master tab, the app opens it first. One store row can add the location,
rent, landlord, utility and bank details. The review lists missing Store IDs.
Use **Stores → Filters → Missing Store ID** to find those stores again.

Imports save the fields you supply. Rows that need a required field before they
can create a bill, payment, salary entry, or bank transaction are saved separately
for review. Open the same upload window to download the saved rows, complete the
missing details, and upload them. Only the user who saved the file can access it.
Store rent and utility information can be used when setting up recurring bills
once their billing dates and amounts are known.

## Record payments and order supplies

In **Payments → Record payment**, select existing bills or choose **New expense**.
When you choose a store, its payment and landlord details are available in the
form. Staff with the right permissions can update them and attach PDF, PNG, or
JPEG proof. **Payments → Upload sheet** includes separate templates for store
payment details and payment records.

In **Settings → Users & access**, assign the **Store Supplies User** role and
the stores the employee can order for. Finance can add catalog items and fulfill
or cancel orders in **Store supplies**. Reports estimate daily and monthly usage
from non-cancelled orders. Each store's 30- and 60-day forecasts appear after 30
calendar days of order history.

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

Open a pull request to `main`. CI runs migration safety checks, lint, typecheck,
tests, dependency auditing, CodeQL, and a production-image health check. A merge
to `main` builds one commit-specific image artifact. Production deploys that
artifact only when CI and CodeQL pass for the same commit and the
`PRODUCTION_DEPLOY_ENABLED` repository variable is `true`. The deploy job checks
the public health endpoint and exact version before creating the matching GitHub
release. See [the deployment guide](docs/deployment.md) for setup and recovery.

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
