#!/usr/bin/env bash
set -Eeuo pipefail

repo_root="$(git rev-parse --show-toplevel)"
cd "$repo_root"

branch="$(git branch --show-current)"
if [[ "$branch" != "main" ]]; then
  printf 'Refusing deployment: expected branch main, found %s.\n' "$branch" >&2
  exit 1
fi

if [[ -n "$(git status --porcelain)" ]]; then
  printf 'Refusing deployment: the server checkout has local changes.\n' >&2
  exit 1
fi

git fetch --prune origin main
if ! git merge-base --is-ancestor HEAD origin/main; then
  printf 'Refusing deployment: local main contains commits that are not on origin/main.\n' >&2
  exit 1
fi

git pull --ff-only origin main
docker compose up --detach --build app
docker compose ps app
