#!/usr/bin/env bash
# Non-negotiable guards — called by `pnpm verify` and by `.github/workflows/ci.yml`.
# Keep the logic here, not duplicated in the workflow. See docs/07-DEVOPS.md § The gate.
set -euo pipefail

root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$root"

fail=0

# --- Correctness-critical tests must not be skipped ---------------------------
# docs/06-ROADMAP.md Phase 5 — answer-secrecy and deadline-enforcement.
# Disabling them silently would remove the only automated protection over that path.
if [ -d backend/src/attempts ]; then
  if grep -rnE '\.(skip|todo)\(' backend/src/attempts backend/src/assessment 2>/dev/null; then
    echo "guards: skipped/todo test found in a correctness-critical module." >&2
    fail=1
  fi
fi

# --- .env.example keys must appear in the Zod env schema ----------------------
# docs/07-DEVOPS.md § Secrets — the template and the schema must not drift.
schema=backend/src/config/env.schema.ts
if [ -f "$schema" ]; then
  while IFS= read -r key; do
    if ! grep -q "\b${key}\b" "$schema"; then
      echo "guards: ${key} is in infra/.env.example but missing from ${schema}" >&2
      fail=1
    fi
  done < <(grep -oE '^[A-Z][A-Z0-9_]*=' infra/.env.example | tr -d '=')
else
  echo "guards: env schema not created yet — skipping env-drift check"
fi

# --- pnpm only ----------------------------------------------------------------
# AGENTS.md — never npm, never yarn.
if ls package-lock.json yarn.lock 2>/dev/null | grep -q .; then
  echo "guards: pnpm is the package manager (AGENTS.md). Remove the stray lockfile." >&2
  fail=1
fi

# --- no :latest under infra/ --------------------------------------------------
# docs/06-ROADMAP.md Phase 0 — every Docker image pinned to an exact tag.
if command -v rg >/dev/null 2>&1; then
  if rg -n ':latest' infra/; then
    echo "guards: found :latest under infra/ — pin exact tags." >&2
    fail=1
  fi
elif grep -RIn ':latest' infra/ >/dev/null 2>&1; then
  grep -RIn ':latest' infra/ >&2 || true
  echo "guards: found :latest under infra/ — pin exact tags." >&2
  fail=1
fi

if [ "$fail" -ne 0 ]; then
  echo "guards: FAILED" >&2
  exit 1
fi

echo "guards: OK"
