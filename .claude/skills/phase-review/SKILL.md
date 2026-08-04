---
name: phase-review
description: Review code for the current roadmap phase against the docs, ADRs and phase bar. Findings only — never fixes, never edits a file.
---

# phase-review

Reviews KnowHub code against its specification. **Produces findings. Touches no file.**

If you find yourself wanting to fix something, that urge is the point of the gate. Report
it instead.

## Procedure

1. **Determine the scope.** A named phase, a branch diff (`git diff main...HEAD`), or
   paths the owner gives. Otherwise: the first phase in `docs/06-ROADMAP.md` with
   unchecked boxes.

2. **Pull the bar.** That phase's task list and its **Done when** line.

3. **Read the relevant doc sections only** — architecture flows and ADRs the phase
   implements, schema it introduces, endpoints it exposes. Not the whole doc set.

4. **Review the code, not its existence.** A file being present is not the same as the
   behaviour being correct.

## Checklist

Run every group. Say which groups you checked, even the clean ones.

**Scope and hygiene**

- Diff stays inside the task's declared file scope
- One concern per PR — no unrelated changes riding along
- Tests present, in the same change, and actually exercising the behaviour
- Conventional commit, scoped by module

**Contract** (`docs/05-API.md`)

- Zod schemas in `packages/contracts`, imported not re-declared
- New error codes in the shared `ErrorCode` enum **and** the doc catalogue
- Cursor pagination — no `?page=` / `?offset=`
- No human-readable sentences returned for display
- `Accept-Language` honoured; `translationFallback` set where content may be missing

**Data** (`docs/04-DATA-MODEL.md`)

- `auth_*` tables untouched (ADR-003)
- Migration generated, not hand-written
- Meilisearch written **only** via `search_outbox` rows inserted in the same transaction
  as the data change — never called from a request path (ADR-002)
- Search results hydrated from Postgres with a visibility re-check, not returned raw
- No destructive migration without explicit owner approval in the PR description
- Points inserted into `point_events`, never `UPDATE user_stats.total_points`
- No computed percentage stored as source of truth

**Correctness-critical** — `assessment`, `attempts`, `scoring`, `certificates`

- Trace every query in the diff: can any of them return `is_correct`, a
  `short_answer_key`, or an `explanation` in a response serving an in-progress attempt?
  Trace it; do not assume the repository layer handled it
- `deadline_at` server-computed, re-checked on every answer write and at submit
- Submit idempotent; a replay cannot double-award points
- Answer-secrecy and deadline-enforcement integration tests present, unskipped, and
  extended to cover any new endpoint

**Security** (`docs/07-DEVOPS.md`)

- Guards present; ownership checked in addition to role
- Disallowed ProseMirror nodes **rejected with 400**, not sanitised and accepted (ADR-005)
- No passwords, tokens, cookies or attempt bodies in logs
- No CSP/CORS/rate-limit change without owner approval

**Versions** (`docs/02-TECH-STACK.md`)

- Imports and API usage match the pinned versions. Verify anything unfamiliar with
  context7 before flagging it — the stack may simply be newer than your training data

## Output

Grouped by severity, nothing else:

- **CRITICAL** — security hole, data loss, answer-key leak, timer bypass, or a Done-when
  criterion broken outright
- **MAJOR** — deviates from a doc or ADR in a way that needs rework later
- **MINOR** — convention, naming, polish

Each finding: `file:line` · one line on **why it matters** · a **pointer to the fix** (the
doc section or the concept, not the corrected code).

End with a one-line verdict: does the phase's Done-when bar hold, not hold, or is it not
yet testable? If it holds, say the owner may run `/phase-done` — but do not run it
yourself.
