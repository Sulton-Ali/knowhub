---
name: knowhub-guard-sibling-hole
description: 'The open answer-secrecy guard hole in KnowHub: an injected sibling repository reads a protected column with no allow-list edit, and widening the list cannot fix it'
metadata:
  node_type: memory
  type: project
  originSessionId: 2eb439e2-07fb-4bc8-9b69-55815c7ed5ed
  modified: 2026-08-30T06:23:30.289Z
---

UPDATE (2026-08-30, T4c Opus review + owner approval): the hole class widened — (a)
`assessment.service.ts` is whole-file allow-listed, so its new moderator-facing
`getTestDetailForModeration` is unwatched; (b) `backend/src/moderation` is entirely
outside the guard's directory scan, yet now composes test-content payloads. Owner
APPROVED a dedicated harness task: add moderation/ to the scan scope and narrow the
assessment.service.ts allow-listing (method-level or split per the snapshot-source
file pattern). Do NOT close by widening the allow-list. Queued for after Phase 7's
remaining merges; the watch-for mutation is a future standalone moderator
question-detail endpoint (invisible to both tests and guard today).

**Open, owner-escalated 2026-08-21, not yet fixed.** `scripts/guards.sh` cannot stop this:
a file NOT on any allow-list does `db.select().from(attempt_question_options)` — no
projection, so it names the protected TABLE but no secret column token. The token grep
never fires on it, and the `protected_table_pattern` check runs only over files on
`correctness_token_scoped_allowlist`, so that never reaches it either. A file that IS
exempt then reads `.isCorrect` off the returned rows under its own exemption. Proven with
working synthetic files by a T6-E1 round-2 reviewer; `guards: OK` both when the sibling
stood alone and when paired with the exempt reader.

**The obvious fix is wrong and I measured it.** "Any file under `backend/src/attempts` or
`backend/src/assessment` naming a protected table must be allow-listed" would require adding
six files that legitimately name those tables while reading only SAFE columns —
`attempts.repository.ts`, `assessment-attempt-safe.repository.ts`, `attempt-locale.ts`,
`attempt-sampling.ts`, `attempts.integration.test.ts`, `attempts-start.integration.test.ts`.
Allow-listing `attempts.repository.ts` blinds the grep over the single file the guard most
exists to watch — the T4 regression an owner review already caught once. Do not propose this
again without re-running the measurement.

Two lesser evasions from the same review, both needing deliberate obfuscation rather than an
ordinary refactor: a table name assembled from string parts into `sql.raw`, and an aliased
re-export from outside the two grepped directories.

What the guard DOES close (T6-E1, merged into the mechanism): a direct read added to an
exempt file, and the same column named on a different line from its table. The comment in
`guards.sh` now records the residual honestly instead of claiming completeness — an earlier
version claimed the sibling route was closed and a reviewer falsified it. See
[[knowhub-harness-gaps]] and [[phase-5-state]].
