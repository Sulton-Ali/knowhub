#!/usr/bin/env bash
# Non-negotiable guards — called by `pnpm verify` and by `.github/workflows/ci.yml`.
# Keep the logic here, not duplicated in the workflow. See docs/07-DEVOPS.md § The gate.
set -euo pipefail

root="$(cd "$(dirname "${BASH_SOURCE[0]}")/.." && pwd)"
cd "$root"

fail=0
integration_suites_skipped=0

# --- Integration suites must not silently skip -------------------------------
# Every Testcontainers-backed integration suite under backend/src (auth, content,
# library, assessment, search, taxonomy, users, media, health, db/schema, testing —
# 21 files as of Phase 5) calls `isContainerRuntimeAvailable()` and, when Docker
# (or a compatible runtime) is unreachable, calls `context.skip()` on each of its own
# tests. That per-test skip is correct and stays — a developer without Docker must
# still be able to run the unit suite. But it means `pnpm test` exits 0 whether those
# suites ran real assertions against Postgres/Redis/Meilisearch/MinIO or ran none at
# all, and a `pnpm verify` Done-when claim (docs/06-ROADMAP.md, e.g. Phase 5's four
# bolded integration tests) needs to know which one happened.
#
# This check re-probes the same runtime the suites check, using testcontainers'
# `getContainerRuntimeClient()` directly — the exact function
# `isContainerRuntimeAvailable()` (backend/src/testing/infra-containers.ts) wraps.
# Today that wrapper is a 4-line try/catch around this same call, so there is nothing
# to diverge on — but it is a deliberate mirror, not a shared import: if
# `isContainerRuntimeAvailable()` ever grows an env override or an extra fallback,
# this probe will not pick it up on its own and must be updated to match.
#
# `getContainerRuntimeClient()` has no timeout of its own — with the daemon stopped
# it rejects fast, but a frozen daemon or a stale socket can leave it pending forever,
# and a gate that hangs is worse than one that reports a wrong answer. The
# `Promise.race` below bounds the probe and treats a timeout exactly like an
# unreachable runtime: fail closed, same message.
if [ -d backend ]; then
  container_probe_timeout_ms=30000
  if (cd backend && node -e "
    const timeoutMs = ${container_probe_timeout_ms};
    const probe = require('testcontainers').getContainerRuntimeClient().then(() => 'ok');
    const deadline = new Promise((resolve) => setTimeout(() => resolve('timeout'), timeoutMs));
    Promise.race([probe, deadline])
      .then((result) => process.exit(result === 'ok' ? 0 : 1))
      .catch(() => process.exit(1));
  ") >/dev/null 2>&1; then
    container_runtime_available=1
  else
    container_runtime_available=0
  fi

  if [ "$container_runtime_available" -eq 0 ]; then
    if [ "${KNOWHUB_ALLOW_SKIPPED_INTEGRATION:-}" = "1" ]; then
      integration_suites_skipped=1
      echo "################################################################################" >&2
      echo "# guards: KNOWHUB_ALLOW_SKIPPED_INTEGRATION=1 — container runtime unreachable" >&2
      echo "# or not responding within ${container_probe_timeout_ms}ms." >&2
      echo "# Every Testcontainers-backed integration suite under backend/src just" >&2
      echo "# skipped via context.skip(). THIS RUN IS NOT DONE-WHEN EVIDENCE." >&2
      echo "# It must not be cited to close any docs/06-ROADMAP.md phase, and" >&2
      echo "# /phase-done must not tick a box against it." >&2
      echo "################################################################################" >&2
    else
      echo "guards: container runtime (Docker/Podman) is unreachable, or did not respond" >&2
      echo "guards: within ${container_probe_timeout_ms}ms (frozen daemon / stale socket count as unreachable)." >&2
      echo "guards: every Testcontainers-backed integration suite under backend/src just" >&2
      echo "guards: skipped via context.skip() — 'pnpm test' still exited 0, but a green" >&2
      echo "guards: gate here is NOT evidence any docs/06-ROADMAP.md Done-when bar holds," >&2
      echo "guards: only that the tests never ran (08-AI-WORKFLOW.md § Known failure modes)." >&2
      echo "guards: start Docker (or a compatible runtime) and re-run 'pnpm verify'." >&2
      echo "guards: for a laptop-only run with no runtime available, opt in explicitly:" >&2
      echo "guards:   KNOWHUB_ALLOW_SKIPPED_INTEGRATION=1 pnpm verify" >&2
      echo "guards: — that run still cannot be cited as Done-when evidence." >&2
      fail=1
    fi
  fi
fi

# --- Answer-secrecy allow-list --------------------------------------------------
# ADR-007 (docs/03-ARCHITECTURE.md) and AGENTS.md hard rule 3: `is_correct` /
# `answer_norm` (and their frozen `attempt_question_*` copies) must never be read by
# code that can serve an in-progress attempt. The grep guard below is a backstop, not
# a type checker — it fails on any hit under backend/src/attempts or
# backend/src/assessment unless the file is listed here.
#
# A file qualifies only if it falls into one of these categories:
#   - AUTHORING or IMPORT write path (or that path's direct unit/integration test) — it
#     legitimately reads/writes the real is_correct/answer_norm value when a teacher
#     creates or imports a question.
#   - GRADING read path (or its direct integration test) — it legitimately reads the
#     frozen is_correct/answer_norm value to score a submitted attempt, strictly after
#     `status != 'in_progress'`.
#   - GRADING SQL-ONLY MATCH path (T6-D, or its direct integration test) — the short-answer
#     match runs entirely inside Postgres (SAVEPOINT + statement_timeout); `answer_norm` is
#     referenced in a raw SQL query but never extracted into Node — only a boolean crosses
#     back. Stricter than the GRADING read path above, not the same category as it, because
#     no method here ever returns the secret value itself.
#   - ATTEMPT-START SNAPSHOT WRITE path — write-only, no read methods at all, used to
#     freeze is_correct/answer_norm into the attempt_question_* tables when an attempt
#     starts. A file in this category must never gain a read method; if it needs one,
#     it has stopped qualifying for this category. Its pure row-shaping PREP — merging
#     resolved (non-secret) option/prompt data with the raw secret source rows into the
#     write repository's row shapes, no DB access of its own — qualifies too: it exists
#     only to feed the write path above, and returns nothing else. It must never gain a
#     method that returns anything OTHER than those write-row shapes; a caller
#     reconstructing a response from its output has stopped qualifying it for this
#     category (the reason `attempts-start.service.ts`, which BUILDS the 201 response
#     body, is deliberately NOT on this list — see its own header).
#   - ATTEMPT-START SNAPSHOT SOURCE READ path — reads the LIVE is_correct/answer_norm/
#     answer_text off question_options/short_answer_keys, by id, to feed the freeze above.
#     Never serves a response; the only legitimate caller is the attempt-start service
#     (T4), which copies the values into the WRITE path above and discards them.
#   - A PURE GRADING OUTPUT file (T6-D's `attempt-marking.ts` / `attempts-marking.service.ts`
#     and their direct unit tests) is deliberately NOT in this list, even though it computes
#     and returns a `pointsAwarded`/`isCorrect` result: those files have NO database access
#     at all, so a plain allow-list entry here would blind this grep over exactly the file a
#     future leak would be written in — the standing rule an owner review already caught
#     once, on T4. They instead use the separate, self-revoking `pure_no_db_access_allowlist`
#     mechanism below, which re-checks its own premise (no DB access) on every run instead of
#     trusting it forever.
# It does NOT qualify just because it is inconvenient to fix; a read path that could
# ever serve an in-progress attempt must never be added here. Concretely:
# `backend/src/attempts/attempts.repository.ts` (attempt-safe reads used by start,
# resume and answer validation) and `backend/src/attempts/attempts.integration.test.ts`
# (the test that PROVES secrecy holds for that file) must NEVER be added to this list —
# see both files' own headers for why.
#
# To add an entry: append the path with a one-line reason, same style as below.
#
# Only `is_correct`/`answer_norm`/`answer_text` (and their camelCase forms) are grepped
# below. `answer_text` joined the list alongside `answer_norm` because it is not a marking
# secret but IS the entire correct-answer content for a short-answer question — same
# ADR-007 treatment, see AGENTS.md hard rule 3 and docs/04-DATA-MODEL.md § 7. Concretely,
# this guard exists to catch a later widening of `findAttemptPaper`'s existence-only key
# query (`attempts.repository.ts`) from `select({ attemptQuestionId })` to something that
# also pulls `answerText` — nothing else would catch that; it is not `is_correct` or
# `answer_norm`, and a bare `select()` grows silently. `explanation` is deliberately NOT
# included: it is common English and would make this guard noisy without adding real
# coverage — see ADR-007 for the full excluded-column list, which is enforced by the
# repository layer and the integration tests instead.
secret_column_allowlist=(
  # T3 resolved the HAZARD that used to be noted here: `findQuestionsForAttemptByIds`
  # (the ADR-007 attempt-safe read of the LIVE question bank) moved out of this file into
  # `assessment-attempt-safe.repository.ts`, which is deliberately NOT on this allow-list
  # — so the grep guard stays live over it. This file keeps only the authoring write path.
  "backend/src/assessment/assessment.repository.ts" # write path: persists author-submitted is_correct/answer_norm
  "backend/src/assessment/assessment.service.ts" # validates author-submitted is_correct before it reaches the repository
  "backend/src/assessment/question-bank-import.parse.ts" # parses is_correct out of imported XLSX rows
  "backend/src/assessment/question-bank-import.service.ts" # forwards parsed is_correct into the write path
  "backend/src/assessment/assessment.integration.test.ts" # asserts the authoring write/read-back path handles these columns correctly
  "backend/src/assessment/assessment.service.test.ts" # unit tests for the authoring validation above
  "backend/src/assessment/question-bank-import.parse.test.ts" # unit tests for the import parser above
  "backend/src/assessment/question-bank-import.service.test.ts" # unit tests for the import write path above
  "backend/src/assessment/assessment-snapshot-source.repository.ts" # ATTEMPT-START SNAPSHOT SOURCE READ (T4): live is_correct/answer_norm/answer_text, by id, feeding the freeze only
  # attempts module (T3): the frozen-snapshot counterpart to the assessment authoring
  # path above. `attempts.repository.ts` (safe reads) is deliberately NOT here — see its
  # own file header. Neither is `attempts.integration.test.ts`, the file that PROVES
  # secrecy holds: fixture seeding that legitimately needs is_correct/answer_norm lives in
  # `attempts-test-fixtures.ts` instead, so the grep guard stays live over every assertion.
  "backend/src/attempts/attempts-grading.repository.ts" # the only reads of frozen is_correct/answer_norm — grading only (T6), never in-progress
  "backend/src/attempts/attempts-short-answer-marking.repository.ts" # T6-D: SQL-ONLY short-answer match (SAVEPOINT + statement_timeout) — answer_norm is compared entirely inside Postgres and never extracted into Node, only a boolean crosses back
  "backend/src/attempts/attempts-short-answer-marking.integration.test.ts" # asserts the SQL-only match above (exact/contains/regex, the strpos-not-LIKE case, the statement_timeout/SET LOCAL...TO DEFAULT mechanics)
  "backend/src/attempts/attempts-snapshot-write.repository.ts" # write-only: freezes is_correct/answer_norm at attempt start (T4); no read methods
  "backend/src/attempts/attempt-snapshot-freeze.ts" # pure snapshot-write PREP (T4): merges raw secret source rows into write-row shapes only, no DB access, never returns anything else
  "backend/src/attempts/attempt-snapshot-freeze.test.ts" # direct unit test of the pure prep above, pinning exact option-id/question-id -> secret-value attribution (2026-08-09 re-review, item 2)
  "backend/src/attempts/attempts-test-fixtures.ts" # Testcontainers fixture builder shared by the module's integration test files
  "backend/src/attempts/attempts-grading.integration.test.ts" # asserts the grading-key extraction and the missing-snapshot hard error above
)

# --- Pure, no-DB-access exemption (self-revoking) -------------------------------
# T6-D, owner ruling 2026-08-11: `attempt-marking.ts` / `attempts-marking.service.ts` (and
# their direct unit tests) trip secret_column_pattern below only on prose in doc comments
# and on `isCorrect`, a PUBLIC post-grading output field — not a read of any secret column.
# They have NO database access at all. A plain secret_column_allowlist entry was rejected
# for them: allow-listing an attempts file permanently blinds this grep over exactly the
# file a leak would later be written in, which an owner review already caught once, on T4
# (see the "PURE GRADING OUTPUT" bullet above). Instead, a file below is exempt from
# secret_column_pattern ONLY for as long as it demonstrably has no database access — this
# check re-verifies that premise on every run, rather than trusting it forever. If a file
# here ever gains DB access, this FAILS the gate loudly, naming the file: it must either
# lose that access again or be argued onto secret_column_allowlist instead, with owner
# review, same as any other file that reads a real secret column.
#
# "Database access" is detected the way this codebase actually reaches Postgres — verified
# against `attempts-grading.repository.ts`, `attempts-start.repository.ts` and
# `attempts-snapshot-write.repository.ts`, which all inject a `DbClient` via
# `@Inject(DRIZZLE)` and build queries with value imports from `drizzle-orm` and
# `../db/schema/*`: a VALUE import (not `import type`) of `drizzle-orm` or of anything
# under a `db/client`, `db/db.constants` or `db/schema` path, the `@Inject(DRIZZLE)`
# decorator itself, or a call to `.execute(` (raw SQL via the pooled pg driver, the pattern
# `attempts-short-answer-marking.repository.ts` and `taxonomy.repository.ts` both use).
# `import type { DbExecutor } from '../audit/audit.repository'` — the type
# `attempts-marking.service.ts` threads through to its DB-touching callers without ever
# touching the database itself — is deliberately excluded by stripping `import type` lines
# before matching; a file that only carries that type through untouched stays pure.
pure_no_db_access_allowlist=(
  "backend/src/attempts/attempt-marking.ts" # GRADING OUTPUT (T6-D): pure option-based marking formula (docs/04-DATA-MODEL.md § 7) — no DB access
  "backend/src/attempts/attempt-marking.test.ts" # direct unit test of the pure computation above
  "backend/src/attempts/attempts-marking.service.ts" # GRADING OUTPUT (T6-D): dispatches to the pure formula above and to the short-answer repository, threading its executor param through untouched
  "backend/src/attempts/attempts-marking.service.test.ts" # unit tests for the dispatch above, with a stubbed short-answer repository
)

pure_db_access_pattern='from[[:space:]]+['\''"]drizzle-orm['\''"]|/db/(client|db\.constants|schema)|@Inject\(DRIZZLE\)|\.execute\('
pure_db_access_violations=()
for f in "${pure_no_db_access_allowlist[@]}"; do
  [ -f "$f" ] || continue
  if grep -vE '^\s*import type\b' "$f" | grep -qE "$pure_db_access_pattern"; then
    pure_db_access_violations+=("$f")
    echo "guards: ${f} is on pure_no_db_access_allowlist but now has database access." >&2
    echo "guards: that list only exempts a file from the secret-column grep while it has" >&2
    echo "guards: NO database access at all (scripts/guards.sh § Pure, no-DB-access" >&2
    echo "guards: exemption). It must either lose that access again, or be argued onto" >&2
    echo "guards: secret_column_allowlist instead, with owner review." >&2
    fail=1
  fi
done

# True only while the file is BOTH on pure_no_db_access_allowlist AND still passed the
# purity check above this run — a file that just failed that check must not also be
# silently exempted from the secret-column grep below.
is_pure_and_db_access_free() {
  local target="$1"
  local candidate violated
  for candidate in "${pure_no_db_access_allowlist[@]}"; do
    [ "$candidate" = "$target" ] || continue
    for violated in "${pure_db_access_violations[@]}"; do
      [ "$violated" = "$target" ] && return 1
    done
    return 0
  done
  return 1
}

# --- Correctness-critical tests must not be skipped or exclusive ---------------
# docs/06-ROADMAP.md Phase 5 — answer-secrecy and deadline-enforcement.
# Disabling them silently would remove the only automated protection over that path.
# Matches the static `describe/it/test.skip(...)` / `.todo(...)` disabling forms,
# including chained modifiers like `it.concurrent.skip(...)` — NOT a runtime
# `context.skip()` call (Vitest test-context skip used to bail out of an integration
# test when Testcontainers/Docker is unavailable, which is expected here, because that
# call does not start with describe/it/test).
# Each correctness-critical directory is checked independently: earlier phases must not
# wait for a later module (e.g. attempts) to exist before the check applies to them.
for dir in backend/src/assessment backend/src/attempts; do
  if [ -d "$dir" ]; then
    if grep -rnE '\b(describe|it|test)(\.\w+)*\.(skip|todo)\b' "$dir" 2>/dev/null; then
      echo "guards: skipped/todo test found in correctness-critical module ${dir}." >&2
      fail=1
    fi
    if grep -rnE '\b(describe|it|test)(\.\w+)*\.only\b' "$dir" 2>/dev/null; then
      echo "guards: .only found in correctness-critical module ${dir} — unlike .skip it" >&2
      echo "guards: doesn't mark itself as disabled, it silently disables every OTHER" >&2
      echo "guards: test in the file. No legitimate use in committed code; remove it." >&2
      fail=1
    fi
  fi
done

# --- Answer secrecy: no raw is_correct / answer_norm / answer_text outside the allow-list
# ADR-007 / AGENTS.md hard rule 3 — see secret_column_allowlist above.
secret_column_pattern='is_correct|isCorrect|answer_norm|answerNorm|answer_text|answerText'
for dir in backend/src/attempts backend/src/assessment; do
  [ -d "$dir" ] || continue
  while IFS=: read -r hit_file hit_line _hit_rest; do
    [ -n "$hit_file" ] || continue
    allowed=0
    for entry in "${secret_column_allowlist[@]}"; do
      if [ "$hit_file" = "$entry" ]; then
        allowed=1
        break
      fi
    done
    if [ "$allowed" -eq 0 ] && is_pure_and_db_access_free "$hit_file"; then
      allowed=1
    fi
    if [ "$allowed" -eq 0 ]; then
      echo "guards: ${hit_file}:${hit_line} references a secret answer column (is_correct/answer_norm/answer_text)." >&2
      echo "guards: forbidden by ADR-007 (answer secrecy) — this must not be read by anything that" >&2
      echo "guards: can serve an in-progress attempt. Add ${hit_file} to secret_column_allowlist at" >&2
      echo "guards: the top of scripts/guards.sh only if it is on the authoring/import write path, or" >&2
      echo "guards: to pure_no_db_access_allowlist only if it makes no database call at all." >&2
      fail=1
    fi
  done < <(grep -rnE "$secret_column_pattern" "$dir" 2>/dev/null || true)
done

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

if [ "$integration_suites_skipped" -eq 1 ]; then
  echo "guards: OK (integration suites skipped — NOT Done-when evidence)"
else
  echo "guards: OK"
fi
