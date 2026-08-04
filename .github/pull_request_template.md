# What

<!-- One or two sentences of observable behaviour. Not a list of files. -->

## Task

- Phase: <!-- e.g. Phase 5 — Attempts & grading -->
- Task: <!-- the task this PR closes -->
- File scope declared in the task: <!-- paths -->

## Checklist

- [ ] Stays inside the declared file scope — nothing else touched
- [ ] One concern only (no "while I was there" changes)
- [ ] Tests included in this PR and passing
- [ ] `pnpm lint`, `pnpm typecheck`, `pnpm test` pass locally
- [ ] Request/response shapes come from `packages/contracts`
- [ ] Any new error code added to the `ErrorCode` enum **and** `docs/05-API.md`
- [ ] Docs updated if behaviour diverged from them (separate commit)
- [ ] No roadmap checkbox ticked (only `/phase-done` does that)

## Database

- [ ] No DB changes, **or**:
- [ ] Schema edited in `backend/src/db/schema/*.ts` and migration **generated**, not hand-written
- [ ] `auth_*` tables untouched (ADR-003)
- [ ] Migration is backward compatible with the currently deployed version
- [ ] **Destructive change** (`DROP`, type narrowing) — owner approval quoted below:

> <!-- paste the owner's approval, or delete this block -->

## Correctness-critical (`assessment`, `attempts`, `scoring`, `certificates`)

- [ ] Not applicable, **or**:
- [ ] No query added can return `is_correct`, a `short_answer_key`, or an `explanation`
      for an in-progress attempt — traced, not assumed
- [ ] `deadline_at` remains server-computed and re-checked
- [ ] Answer-secrecy and deadline-enforcement tests extended, not bypassed
- [ ] Second reviewer on a different model requested

## Notes for the reviewer

<!-- Anything you noticed but deliberately left alone because it was out of scope.
     This is how the orchestrator finds the next task — do not skip it. -->
