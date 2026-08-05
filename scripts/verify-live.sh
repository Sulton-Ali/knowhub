#!/usr/bin/env bash
# Live Compose Postgres schema tests — not part of `pnpm verify` (docs/07-DEVOPS.md).
set -euo pipefail

root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$root"

export KNOWHUB_LIVE_DB=1

read_database_url_from_file() {
  local file=$1
  local line value
  line=$(grep -E '^DATABASE_URL=' "$file" | head -1 || true)
  if [ -z "$line" ]; then
    return 1
  fi
  value="${line#DATABASE_URL=}"
  value="${value#"${value%%[![:space:]]*}"}"
  value="${value%"${value##*[![:space:]]}"}"
  if [[ $value == \"*\" && $value == *\" ]]; then
    value="${value:1:${#value}-2}"
  elif [[ $value == \'*\' && $value == *\' ]]; then
    value="${value:1:${#value}-2}"
  fi
  export DATABASE_URL="$value"
}

if [ -z "${DATABASE_URL:-}" ]; then
  if [ -f infra/.env ]; then
    read_database_url_from_file infra/.env || true
  fi
  if [ -z "${DATABASE_URL:-}" ] && [ -f infra/.env.example ]; then
    read_database_url_from_file infra/.env.example || true
  fi
fi

if [ -z "${DATABASE_URL:-}" ]; then
  echo "verify-live: DATABASE_URL is required." >&2
  echo "  Start Compose: pnpm dev:infra" >&2
  echo "  Migrate:       pnpm --filter backend db:migrate" >&2
  echo "  Or set DATABASE_URL in the environment or infra/.env" >&2
  exit 1
fi

pnpm --filter @knowhub/backend test:live
