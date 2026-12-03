#!/usr/bin/env bash
set -Eeuo pipefail

readonly PROJECT_DIR=/opt/total-stores-management
readonly COMPOSE_FILE="$PROJECT_DIR/docker-compose.yml"
readonly PRODUCTION_OVERRIDE=/etc/total-stores-management/compose.override.yml
readonly RELEASE_OVERRIDE=/etc/total-stores-management/compose.release.yml
readonly STATE_DIR=/var/lib/total-stores-management-deploy
readonly INCOMING_DIR="$PROJECT_DIR/.incoming"
readonly IMAGE_REPOSITORY=ghcr.io/arslanbasharat-o-o/total-stores-accountings
readonly PROJECT_LABEL=total-stores-management
readonly BACKUP_DIR="$STATE_DIR/backups"
readonly BACKUP_FILE="$BACKUP_DIR/pre-deploy.tar"

cleanup_archive=""
backup_stage=""
cleanup() {
  if [[ -n "$cleanup_archive" ]]; then rm -f -- "$cleanup_archive"; fi
  if [[ -n "$backup_stage" ]]; then rm -rf -- "$backup_stage"; fi
}
trap cleanup EXIT

fail() {
  printf 'Deployment helper: %s\n' "$*" >&2
  exit 1
}

require_root() {
  [[ "$EUID" -eq 0 ]] || fail "run this helper through the restricted sudo rule."
}

check_project() {
  [[ -f "$COMPOSE_FILE" ]] || fail "the application Compose file is missing."
  [[ -f "$PROJECT_DIR/.env" ]] || fail "the private application environment file is missing."
  [[ -f "$PRODUCTION_OVERRIDE" ]] || fail "the production Compose override is missing."
  command -v docker >/dev/null || fail "Docker is not installed."
  docker compose version >/dev/null
  install -d -o root -g root -m 0750 "$STATE_DIR"
}

compose() {
  docker compose \
    --project-directory "$PROJECT_DIR" \
    --env-file "$PROJECT_DIR/.env" \
    --file "$COMPOSE_FILE" \
    --file "$PRODUCTION_OVERRIDE" \
    --file "$RELEASE_OVERRIDE" \
    "$@"
}

write_release_override() {
  local image="$1"
  [[ "$image" =~ ^[a-zA-Z0-9._/:@-]+$ ]] || fail "invalid container image reference."
  local temporary="$RELEASE_OVERRIDE.tmp"
  install -o root -g root -m 0640 /dev/null "$temporary"
  printf 'services:\n  app:\n    image: "%s"\n' "$image" > "$temporary"
  mv -f -- "$temporary" "$RELEASE_OVERRIDE"
}

app_container_id() {
  docker ps --all --quiet \
    --filter "label=com.docker.compose.project=$PROJECT_LABEL" \
    --filter "label=com.docker.compose.service=app" | head -n 1
}

check_mounts() {
  local app_id="$1" db_id="$2"
  [[ "$(docker inspect --format '{{range .Mounts}}{{if eq .Destination "/app/storage/uploads"}}{{.Type}}:{{.Name}}{{end}}{{end}}' "$app_id")" == volume:total-stores-management_uploads ]] || fail "unexpected uploads mount."
  [[ "$(docker inspect --format '{{range .Mounts}}{{if eq .Destination "/var/lib/postgresql/data"}}{{.Type}}:{{.Name}}{{end}}{{end}}' "$db_id")" == volume:total-stores-management_pgdata ]] || fail "unexpected database mount."
}

