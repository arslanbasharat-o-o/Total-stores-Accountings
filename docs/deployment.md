# Deployment guide

How to run Total Stores Management locally, with Docker Compose, and in
production.

## GitHub update and deployment workflow

The public repository keeps `main` as its only long-lived branch. Open a
short-lived `codex/...` branch and pull request for each change. The `CI and
production delivery` workflow runs migration safety checks, dependency audit,
lint, typecheck, tests, production Docker build, container health/version smoke
check, and CodeQL. The production job depends on successful `checks` and CodeQL
jobs from the same workflow run and commit. CI also rehearses restoring a
PostgreSQL dump and uploaded file using disposable data.

After a pull request merges to `main`, CI builds one Docker image tagged with
that full commit SHA. It saves the image into a short-lived GitHub Actions
artifact and records a SHA-256 checksum plus a version/revision manifest. The
production job verifies all three, transfers that image to the VPS, and does not
build from a server checkout or pull a floating image tag. Production deploys
are guarded by the repository variable `PRODUCTION_DEPLOY_ENABLED`; keep it
unset or `false` until the first-deployment plan is approved.

The only job using the GitHub `production` Environment is `deploy`, so each
release creates one production deployment record. After the server and public
health endpoint report the exact package version and commit SHA, a later job
creates the matching `vX.Y.Z` tag and GitHub Release for a prepared version.
Routine updates keep the package version and are tracked by their commit SHA.
A failed check, image
checksum, migration, startup, or health/version check blocks that release.

### Production setup and required secret

The live app is `https://totalmanagement.txparts.io` on Hostinger KVM 4 at
`179.236.228.119`. Its Compose project is `/opt/total-stores-management`, with
an existing Nginx port override at
`/etc/total-stores-management/compose.override.yml`. The database volume
`total-stores-management_pgdata` and uploads volume
`total-stores-management_uploads` are persistent and must remain attached.

Before enabling deployment:

1. Review and approve the first-deployment plan in the task conversation.
2. Generate a dedicated Ed25519 SSH key pair. Keep its private key out of the
   repository:

   ```bash
   ssh-keygen -q -t ed25519 -N '' \
     -C 'github-actions-total-stores-production' \
     -f ~/.ssh/total-stores-production
   ```

3. Copy `scripts/install-production-deploy-agent.sh` and
   `scripts/production-deploy-agent.sh` to a temporary directory on the VPS,
   copy `~/.ssh/total-stores-production.pub` there, and run the installer as
   root with the public-key path. It creates `totalstores-deploy`, which is not
   added to the Docker group and can use `sudo` only for the validation-based
   app deploy helper.
4. Create the GitHub Environment named `production`, limit it to protected
   branches, and add one environment secret:
   `PRODUCTION_SSH_PRIVATE_KEY` (the dedicated private key). For example:

   ```bash
   gh secret set PRODUCTION_SSH_PRIVATE_KEY \
     --repo arslanbasharat-o-o/Total-stores-Accountings \
     --env production < ~/.ssh/total-stores-production
   ```

5. Keep repository variable `PRODUCTION_DEPLOY_ENABLED` set to `false` until
   the first-deployment plan is approved and the target, account, secret, and
   pinned host key are verified. Then set it to `true`. The host key is tracked
   in `.github/deploy/production_known_hosts`; the workflow never uses
   `ssh-keyscan` or accepts an unverified key.

No database credentials, `.env` values, OpenAI key, or volume path are required
in GitHub. Compose continues to read the existing server `.env`; deployment
does not replace it. The SSH private key is the only GitHub Environment secret.

### Data safety, failure recovery, and retries

The deployment job never runs `docker compose down`, removes a volume, runs a
Docker prune command, or changes the database or uploads volume. It copies the
temporary image archive into the app's `.incoming` directory and removes that
archive after deployment. Cleanup only targets unused images from this app's
image repository and its superseded app image; it checks for containers using
each image first.

Before migrations run, the helper confirms both named volume mounts and stops
only the application so uploads and database rows can be captured together.
PostgreSQL stays running. This introduces a short maintenance window. The
helper checks for persisted application rows and uploaded files, including
accounts and settings. A completely empty database and uploads volume need no
new backup. Otherwise, it dumps PostgreSQL, reads the full dump with
`pg_restore`, archives the
read-only uploads mount, and verifies both files against their checksums.
It atomically replaces its previous verified backup at
`/var/lib/total-stores-management-deploy/backups/pre-deploy.tar` after the new
backup passes verification. The file is root-only and remains on the VPS.

