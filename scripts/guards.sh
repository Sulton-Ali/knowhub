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

# --- Integration testing modules must override AppConfigModule, not just import ---
# --- IntegrationConfigModule alongside it ------------------------------------------
# `.claude/memory/knowhub-tests-pollute-dev-db.md`: `AppConfigModule`'s
# `ConfigModule.forRoot({ envFilePath: ... })` reads and validates `infra/.env` /
# `infra/.env.example` (the real dev Compose defaults) the moment it is instantiated, and
# `@nestjs/config`'s `ConfigService#get` prefers that validated snapshot over `process.env`
# from then on. A `*.integration.test.ts` suite that calls `Test.createTestingModule` and
# lets `AppConfigModule` resolve — directly, transitively through `AppModule`, or
# transitively through ANY OTHER module it imports (e.g. `CertificatesModule` and
# `RateLimitModule` both import `AppConfigModule` themselves) — instead of overriding it
# with `testing/integration-config.module.ts`'s `IntegrationConfigModule` will silently
# read/write the developer's real Postgres/Redis/Meilisearch/MinIO no matter how correctly
# it merges `startInfraTestContainers()`'s env into `process.env`.
#
# The ONE required pattern is `.overrideModule(AppConfigModule)` chained with
# `.useModule(IntegrationConfigModule.register(` — `overrideModule` replaces every
# occurrence of `AppConfigModule` across the WHOLE compiled graph, so it wins even when a
# transitively-imported module brings its own. Putting `IntegrationConfigModule.register()`
# directly in `imports` alongside other modules is NOT enough: it only adds a second,
# separate `ConfigModule` registration that a transitively-imported `AppConfigModule` can
# still win over in the shared global-provider slot — exactly how
# `certificate-render.integration.test.ts` kept resolving the dev Compose URLs even after
# gaining that import (`CertificatesModule`/`RateLimitModule`, already in its own `imports`,
# each import `AppConfigModule` on their own).
#
# Matched with a small Node script rather than pure grep: the override and useModule calls
# are two separate lines in every current suite (`.overrideModule(AppConfigModule)` then
# `.useModule(IntegrationConfigModule.register())` on the next line), so this needs a
# multi-line-aware check. Both `/* ... */` block comments and `//` line comments (full-line
# or trailing) are stripped before matching, so a commented-out override doesn't count —
# this is a plain text strip, not a tokenizer, so it doesn't understand a `//` or `/*`
# sitting inside a string literal, but none of `overrideModule(AppConfigModule)` or
# `.useModule(IntegrationConfigModule.register(` is ever written that way.
if [ -d backend/src ]; then
  while IFS= read -r suite; do
    [ -n "$suite" ] || continue
    if grep -q 'Test\.createTestingModule' "$suite"; then
      if ! node -e "
        const fs = require('fs');
        const src = fs.readFileSync(process.argv[1], 'utf8');
        const stripped = src
          .replace(/\/\*[\s\S]*?\*\//g, '')
          .split('\n')
          .map((line) => line.replace(/\/\/.*\$/, ''))
          .join('\n');
        const pattern = /overrideModule\s*\(\s*AppConfigModule\s*\)\s*\.\s*useModule\s*\(\s*IntegrationConfigModule\.register\s*\(/;
        process.exit(pattern.test(stripped) ? 0 : 1);
      " "$suite"; then
        echo "guards: ${suite} calls Test.createTestingModule but never chains" >&2
        echo "guards: .overrideModule(AppConfigModule).useModule(IntegrationConfigModule" >&2
        echo "guards: .register()) — that is the ONE required pattern (see" >&2
        echo "guards: testing/integration-config.module.ts's own doc)." >&2
        echo "guards: IntegrationConfigModule.register() placed directly in imports is NOT" >&2
        echo "guards: enough whenever any other imported module also imports AppConfigModule" >&2
        echo "guards: (directly or transitively) — see" >&2
        echo "guards: .claude/memory/knowhub-tests-pollute-dev-db.md." >&2
        fail=1
      fi
    fi
  done < <(find backend/src -name '*.integration.test.ts' 2>/dev/null)
fi

# --- Answer-secrecy allow-list --------------------------------------------------
# ADR-007 (docs/03-ARCHITECTURE.md) and AGENTS.md hard rule 3: `is_correct` /
# `answer_norm` (and their frozen `attempt_question_*` copies) must never be read by
# code that can serve an in-progress attempt. The grep guard below is a backstop, not
# a type checker — it fails on any hit under backend/src/attempts,
# backend/src/assessment or backend/src/moderation (P7-T14) unless the file is listed
# here. See that scan loop, near the bottom of this file, for the scope decision on why
# moderation joined and the rest of the tree did not.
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
#     and their direct unit tests) is deliberately NOT in this list, even though it trips the
#     grep on `isCorrect`/`is_correct` — the PUBLIC post-grading output field and English
#     prose about it, not a secret answer-key read. A plain file-level allow-list entry here
#     would blind this grep over `answer_norm`/`answer_text` too, for the whole file — the
#     standing rule an owner review already caught once, on T4. A first attempt at fixing
#     that (an allow-list keyed on "no database access", detected by import/pattern matching)
#     was proven evadable by two reviewers via the query builder, the Drizzle relational
#     `.query.<table>` API and an injected sibling repository. It was replaced with the
#     TOKEN-scoped `correctness_token_scoped_allowlist` mechanism below, which exempts only
#     `isCorrect`/`is_correct` in these files — `answer_norm`/`answerNorm`/`answer_text`/
#     `answerText`, the actual answer-key payload, stay fully live over the same files, so
#     there is no DB-access detection to evade in the first place.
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

# --- Token-scoped exemption for the public correctness field -------------------
# T6-D, owner ruling 2026-08-11 (revised after review): `attempt-marking.ts` /
# `attempts-marking.service.ts` (and their direct unit tests) trip secret_column_pattern
# below only on `isCorrect` (the PUBLIC post-grading output field) and, in a few doc
# comments / test descriptions, on `is_correct` used as plain English prose about that same
# concept (e.g. "`is_correct` is an exact-set match…") — never on an actual read of
# `answer_norm`/`answerNorm`/`answer_text`/`answerText`, which do not appear anywhere in
# these four files (verified: `grep -noE` over all six tokens finds only `is_correct` and
# `isCorrect`). A plain secret_column_allowlist (file-level) entry was rejected for them: it
# would blind this grep over the answer-key tokens too, for the whole file, which an owner
# review already caught once, on T4 (see the "PURE GRADING OUTPUT" bullet above).
#
# A first fix tried instead exempted the file entirely while it had "no database access",
# detected by import/pattern matching. Two independent reviewers proved that detection
# evadable — with working synthetic files — via the Drizzle query builder
# (`.select(`/`.insert(`/`.update(`/`.delete(`), the relational API (`.query.<table>.find…`,
# which needs no import at all because `Db` binds it already), and an injected sibling
# repository (this file's own architecture, see `AttemptsShortAnswerMarkingRepository`
# above). Any of those leaves a file exempt while it silently reads a secret column.
#
# The fix below removes the need to detect DB access at all: the exemption is scoped to the
# TWO correctness tokens (`isCorrect`, `is_correct`), not the file, and not the whole
# `secret_column_pattern`. A hit on `answer_norm`, `answerNorm`, `answer_text` or
# `answerText` in a listed file is NEVER exempt — those are the actual answer-key payload,
# do not legitimately appear here today, and stay live as the tripwire for any future
# secret-column read, however it gets read (query builder, relational API, injected
# repository, or anything else).
#
# T6-E1 adds a second category to this same mechanism: `attempts-grading-write.repository.ts`
# DOES have database access. Its `is_correct` hits are WRITES to the student's own marks on
# `attempt_answers`, which AGENTS.md hard rule 3 does not protect.
#
# That broke the premise. Token scoping alone was sound for T6-D's four files ONLY because
# none of them can reach the database — for a file that queries, `isCorrect`/`is_correct` is
# the same token whether it names the student's own marks or a genuinely forbidden column, so
# a real forbidden read passed clean. BOTH reviewers of T6-E1 proved this independently, with
# different probes: a real `SELECT option_id, is_correct FROM attempt_question_options …`
# added as a method, and a comment naming the same qualified column — each returned
# `guards: OK`. A per-line "does the line also name the table" tweak does not fix it either:
# a multi-line query puts the table and the token on different lines.
#
# The premise is therefore narrowed to the TABLE: a listed file keeps its token exemption
# only while it names NONE of the protected tables below, re-checked on every run. Name one
# and the exemption is revoked loudly, by file and line, instead of staying silently in
# place. That closes the two routes both T6-E1 reviewers demonstrated — a direct read added
# to a listed file, and the same column named on a different line from its table.
#
# WHAT THIS DOES NOT CLOSE — do not restate this mechanism as complete (owner ruling,
# 2026-08-21, after a round-2 reviewer falsified an earlier version of this comment that
# claimed it was). The check runs only over the files ON this list, so an injected SIBLING
# repository still reaches a protected column: a non-listed file doing `select()` with NO
# projection names the protected table but no secret column token, so the grep below never
# fires on it and this table check never runs on it either — and the listed file then reads
# `.isCorrect` off the returned rows under its own exemption. Verified, not theorised.
#
# That hole PRE-DATES the token-scoped mechanism and is not closable by widening this list:
# `attempts.repository.ts`, `assessment-attempt-safe.repository.ts` and four others
# legitimately name these tables while reading only safe columns, and allow-listing them
# would blind the grep over exactly the files it exists to watch — the T4 regression an owner
# review already caught once. Closing it properly needs a different design and is tracked as
# its own owner-scoped harness task. Until then this is a real backstop against the two
# demonstrated routes, and NOT a proof that a secret column cannot be read.
protected_table_pattern='attempt_question_options|attempt_question_answer_keys|question_options|short_answer_keys|question_translations'

correctness_token_scoped_allowlist=(
  "backend/src/attempts/attempt-marking.ts" # GRADING OUTPUT (T6-D): returns the public isCorrect field (docs/04-DATA-MODEL.md § 7)
  "backend/src/attempts/attempt-marking.test.ts" # direct unit test of the pure computation above
  "backend/src/attempts/attempts-marking.service.ts" # GRADING OUTPUT (T6-D): dispatches to the pure formula above and returns isCorrect
  "backend/src/attempts/attempts-marking.service.test.ts" # unit tests for the dispatch above, with a stubbed short-answer repository
  "backend/src/attempts/attempts-grading-write.repository.ts" # GRADING RESULT WRITE (T6-E1): writes attempt_answers.is_correct, the STUDENT'S own result
  "backend/src/attempts/attempts-grading-write.integration.test.ts" # direct integration test of the four write statements above
  "backend/src/attempts/attempts-grading.service.ts" # GRADING OUTPUT (T6-E2): dispatches to AttemptsMarkingService and carries the returned isCorrect into markAnswers, same category as attempts-marking.service.ts above
  "backend/src/attempts/attempts-grading.service.integration.test.ts" # GRADING RESULT WRITE assertions (T6-E2): reads back attempt_answers.is_correct, the STUDENT'S own result, same category as attempts-grading-write.integration.test.ts above
  "backend/src/attempts/attempts-review-read.repository.ts" # REVIEW READ (T7-A): reads attempt_answers.is_correct, the STUDENT'S own mark, for a TERMINAL attempt; holds no answer key and names no protected table
  "backend/src/attempts/attempts-submit.service.ts" # SUBMIT RESPONSE (T7-A): carries the student's own isCorrect into review[]; the secret half comes from attempts-grading.repository.ts
  "backend/src/attempts/attempts-submit.service.integration.test.ts" # asserts the review[] shape above, including the student's own isCorrect
  "backend/src/attempts/attempts-submit.service.test.ts" # stubbed unit pins for the reveal gate's two layers, which the integration suite cannot separate
  "backend/src/assessment/test-analytics.repository.ts" # T11 ANALYTICS READ: reads attempt_answers.is_correct, the STUDENT'S own mark, over rows already filtered to submitted/expired attempts; holds no answer key and names no protected table
  "backend/src/assessment/test-analytics.integration.test.ts" # T11: seeds attempt_answers.is_correct directly (bypassing real grading) to pin the aggregation, and asserts the resulting timesCorrect/correctRatePercent — same category as the write/assertion above
  # MODERATOR SECRECY PROOF (P7-T14): backend/src/moderation joined the scanned directory
  # list below once this task closed the blind spot where it was never scanned at all.
  # `moderation.service.ts` itself (the file that COMPOSES the moderator-facing test-detail
  # payload, via AssessmentModerationReadService — see that file's own doc comment) has NO
  # entry here or on secret_column_allowlist: it references neither is_correct nor isCorrect
  # anywhere, and stays that way deliberately, fully live under this guard. The two entries
  # below are unit/integration TESTS whose only hits are the public isCorrect token — the
  # unit test stubs AssessmentModerationReadService's return value; the integration test
  # builds real secret-bearing questions through the PUBLIC authoring HTTP API (POST
  # /question-banks/{id}/questions with real isCorrect values), the same trust boundary as
  # an AUTHORING write-path fixture, then asserts the moderator response never carries them.
  "backend/src/moderation/moderation.service.test.ts" # stubs AssessmentModerationReadService.getTestDetailForModeration; the "smuggled secret field" test intentionally sets isCorrect on the mocked return to prove moderationDetailItemSchema.parse() strips it
  "backend/src/moderation/moderation.integration.test.ts" # createDraftTestWithSecretQuestions() authors real isCorrect values through the public API as fixture setup; the GET /moderation/test/{id} assertions then prove none of it (isCorrect, shortAnswerKeys, explanation, or the literal secret strings) reaches the response
)

# Exempt only while the file's premise still holds — see protected_table_pattern above.
# The premise is re-tested here, per hit, rather than trusted from the list membership.
is_correctness_token_scoped() {
  local target="$1"
  local candidate
  for candidate in "${correctness_token_scoped_allowlist[@]}"; do
    if [ "$candidate" = "$target" ]; then
      grep -qE "$protected_table_pattern" "$target" 2>/dev/null && return 1
      return 0
    fi
  done
  return 1
}

# Name a revoked exemption once, up front and by file, IN ADDITION TO the per-hit
# secret-column errors the loop below then reports for that file (the exemption is gone, so
# every hit in it trips normally). Without this block the only output would be those per-hit
# errors, which say nothing about WHY a previously-passing file suddenly fails. A file that
# trips this has not necessarily leaked anything — but it has stopped qualifying for an
# exemption granted on the strength of it never touching these tables, and that is an owner
# decision (AGENTS.md § Escalate to the owner — answer secrecy), not a list edit.
#
# A listed path that no longer exists is itself a failure, not something to skip: a renamed
# or deleted file leaves an entry that silently exempts a path nothing checks, and the next
# file to take that name inherits an exemption nobody granted it.
for candidate in "${correctness_token_scoped_allowlist[@]}"; do
  if [ ! -f "$candidate" ]; then
    echo "guards: ${candidate} is on correctness_token_scoped_allowlist but does not exist." >&2
    echo "guards: Remove the stale entry — an exemption for a path nothing checks is one the" >&2
    echo "guards: next file to take that name would inherit unreviewed." >&2
    fail=1
    continue
  fi
  if grep -qE "$protected_table_pattern" "$candidate" 2>/dev/null; then
    echo "guards: ${candidate} is on correctness_token_scoped_allowlist but now references a" >&2
    echo "guards: protected table. That exemption is granted only to files that cannot reach" >&2
    echo "guards: a protected column, so it is REVOKED here rather than left silently in" >&2
    echo "guards: place. Move the read into the grading read repository and call it — or, if" >&2
    echo "guards: this file genuinely needs it, take the change to the owner. Do not widen" >&2
    echo "guards: the allow-list to make this pass." >&2
    grep -nE "$protected_table_pattern" "$candidate" >&2 || true
    fail=1
  fi
done

# The actual answer-key secret tokens — never `is_correct`/`isCorrect` — used below to
# confirm a hit line on a token-scoped file is genuinely only the public correctness field,
# not a real answer-key reference riding on the same line.
answer_key_secret_pattern='answer_norm|answerNorm|answer_text|answerText'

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
#
# `backend/src/moderation` joined this loop in P7-T14's review fix-pass (2026-08-30) —
# NOT a claim that the whole module is "correctness-critical" in AGENTS.md's two-reviewer
# sense, that is a separate concept and this loop makes no judgement about it. The reason
# is narrower: P7-T14 put `backend/src/moderation` on the answer-secrecy scan above
# (`secret_column_pattern`), and that scan is only as good as the tests that exercise it —
# `moderation.service.test.ts`'s smuggled-field proof and `moderation.integration.test.ts`'s
# `GET /moderation/test/{id}` and path-transitive secrecy proofs. A `.skip()`/`.todo()` on
# any of those would silently remove the only automated check for THIS directory's
# secrecy hole while `guards: OK` printed anyway — the same failure mode this loop already
# guards against for assessment/attempts. Confirmed safe against this directory's own
# Testcontainers self-skip convention: `moderation.integration.test.ts` bails out with
# `context.skip()`/`return context.skip()` (same runtime call attempts/assessment use, not
# `it.skip`), which this regex still does not match — see the comment above the loop.
for dir in backend/src/assessment backend/src/attempts backend/src/moderation; do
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
#
# `backend/src/moderation` joined this list in P7-T14 (owner-approved harness task,
# 2026-08-30, from the T4c Opus review): `ModerationService#getTestDetail` composes a
# test-content payload for a moderator (`GET /moderation/test/{id}`) and this guard was
# never watching that directory at all — a later change that started serving
# `is_correct`/`answer_norm`/`answer_text` through it would have passed silently.
#
# Scope decision — moderation only, not all of backend/src: a trial run of the same grep
# over the whole tree (P7-T14 PR report has the exact command/output) turned up four more
# files outside attempts/assessment/moderation — `db/schema/assessment.schema.ts`,
# `db/schema/attempts.schema.ts`, `db/schema/attempts.schema.integration.test.ts`,
# `db/seed-assessment.ts`. `db/seed-demo-attempts.ts` (phase-7.5/e1-demo-seed) is the same
# case: it freezes a demo `test_attempts` paper directly against the schema for seed data,
# module-private, returns void, and sits behind no request path — nothing outside this
# file ever calls it. All five are schema DECLARATIONS or seed FIXTURES, not response-
# serving code: a schema file naming its own column is not a read path that could ever
# leak the value to a client, and seeding is the same authoring-write trust boundary this
# guard already exempts elsewhere. Scanning them would cost five more allow-list entries
# for zero coverage of the hole class this task exists to close (a MODERATOR- or ATTEMPT-
# facing read path outside the two directories already watched) — pure noise, the exact
# problem the guard's original attempts/assessment scoping already avoids for the rest of
# the tree. `backend/src/moderation` earns its place instead because it is a genuine
# response-composing directory, the same kind of thing attempts/assessment already are.
secret_column_pattern='is_correct|isCorrect|answer_norm|answerNorm|answer_text|answerText'
for dir in backend/src/attempts backend/src/assessment backend/src/moderation; do
  [ -d "$dir" ] || continue
  while IFS=: read -r hit_file hit_line hit_content; do
    [ -n "$hit_file" ] || continue
    allowed=0
    for entry in "${secret_column_allowlist[@]}"; do
      if [ "$hit_file" = "$entry" ]; then
        allowed=1
        break
      fi
    done
    if [ "$allowed" -eq 0 ] && is_correctness_token_scoped "$hit_file" \
      && ! printf '%s' "$hit_content" | grep -qE "$answer_key_secret_pattern"; then
      allowed=1
    fi
    if [ "$allowed" -eq 0 ]; then
      echo "guards: ${hit_file}:${hit_line} references a secret answer column (is_correct/answer_norm/answer_text)." >&2
      echo "guards: forbidden by ADR-007 (answer secrecy) — this must not be read by anything that" >&2
      echo "guards: can serve an in-progress attempt. Add ${hit_file} to secret_column_allowlist at" >&2
      echo "guards: the top of scripts/guards.sh only if it is on the authoring/import write path, or" >&2
      echo "guards: to correctness_token_scoped_allowlist only if the hit is the public isCorrect field." >&2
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

# --- no `text-[var(--kh-text-*)]` arbitrary values -----------------------------
# Phase 7.5 F7 — Tailwind 4.3 resolves a `text-[...]` arbitrary value containing
# `var(...)` as a *colour*, not a font-size (ambiguous utility, colour wins). Use the
# `--text-*` entries of that app's Tailwind entry CSS instead (admin: `text-kh-*`), or a
# `text-[length:var(--...)]` type hint if a new size is added before it has one.
if command -v rg >/dev/null 2>&1; then
  if rg -n 'text-\[var\(--kh-text-' admin/src web/src; then
    echo "guards: found text-[var(--kh-text-*)] above — Tailwind resolves this as a" >&2
    echo "guards: colour, not a font-size. Use the --text-* entries of that app's" >&2
    echo "guards: Tailwind entry CSS (admin: text-kh-*), or text-[length:var(--...)]" >&2
    echo "guards: if no theme utility exists yet." >&2
    fail=1
  fi
elif grep -RIn 'text-\[var(--kh-text-' admin/src web/src >/dev/null 2>&1; then
  grep -RIn 'text-\[var(--kh-text-' admin/src web/src >&2 || true
  echo "guards: found text-[var(--kh-text-*)] above — Tailwind resolves this as a" >&2
  echo "guards: colour, not a font-size. Use the --text-* entries of that app's" >&2
  echo "guards: Tailwind entry CSS (admin: text-kh-*), or text-[length:var(--...)]" >&2
  echo "guards: if no theme utility exists yet." >&2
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
