#!/usr/bin/env bash
set -Eeuo pipefail
source "$(dirname -- "${BASH_SOURCE[0]}")/production-deploy-agent.sh"

: "${TEST_DB_CONTAINER:?Use the disposable GitHub Actions PostgreSQL service}"
scratch="$(mktemp -d)"
upload_fixture=total-stores-backup-test-uploads
upload_container=total-stores-backup-test-app
cleanup_fixture() {
  docker rm -f "$upload_container" >/dev/null 2>&1 || true
  docker volume rm "$upload_fixture" >/dev/null 2>&1 || true
  rm -rf -- "$scratch"
}
trap cleanup_fixture EXIT

db_image="$(docker inspect --format '{{.Image}}' "$TEST_DB_CONTAINER")"
docker exec "$TEST_DB_CONTAINER" psql -U postgres -d total_stores_test -v ON_ERROR_STOP=1 \
  -c "CREATE TABLE deploy_backup_probe (payload text); INSERT INTO deploy_backup_probe VALUES ('backup probe');"
docker volume create "$upload_fixture" >/dev/null
docker run --name "$upload_container" --network none --entrypoint sh \
  -v "$upload_fixture:/app/storage/uploads" "$db_image" \
  -ec 'printf "upload probe" > /app/storage/uploads/probe.txt'

backup_if_needed "$upload_container" "$TEST_DB_CONTAINER" "$GITHUB_SHA" "$scratch"
mkdir "$scratch/restore"
tar -xf "$scratch/pre-deploy.tar" -C "$scratch/restore"
cd "$scratch/restore"
sha256sum --check --status SHA256SUMS
docker exec "$TEST_DB_CONTAINER" createdb -U postgres deploy_backup_restore
docker exec -i "$TEST_DB_CONTAINER" pg_restore --exit-on-error -U postgres -d deploy_backup_restore < database.dump
[[ "$(docker exec "$TEST_DB_CONTAINER" psql -U postgres -d deploy_backup_restore -Atc 'SELECT payload FROM deploy_backup_probe')" == 'backup probe' ]]
[[ "$(tar -xOf uploads.tar ./probe.txt)" == 'upload probe' ]]
echo 'Restored PostgreSQL rows and uploaded file from the deployment backup.'