create_backup() {
  local app_id="$1" db_id="$2" sha="$3" backup_dir="$4"
  local db_image
  local database_script='exec "$1" --username="$POSTGRES_USER" --dbname="$POSTGRES_DB" "${@:2}"'
  backup_stage="$(mktemp -d "$backup_dir/.staging.XXXXXXXX")"
  db_image="$(docker inspect --format '{{.Image}}' "$db_id")"
  docker exec "$db_id" bash -ec "$database_script" backup pg_dump --format=custom > "$backup_stage/database.dump"
  # Decode the whole dump, not just its table of contents.
  docker exec -i "$db_id" pg_restore --exit-on-error --file=/dev/null < "$backup_stage/database.dump"
  docker run --rm --network none --read-only --user 0:0 \
    --volumes-from "$app_id:ro" --entrypoint tar "$db_image" \
    -C /app/storage/uploads -cf - . > "$backup_stage/uploads.tar"
  tar -tf "$backup_stage/uploads.tar" >/dev/null
  printf '%s\n' "$sha" > "$backup_stage/deployment-sha"
  (
    cd "$backup_stage"
    sha256sum database.dump uploads.tar deployment-sha > SHA256SUMS
    tar -cf backup.tar database.dump uploads.tar deployment-sha SHA256SUMS
    rm -- database.dump uploads.tar deployment-sha SHA256SUMS
    tar -xf backup.tar
    sha256sum --check --status SHA256SUMS
  )
  mv -fT -- "$backup_stage/backup.tar" "$backup_dir/pre-deploy.tar"
  printf 'Verified PostgreSQL and uploads backup is ready.\n'
}

backup_if_needed() {
  local app_id="$1" db_id="$2" sha="$3" backup_dir="$4"
  local db_image db_rows upload_entries

  # Check exact rows and include account and configuration data.
  db_rows="$(docker exec -i "$db_id" bash -ec \
    'exec psql -X -qAt --set=ON_ERROR_STOP=1 --username="$POSTGRES_USER" --dbname="$POSTGRES_DB"' <<'SQL'
SELECT format('SELECT 1 WHERE EXISTS (SELECT FROM %I.%I);', schemaname, tablename)
FROM pg_catalog.pg_tables
WHERE schemaname = 'public' AND tablename <> '_prisma_migrations'
\gexec
SQL
)"
  db_image="$(docker inspect --format '{{.Image}}' "$db_id")"
  upload_entries="$(docker run --rm --network none --read-only --user 0:0 \
    --volumes-from "$app_id:ro" --entrypoint find "$db_image" \
    /app/storage/uploads -mindepth 1 -print -quit)"

  if [[ -n "$db_rows" || -n "$upload_entries" ]]; then
    create_backup "$app_id" "$db_id" "$sha" "$backup_dir"
  else
    printf 'The database and uploads are empty; no new backup is needed.\n'
  fi
}

wait_for_health() {
  local image="$1"
  local expected_version="${2:-}"
  local expected_sha="${3:-}"
  local attempt container_id
  local -a health_env=()
  [[ -z "$expected_version" ]] || health_env+=(--env "EXPECTED_VERSION=$expected_version")
  [[ -z "$expected_sha" ]] || health_env+=(--env "EXPECTED_SHA=$expected_sha")

  for attempt in $(seq 1 60); do
    container_id="$(app_container_id)"
    if [[ -n "$container_id" ]] && docker exec "${health_env[@]}" \
      "$container_id" node -e '
        fetch("http://127.0.0.1:3000/api/health")
          .then(async (response) => {
            const body = await response.json();
            const ok = response.ok && body.status === "ok" &&
              (!process.env.EXPECTED_VERSION || body.version === process.env.EXPECTED_VERSION) &&
              (!process.env.EXPECTED_SHA || body.revision === process.env.EXPECTED_SHA);
            process.exit(ok ? 0 : 1);
          })
          .catch(() => process.exit(1));
      ' >/dev/null 2>&1; then
      printf 'Application health verified for image %s.\n' "$image"
      return 0
    fi

    if [[ -n "$container_id" ]] && [[ "$(docker inspect --format '{{.State.Status}}' "$container_id" 2>/dev/null || true)" == exited ]]; then
      break
    fi
    sleep 2
  done
  return 1
}

