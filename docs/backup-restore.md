# Backup & restore guide

Two things must be backed up together:

1. The **PostgreSQL database** (all records; stores relative paths to files).
2. The **storage directory** (`STORAGE_DIR`, default `./storage/uploads`) which
   holds uploaded bank statements and salary files.

Back up the database and the storage directory as a **matched pair** — a
database row that points at a missing file (or vice versa) is an inconsistency.

---

## 1. Back up the database with `pg_dump`

Custom format is recommended: it is compressed and supports selective and
parallel restore.

```bash
# Custom format (recommended)
pg_dump \
  --format=custom \
  --no-owner \
  --dbname="postgresql://user:password@host:5432/total_stores" \
  --file="total_stores_$(date +%Y%m%d_%H%M%S).dump"
```

Plain SQL (human-readable, larger):

```bash
pg_dump \
  --format=plain \
  --no-owner \
  --dbname="postgresql://user:password@host:5432/total_stores" \
  > "total_stores_$(date +%Y%m%d_%H%M%S).sql"
```

Schema-only (for structure reference):

```bash
pg_dump --schema-only \
  --dbname="postgresql://user:password@host:5432/total_stores" \
  --file=total_stores_schema.sql
```

### Inside Docker Compose

```bash
docker compose exec -T db \
  pg_dump --format=custom --no-owner -U totalstores -d total_stores \
  > "total_stores_$(date +%Y%m%d_%H%M%S).dump"
```

---

## 2. Back up the storage directory

For a local filesystem deployment:

```bash
tar -czf "storage_$(date +%Y%m%d_%H%M%S).tar.gz" -C "$STORAGE_DIR" .
```

For the named `uploads` volume in Docker Compose:

```bash
docker compose run --rm --no-deps --entrypoint tar app \
  -czf - -C /app/storage/uploads . \
  > "storage_$(date +%Y%m%d_%H%M%S).tar.gz"
```

Store the dump and the archive in the **same backup set** (same timestamp) so
they can be restored together.

---

## 3. Restore procedure

Restore into a fresh database, then restore the files.

### 3a. Database (custom format)

```bash
# Create an empty database
createdb -h host -U user total_stores_restore

# Restore
pg_restore \
  --clean --if-exists --no-owner \
  --dbname="postgresql://user:password@host:5432/total_stores_restore" \
  total_stores_YYYYMMDD_HHMMSS.dump
```

### 3b. Database (plain SQL)

```bash
psql "postgresql://user:password@host:5432/total_stores_restore" \
  < total_stores_YYYYMMDD_HHMMSS.sql
```

### 3c. Storage files

For a local filesystem deployment, restore to the exact same path configured
as `STORAGE_DIR`:

```bash
mkdir -p /srv/totalstores/storage/uploads
tar -xzf storage_YYYYMMDD_HHMMSS.tar.gz -C /srv/totalstores/storage/uploads
```

For the Compose named volume, stream the archive into the mounted volume:

```bash
cat storage_YYYYMMDD_HHMMSS.tar.gz | \
  docker compose run --rm --no-deps -i --entrypoint tar app \
  -xzf - -C /app/storage/uploads
```

### 3d. Point the app at the restored data

1. Update `DATABASE_URL` to the restored database.
2. Ensure `STORAGE_DIR` matches the restored directory.
3. Start the app and verify: log in, open a payable with an attachment, and
   open a bank statement — the files should download.

### 3e. Inside Docker Compose

```bash
docker compose exec -T db \
  pg_restore --clean --if-exists --no-owner -U totalstores -d total_stores \
  < total_stores_YYYYMMDD_HHMMSS.dump

cat storage_YYYYMMDD_HHMMSS.tar.gz | \
  docker compose run --rm --no-deps -i --entrypoint tar app \
  -xzf - -C /app/storage/uploads

docker compose restart app
```

---

## 4. Verify a backup

A backup is not a backup until you have restored it.

- **Database:** restore into a scratch database and run `psql ... -c "SELECT count(*) FROM \"Payable\";"` (and a few other tables) to confirm row counts.
- **Files:** `tar -tzf storage_YYYYMMDD_HHMMSS.tar.gz | head` and check that
  `statements/` and `salaries/` entries are present and non-zero.
- **Pairing:** spot-check that a statement's `storedPath` exists in the
  restored storage tree.

---

## 5. Retention

The data model defaults `documents.retentionYears` to 7, but the app has no
retention settings screen or automated deletion job. Choose backup retention
for your operational and legal requirements. A practical schedule:

| Backup | Frequency | Retention |
| --- | --- | --- |
| Database (custom format) | Daily | 30 daily |
| Database | Weekly | 12 weekly |
| Database | Monthly | 7 years (finance retention) |
| Storage directory | Daily (incremental if possible) | Match the database backup set |
| Pre-deploy snapshot | On every release | Until the next successful release + 30 days |

Also take an **ad-hoc backup before** risky operations: schema migrations,
`db push`, bulk imports, and any manual data fix.

---

## 6. Automating backups

Example cron entry (run as a service user; logs to a file):

```cron
# Daily at 02:15 — database + storage, matched timestamps
15 2 * * * /usr/local/bin/totalstores-backup.sh >> /var/log/totalstores-backup.log 2>&1
```

`totalstores-backup.sh` (sketch):

```bash
#!/usr/bin/env bash
set -euo pipefail
TS="$(date +%Y%m%d_%H%M%S)"
OUT="/srv/backups/totalstores/$TS"
mkdir -p "$OUT"

pg_dump --format=custom --no-owner \
  --dbname="$DATABASE_URL" --file="$OUT/db.dump"

tar -czf "$OUT/storage.tar.gz" -C "$STORAGE_DIR" .

# Optional: encrypt and ship off-host
# gpg --symmetric --cipher-algo AES256 "$OUT/db.dump"
# aws s3 cp --recursive "$OUT" "s3://your-bucket/totalstores/$TS/"
```

Encrypt off-site copies and keep credentials out of the script (use a secrets
manager or environment injection).