A backup failure blocks deployment and triggers application recovery. Both
successful and failed deployments retain the latest verified backup. Once the
public endpoint reports the expected version and commit, finalization rechecks
the app and its mounts and removes unused app images. Backup cleanup is limited
to this helper's staging files and replacement of the previous verified backup.

The pending Prisma migration adds nullable fields, a table, and permission rows.
CI rejects edits to historical migrations and common destructive or rewriting
SQL. Review migrations for backward compatibility before merging. Automatic
rollback restores the previous app image. It leaves applied database migrations
in place. For a database recovery, stop the app, extract the backup in a private
directory, run `sha256sum --check SHA256SUMS`, and first restore the dump and
uploads into isolated recovery targets. Preserve the server's existing
encryption key and review any writes made after the backup before replacing
live data.

On a deployment failure, the workflow attempts the same app-only rollback. If a
run is interrupted while it awaits the public check, an administrator can use
the restricted account to restore the recorded previous image:

```bash
ssh -i <deploy-private-key> \
  -o StrictHostKeyChecking=yes \
  -o UserKnownHostsFile=.github/deploy/production_known_hosts \
  totalstores-deploy@179.236.228.119 \
  'sudo -n /usr/local/sbin/total-stores-deploy rollback <40-character-commit-sha>'
```

To retry, open **Actions → CI and production delivery** and rerun the failed
jobs for the original run; this reuses that run's exact SHA and artifact while
it remains available. If its two-day artifact has expired, run the workflow
manually on `main` to build and verify the current `main` commit again. A
release tag is created only after a successful deployment.

### First-time server setup

1. Clone the public repository on the server and create its private `.env` from
   `.env.example`:

   ```bash
   git clone https://github.com/arslanbasharat-o-o/Total-stores-Accountings.git /opt/total-stores-management
   cd /opt/total-stores-management
   cp .env.example .env
   ```

   Set the production database, `SESSION_SECRET`, `SETTINGS_ENCRYPTION_KEY`,
   `APP_URL`, and bootstrap credentials. OpenAI can be configured in Settings;
   `OPENAI_API_KEY` remains available as a server-managed override.
2. Start the database and initialize an empty database as described in the
   Docker Compose section below. Keep the `.env`, database volume, and upload
   volume outside Git.

### Local update flow

```bash
git switch main
git pull --ff-only origin main
git switch -c codex/short-description
# make changes
npm run lint
npm run typecheck
npm test
git add <changed-files>
git commit -m "Catch duplicate statements before they double dip"
git push -u origin codex/short-description
```

Write a clean, specific, lightly witty commit subject in sentence case: 5–10
words, under 60 characters, no `feat:` or `fix:` prefix, and no trailing
period. Name the actual change, avoid generic wording, and do not reuse jokes.
CI checks the measurable rules for pull request titles and commit subjects.
Squash merges must use an explicit title and subject that follow the same rule.
For the full agent instructions and examples, see [AGENTS.md](../AGENTS.md).
Wait for both `checks` and `CodeQL` to pass before merging. The production
workflow handles deployment after merge when its enable variable is true.

### Versioning and releases

The application version lives in `package.json` and `package-lock.json`; CI
checks that both stay in sync. Use Semantic Versioning and record user-facing
changes under **Unreleased** in [CHANGELOG.md](../CHANGELOG.md). For a release:

1. Bump the version in both package files.
2. Move the release notes into `## [X.Y.Z] - YYYY-MM-DD` in the changelog.
3. Merge the release pull request to `main` after both required checks pass.
4. The workflow creates the `vX.Y.Z` tag and GitHub Release after the exact
   commit is healthy in production.

---

## 1. Local (bare Node)

### Prerequisites

- Node.js 22.11+ (LTS) and npm
- PostgreSQL 14+ (local server or Docker)
- `openssl` (for generating a session secret)

### Steps

```bash
cp .env.example .env
# edit .env: DATABASE_URL, SESSION_SECRET, APP_URL, BOOTSTRAP_ADMIN_EMAIL, BOOTSTRAP_ADMIN_PASSWORD

createdb total_stores            # or create it via psql

npm install

npm run db:generate              # generate the Prisma client
npm run db:deploy                # apply committed migrations
npm run bootstrap                # create the workspace and first admin

npm run dev                      # http://localhost:3000/login
```

For a production-shaped local run:

```bash
npm run build
npm start                        # next start -p 3000
```

### Migrations vs `db push`

This repository includes a versioned initial PostgreSQL migration. Use
`npm run db:push` for local development; use `npm run db:deploy` or
`prisma migrate deploy` for production deployments so schema changes are
reviewable and ordered.

---

## 2. Docker Compose

The repo provides `Dockerfile` (multi-stage) and `docker-compose.yml`
(`db` + `app`, plus a one-time `bootstrap` profile).