read_state() {
  local state_file="$1"
  [[ -f "$state_file" ]] || return 1
  mapfile -t state < "$state_file"
  [[ "${#state[@]}" -eq 6 ]] || fail "deployment recovery metadata is invalid."
  state_version="${state[0]}"
  state_sha="${state[1]}"
  state_new_image="${state[2]}"
  state_old_id="${state[3]}"
  state_old_ref="${state[4]}"
  state_rollback_ref="${state[5]}"
}

remove_image_if_unused() {
  local image="$1"
  [[ -n "$image" ]] || return 0
  local consumers
  consumers="$(docker ps --all --quiet --filter "ancestor=$image")"
  if [[ -z "$consumers" ]]; then
    docker image rm "$image" >/dev/null 2>&1 || true
  fi
}

restore_previous_app() {
  local state_file="$1"
  local state_key="$2"
  if ! read_state "$state_file"; then
    printf 'No pending rollback state exists for %s.\n' "$state_key"
    return 0
  fi

  write_release_override "$state_rollback_ref"
  if ! compose up --detach --no-build --no-deps app || ! wait_for_health "$state_rollback_ref"; then
    fail "previous application image could not be restored; database migrations were left applied."
  fi

  remove_image_if_unused "$state_new_image"
  remove_image_if_unused "$state_rollback_ref"
  rm -f -- "$state_file"
  printf 'Previous app image restored. Database migrations were not rolled back.\n'
}

deploy_image() {
  local version="$1"
  local sha="$2"
  local checksum="$3"
  [[ "$version" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]] || fail "invalid semantic version."
  [[ "$sha" =~ ^[a-f0-9]{40}$ ]] || fail "invalid source commit."
  [[ "$checksum" =~ ^[a-f0-9]{64}$ ]] || fail "invalid artifact checksum."

  local archive="$INCOMING_DIR/$sha.tar"
  local state_file="$STATE_DIR/release-$sha.state"
  local image="$IMAGE_REPOSITORY:sha-$sha"
  local container_id db_id old_ref old_id rollback_ref image_version image_revision image_source
  cleanup_archive="$archive"
  [[ -f "$archive" && ! -L "$archive" ]] || fail "the uploaded deployment archive is missing or invalid."
  [[ ! -e "$state_file" ]] || fail "this commit already has an unfinished deployment; run rollback or finalize first."
  [[ -z "$(find "$STATE_DIR" -maxdepth 1 -name 'release-*.state' -print -quit)" ]] || fail "another deployment is awaiting health verification."
  printf '%s  %s\n' "$checksum" "$archive" | sha256sum --check --status || fail "the uploaded artifact checksum does not match."

  docker load --input "$archive" >/dev/null
  image_version="$(docker image inspect --format '{{ index .Config.Labels "org.opencontainers.image.version" }}' "$image")"
  image_revision="$(docker image inspect --format '{{ index .Config.Labels "org.opencontainers.image.revision" }}' "$image")"
  image_source="$(docker image inspect --format '{{ index .Config.Labels "org.opencontainers.image.source" }}' "$image")"
  [[ "$image_version" == "$version" && "$image_revision" == "$sha" ]] || fail "image metadata does not match the requested version and commit."
  [[ "$image_source" == "https://github.com/arslanbasharat-o-o/Total-stores-Accountings" ]] || fail "image source label is unexpected."

  container_id="$(app_container_id)"
  [[ -n "$container_id" ]] || fail "the existing application container is missing."
  db_id="$(docker ps --quiet --filter "label=com.docker.compose.project=$PROJECT_LABEL" --filter label=com.docker.compose.service=db)"
  [[ -n "$db_id" && "$db_id" != *$'\n'* ]] || fail "expected exactly one running database container."
  check_mounts "$container_id" "$db_id"
  old_ref="$(docker inspect --format '{{.Config.Image}}' "$container_id")"
  old_id="$(docker inspect --format '{{.Image}}' "$container_id")"
  rollback_ref="total-stores-management:rollback-$sha"
  docker tag "$old_id" "$rollback_ref"
  printf '%s\n%s\n%s\n%s\n%s\n%s\n' \
    "$version" "$sha" "$image" "$old_id" "$old_ref" "$rollback_ref" \
    > "$state_file.tmp"
  chmod 0600 "$state_file.tmp"
  mv -f -- "$state_file.tmp" "$state_file"

  # Pause writes so PostgreSQL and the uploaded files represent the same app state.
  docker stop --time 60 "$container_id" >/dev/null
  backup_if_needed "$container_id" "$db_id" "$sha" "$BACKUP_DIR"
  write_release_override "$image"
  if ! compose up --detach --no-build --no-deps app; then
    printf 'New container did not start; restoring its previous app image.\n' >&2
    restore_previous_app "$state_file" "$sha"
    return 1
  fi
  if ! wait_for_health "$image" "$version" "$sha"; then
    printf 'New container did not pass versioned health checks; restoring its previous app image.\n' >&2
    restore_previous_app "$state_file" "$sha"
    return 1
  fi

  printf 'Application is healthy internally; public health verification is still pending.\n'
}

