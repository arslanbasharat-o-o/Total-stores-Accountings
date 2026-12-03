#!/usr/bin/env bash
set -Eeuo pipefail

if [[ "$EUID" -ne 0 ]]; then
  echo "Run this one-time setup as root." >&2
  exit 1
fi
if [[ "$#" -ne 1 || ! -f "$1" ]]; then
  echo "Usage: install-production-deploy-agent.sh /path/to/deploy-key.pub" >&2
  exit 1
fi

readonly deploy_user=totalstores-deploy
readonly project_dir=/opt/total-stores-management
readonly script_dir="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
readonly public_key_file="$1"

ssh-keygen -lf "$public_key_file" >/dev/null
read -r key_type key_data _ < "$public_key_file"
[[ "$key_type" == ssh-ed25519 && "$key_data" =~ ^[A-Za-z0-9+/]+={0,2}$ ]] || {
  echo "Provide one valid Ed25519 public key." >&2
  exit 1
}
[[ -f "$project_dir/docker-compose.yml" && -f /etc/total-stores-management/compose.override.yml ]] || {
  echo "The existing Total Stores production Compose files were not found." >&2
  exit 1
}
[[ -f "$project_dir/.env" ]] || {
  echo "The existing private application environment file was not found." >&2
  exit 1
}
for protected_file in \
  "$project_dir/docker-compose.yml" \
  "$project_dir/.env" \
  /etc/total-stores-management/compose.override.yml; do
  [[ "$(stat -c '%u' "$protected_file")" == 0 ]] || {
    echo "Expected root-owned production configuration: $protected_file" >&2
    exit 1
  }
done
directory_mode="$(stat -c '%a' "$project_dir")"
(( (8#$directory_mode & 0022) == 0 )) || {
  echo "The application directory must not be writable by group or other users." >&2
  exit 1
}

if ! id "$deploy_user" >/dev/null 2>&1; then
  useradd --create-home --home-dir "/home/$deploy_user" --shell /bin/bash "$deploy_user"
fi
passwd --lock "$deploy_user" >/dev/null
install -d -o "$deploy_user" -g "$deploy_user" -m 0700 "/home/$deploy_user/.ssh"
printf 'restrict %s %s\n' "$key_type" "$key_data" > "/home/$deploy_user/.ssh/authorized_keys"
chown "$deploy_user:$deploy_user" "/home/$deploy_user/.ssh/authorized_keys"
chmod 0600 "/home/$deploy_user/.ssh/authorized_keys"

install -d -o "$deploy_user" -g "$deploy_user" -m 0700 "$project_dir/.incoming"
install -o root -g root -m 0750 \
  "$script_dir/production-deploy-agent.sh" \
  /usr/local/sbin/total-stores-deploy

printf '%s ALL=(root) NOPASSWD: /usr/local/sbin/total-stores-deploy\n' "$deploy_user" \
  > /etc/sudoers.d/totalstores-deploy
chmod 0440 /etc/sudoers.d/totalstores-deploy
visudo -cf /etc/sudoers.d/totalstores-deploy

install -d -o root -g root -m 0750 /var/lib/total-stores-management-deploy
printf 'Restricted deployment account installed. It is not in the Docker group.\n'