```bash
# 1. Set a real session secret
export SESSION_SECRET="$(openssl rand -base64 48)"
export SETTINGS_ENCRYPTION_KEY="$(openssl rand -hex 32)"
export POSTGRES_PASSWORD="$(openssl rand -hex 32)"
# set BOOTSTRAP_ADMIN_EMAIL and BOOTSTRAP_ADMIN_PASSWORD in .env
export APP_URL="https://finance.example.com"
export MAX_UPLOAD_MB="50"

# 2. Build and start
docker compose up -d --build

# 3. Initialize the empty database once with the administrator credentials
docker compose --profile bootstrap run --rm bootstrap

# 4. Follow startup (apply committed migrations, then start Next.js)
docker compose logs -f app

# 5. Open the app
open http://localhost:3000/login
```

### What happens on `app` startup

```sh
npx prisma migrate deploy && npm start
```

The container waits for the database healthcheck, applies committed migrations,
then serves the production build. Review migration SQL and take a database
backup before deploying schema changes.

### Initial workspace and administrator setup

```bash
docker compose --profile bootstrap run --rm bootstrap
```

Before running this command, set `BOOTSTRAP_ADMIN_EMAIL` and a strong
`BOOTSTRAP_ADMIN_PASSWORD` in `.env`. The workspace uses USD and the
America/Chicago time zone by default.
Setup refuses to run if application records already exist. It creates built-in
roles, permissions, settings, categories, a workspace and its first
administrator. It creates no stores, employees, vendors, payables, payments or
bank statement data.

### Stop / clean up

```bash
docker compose down              # stop, keep volumes
docker compose down -v           # stop and DELETE the database volume
```

---

## 3. Production hardening

1. **Secrets.** Generate a strong `SESSION_SECRET` and `SETTINGS_ENCRYPTION_KEY`;
   never reuse the Compose defaults. Store both outside the image and git.
   Keep `SETTINGS_ENCRYPTION_KEY` backed up separately from the database because
   it encrypts API keys saved in Settings. OpenAI can be configured by an admin
   in Settings or through the server-only `OPENAI_API_KEY` override. The models
   can be selected with `OPENAI_STATEMENT_MODEL` and `OPENAI_MATCH_MODEL`; both
   default to `gpt-6.2-sol`. Without a key, local parsing and deterministic
   matching continue to work.
2. **Database.** Use a managed PostgreSQL instance (or a dedicated host) with
   backups, TLS, a non-superuser application role and network restrictions.
3. **Initial setup.** Provide the administrator email and password in a secret
   manager or a protected `.env` file. The workspace defaults to USD and
   America/Chicago. Run bootstrap only on an empty application database; it does
   not create sample financial records.
4. **TLS.** Terminate TLS at a reverse proxy or load balancer (§4). The session
   cookie is marked `Secure` automatically when `NODE_ENV=production`, so the
   app must be served over HTTPS.
5. **Non-root.** The image runs as the unprivileged `nextjs` user.
6. **Uploads.** Mount a persistent, access-controlled volume at the storage
   path; it contains private documents.
7. **Least privilege.** Give Store Managers only their stores, keep separation
   of duties on, and keep `reconciliation.autoConfirmHigh` only if you accept
   high-confidence auto-confirmation.
8. **Update base images.** Rebuild regularly to pick up patched Node/Postgres
   images.
9. **Do not expose Postgres.** Remove the `5432` port mapping from Compose in
   production.

---

## 4. Reverse proxy

Terminate TLS at the proxy and forward to the app on port 3000. Increase the
request body limit to match the upload cap (`MAX_UPLOAD_MB`, default 25 MB).

### nginx

```nginx
server {
    listen 443 ssl http2;
    server_name finance.example.com;

    ssl_certificate     /etc/letsencrypt/live/finance.example.com/fullchain.pem;
    ssl_certificate_key /etc/letsencrypt/live/finance.example.com/privkey.pem;

    client_max_body_size 50m;   # >= MAX_UPLOAD_MB

    location / {
        proxy_pass         http://127.0.0.1:3000;
        proxy_http_version 1.1;
        proxy_set_header   Host              $host;
        proxy_set_header   X-Real-IP         $remote_addr;
        proxy_set_header   X-Forwarded-For   $proxy_add_x_forwarded_for;
        proxy_set_header   X-Forwarded-Proto $scheme;
        proxy_set_header   Upgrade           $http_upgrade;
        proxy_set_header   Connection        "upgrade";
        proxy_read_timeout 120s;
    }
}

server {
    listen 80;
    server_name finance.example.com;
    return 301 https://$host$request_uri;
}
```

### Caddy

