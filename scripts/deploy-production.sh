#!/usr/bin/env bash
set -Eeuo pipefail

if [[ "$#" -ne 1 ]]; then
  echo "Usage: deploy-production.sh /path/to/deployment-artifact" >&2
  exit 1
fi

readonly artifact_dir="$(cd -- "$1" && pwd)"
readonly archive="$artifact_dir/production-image.tar"
readonly manifest="$artifact_dir/deployment-manifest.json"
readonly checksum_file="$artifact_dir/production-image.tar.sha256"

for name in DEPLOY_HOST DEPLOY_USER SSH_KEY_PATH SSH_KNOWN_HOSTS APP_VERSION GIT_SHA IMAGE_REF PUBLIC_HEALTH_URL; do
  [[ -n "${!name:-}" ]] || { printf 'Missing required deployment setting: %s\n' "$name" >&2; exit 1; }
done
[[ "$DEPLOY_HOST" == 179.236.228.119 && "$DEPLOY_USER" == totalstores-deploy ]] || {
  echo "The configured deployment target does not match the approved VPS." >&2
  exit 1
}
[[ "$GIT_SHA" =~ ^[a-f0-9]{40}$ && "$APP_VERSION" =~ ^[0-9]+\.[0-9]+\.[0-9]+$ ]] || {
  echo "The deployment version or commit identifier is invalid." >&2
  exit 1
}
[[ -f "$archive" && -f "$manifest" && -f "$checksum_file" ]] || {
  echo "The deployment artifact is incomplete." >&2
  exit 1
}
(cd "$artifact_dir" && sha256sum --check "$checksum_file")

artifact_sha="$(sha256sum "$archive" | cut -d ' ' -f 1)"
jq -e \
  --arg image "$IMAGE_REF" \
  --arg version "$APP_VERSION" \
  --arg revision "$GIT_SHA" \
  --arg checksum "$artifact_sha" \
  '.image == $image and .version == $version and .revision == $revision and .artifactSha256 == $checksum' \
  "$manifest" >/dev/null

readonly remote_archive="/opt/total-stores-management/.incoming/$GIT_SHA.tar"
readonly remote_target="$DEPLOY_USER@$DEPLOY_HOST"
readonly ssh_options=(
  -i "$SSH_KEY_PATH"
  -o BatchMode=yes
  -o IdentitiesOnly=yes
  -o StrictHostKeyChecking=yes
  -o "UserKnownHostsFile=$SSH_KNOWN_HOSTS"
  -o ConnectTimeout=15
  -o ClearAllForwardings=yes
)

deployment_started=false
deployment_finalized=false

remote_command() {
  ssh "${ssh_options[@]}" "$remote_target" "$@"
}

on_exit() {
  local status=$?
  if [[ "$deployment_started" == true && "$deployment_finalized" != true ]]; then
    echo "Production verification did not finish; asking the server to restore its previous app image." >&2
    remote_command "sudo -n /usr/local/sbin/total-stores-deploy rollback $GIT_SHA" || {
      echo "Automatic app rollback could not be confirmed; use the recovery steps in docs/deployment.md." >&2
    }
  fi
  remote_command "rm -f -- '$remote_archive'" >/dev/null 2>&1 || true
  exit "$status"
}
trap on_exit EXIT

scp "${ssh_options[@]}" "$archive" "$remote_target:$remote_archive"
deployment_started=true
remote_command "sudo -n /usr/local/sbin/total-stores-deploy deploy $APP_VERSION $GIT_SHA $artifact_sha"

healthy=false
for attempt in $(seq 1 20); do
  response="$(curl --fail --silent --show-error --max-time 10 "$PUBLIC_HEALTH_URL" 2>/dev/null || true)"
  if printf '%s' "$response" | jq -e \
    --arg version "$APP_VERSION" \
    --arg revision "$GIT_SHA" \
    '.status == "ok" and .version == $version and .revision == $revision' >/dev/null 2>&1; then
    healthy=true
    break
  fi
  sleep 3
done

if [[ "$healthy" != true ]]; then
  echo "The public health endpoint did not report the deployed version and commit." >&2
  exit 1
fi

remote_command "sudo -n /usr/local/sbin/total-stores-deploy finalize $GIT_SHA"
deployment_finalized=true
printf 'Public health and exact app version verified at %s.\n' "$PUBLIC_HEALTH_URL"