finalize_deployment() {
  local sha="$1"
  [[ "$sha" =~ ^[a-f0-9]{40}$ ]] || fail "invalid source commit."
  local state_file="$STATE_DIR/release-$sha.state"
  read_state "$state_file" || fail "there is no pending deployment to finalize for this commit."

  local live_container live_id new_id
  live_container="$(app_container_id)"
  [[ -n "$live_container" ]] || fail "the application container is missing during finalization."
  live_id="$(docker inspect --format '{{.Image}}' "$live_container")"
  new_id="$(docker image inspect --format '{{.Id}}' "$state_new_image")"
  [[ "$live_id" == "$new_id" ]] || fail "the live application image changed before finalization."
  check_mounts "$live_container" "$(compose ps --quiet db)"
  wait_for_health "$state_new_image" "$state_version" "$state_sha" || fail "application health changed before finalization."

  local candidate id reference
  while IFS=' ' read -r id reference; do
    [[ -n "$id" && -n "$reference" ]] || continue
    if [[ "$reference" == "$IMAGE_REPOSITORY":sha-* || "$reference" == total-stores-management:rollback-* || ( "$id" == "$state_old_id" && "$reference" == total-stores-management-app:* ) ]]; then
      [[ "$id" == "$live_id" ]] && continue
      candidate="$(docker ps --all --quiet --filter "ancestor=$id")"
      [[ -n "$candidate" ]] && continue
      docker image rm "$reference" >/dev/null 2>&1 || true
    fi
  done < <(docker image ls --no-trunc --format '{{.ID}} {{.Repository}}:{{.Tag}}')

  rm -f -- "$state_file"
  printf 'Health-verified application finalized. At most one verified backup is retained.\n'
}

main() {
  require_root
  umask 077
  check_project
  install -d -o root -g root -m 0700 "$BACKUP_DIR"
  exec 9>"$STATE_DIR/deploy.lock"
  flock --exclusive --wait 300 9 || fail "another operation holds the deployment lock."
  find "$BACKUP_DIR" -mindepth 1 -maxdepth 1 -type d -name '.staging.*' -exec rm -rf -- {} +
  local action="${1:-}"
  shift || true
  case "$action" in
    deploy)
      [[ "$#" -eq 3 ]] || fail "deploy requires version, commit SHA, and artifact checksum."
      deploy_image "$1" "$2" "$3"
      ;;
    rollback)
      [[ "$#" -eq 1 ]] || fail "rollback requires the deployment commit SHA."
      [[ "$1" =~ ^[a-f0-9]{40}$ ]] || fail "invalid source commit."
      restore_previous_app "$STATE_DIR/release-$1.state" "$1"
      ;;
    finalize)
      [[ "$#" -eq 1 ]] || fail "finalize requires the deployment commit SHA."
      finalize_deployment "$1"
      ;;
    *)
      fail "supported actions are deploy, rollback, and finalize."
      ;;
  esac
}

if [[ "${BASH_SOURCE[0]}" == "$0" ]]; then
  main "$@"
fi