```caddy
finance.example.com {
    encode zstd gzip
    request_body {
        max_size 50MB   # >= MAX_UPLOAD_MB
    }
    reverse_proxy 127.0.0.1:3000
}
```

Caddy provisions and renews certificates automatically.

---

## 5. Persistent storage

Two things must survive container/host replacement:

1. **PostgreSQL data.** Use a managed database, or a Docker named volume
   (`pgdata` in the provided Compose file). Never keep the only copy inside an
   ephemeral container.
2. **Uploaded documents.** `STORAGE_DIR` holds bank statements and salary files
   on a private path. The provided Compose setup uses a durable named `uploads`
   volume at `/app/storage/uploads`, owned by the non-root app user. If you use
   another container platform, mount writable, private, backed-up storage at
   the configured `STORAGE_DIR`:

   ```yaml
   volumes:
     - /srv/totalstores/storage/uploads:/app/storage/uploads
   ```

   The database stores *relative* paths into this directory, so keep the same
   mounted path across restarts and restore the directory together with the
   database (see [backup-restore.md](backup-restore.md)).

### Move uploads from the previous Compose bind mount

If an existing deployment used `./storage:/app/storage`, copy its files into
the named volume before starting the updated app. This keeps database file
paths valid:

```bash
docker compose stop app
docker compose build app
tar -czf - -C ./storage/uploads . | \
  docker compose run --rm --no-deps -i --entrypoint tar app \
  -xzf - -C /app/storage/uploads
docker compose up -d app
```

---

## 6. Running migrations

For a fresh database, the initial migration creates the schema. Existing
databases that were created earlier with `prisma db push` need a one-time
baseline before the new Compose startup command can run:

```bash
# Back up the database and confirm the live schema matches the initial migration first.
npx prisma migrate resolve --applied 20261201000000_initial
npm run db:deploy
```

For a fresh or already-baselined database:

```bash
# In CI or a deploy job, before starting new app instances:
npx prisma migrate deploy
npx prisma generate
```

With the provided image:

```bash
docker compose run --rm app npx prisma migrate deploy
```

Use `npx prisma db push` only during local development. Do not baseline a
database until you have checked that its schema matches the initial migration;
baselining records migration history and does not create or repair tables.

### Existing Compose database password

The earlier Compose setup initialized PostgreSQL with the password
`totalstores`. A password change in Compose does not change credentials stored
inside an existing `pgdata` volume. Back up that database before rotating it.
For an old volume, temporarily provide its current password and the session
secret so Compose can start the database service:

```bash
export POSTGRES_PASSWORD='totalstores' # or the password used to initialize this volume
export SESSION_SECRET="$(openssl rand -base64 48)"
docker compose up -d db
docker compose exec db psql -U totalstores -d total_stores
```

At the `psql` prompt, run `\password totalstores`, enter a newly generated
hex password, then quit with `\q`. Set `POSTGRES_PASSWORD` to that same new
password in your shell or `.env` file before starting the app. Do not start the
app until the database role password and Compose setting match.

A typical release order is:

1. Back up the database.
2. Run `prisma migrate deploy`.
3. Deploy the new application image.
4. Smoke-test `/login` and one authenticated page.

---

## 7. Health checks

- **Container healthcheck (built in):**

  ```
  node -e "fetch('http://127.0.0.1:3000/api/health').then(r => process.exit(r.ok ? 0 : 1)).catch(() => process.exit(1))"
  ```

  It polls `/api/health` every 30s after a 40s start period. The endpoint
  returns HTTP 200 only when the app can reach PostgreSQL; it returns 503
  without exposing connection details when the database is unavailable.

- **Compose database healthcheck:** `pg_isready -U totalstores -d total_stores`,
  and `app` starts only after `db` is healthy.

- **External monitoring:** probe `GET /api/health` over HTTPS and expect HTTP
  200. This checks both the web process and a simple PostgreSQL query.

---

## 8. Environment variable checklist

| Variable | Production value |
| --- | --- |
| `NODE_ENV` | `production` |
| `DATABASE_URL` | Managed Postgres with TLS; least-privilege role |
| `SESSION_SECRET` | 48+ random bytes from a secret manager |
| `SETTINGS_ENCRYPTION_KEY` | 32 random bytes in hex; back up separately |
| `APP_URL` | Your HTTPS origin (used for reset links) |
| `SESSION_TTL_HOURS` | e.g. `12` |
| `STORAGE_DIR` | Path on a durable, backed-up volume |
| `MAX_UPLOAD_MB` | Matches the proxy body limit |
| `BOOTSTRAP_ADMIN_EMAIL` / `BOOTSTRAP_ADMIN_PASSWORD` | Set for initial setup |
