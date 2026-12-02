# Deployment guide

How to run Total Stores Management locally, with Docker Compose, and in
production.

## GitHub update and deployment workflow

The repository is public on GitHub and `main` is the only long-lived branch.
GitHub protects it with a required pull request and the `checks` status. Each
pull request and every update to `main` runs the `CI` workflow against an
isolated PostgreSQL 16 service:

1. Install the locked dependencies and generate the Prisma client.
2. Apply the committed migrations to the CI database.
3. Run lint, TypeScript checks, and the test suite.
4. Build the production app and Docker image.

Use a short-lived topic branch for each change, merge it after the required
checks pass, and delete it after merge. This keeps `main` as the only maintained
branch. Production deployment remains a deliberate manual step after CI passes;
GitHub does not need SSH access to the production server.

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

### Deploy a green `main`

After the latest `main` run is green in GitHub Actions, connect to the server and
run:

```bash
cd /opt/total-stores-management
./scripts/deploy-server.sh
```

The script only deploys a clean checkout on `main`, fast-forwards it from
`origin/main`, and rebuilds/restarts the app with Docker Compose. The Compose app
startup applies pending Prisma migrations before serving traffic. Review
migration changes and take a database backup before deploying schema changes.
The script does not change `.env` or remove database/upload volumes.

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
Wait for GitHub Actions to finish successfully before merging, then deploy from
the server after the `main` CI run passes.

### Versioning and releases

The application version lives in `package.json` and `package-lock.json`; CI
checks that both stay in sync. Use Semantic Versioning and record user-facing
changes under **Unreleased** in [CHANGELOG.md](../CHANGELOG.md). For a release:

1. Bump the version in both package files.
2. Move the release notes into `## [X.Y.Z] - YYYY-MM-DD` in the changelog.
3. Merge the release pull request to `main` after CI passes.
4. Tag that commit with `vX.Y.Z` and push the tag:

   ```bash
   git tag -a vX.Y.Z -m "Release vX.Y.Z"
   git push origin vX.Y.Z
   ```

The release workflow checks the tag, package versions, changelog entry, and
that the tagged commit is on `main`, then creates the GitHub Release with
generated notes. No release tag is created until a release is prepared.

> GitHub Actions builds the production Docker image and checks its health against
> the CI database after changes reach `main`. The
> deployment server still needs its own startup and health check after release.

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
