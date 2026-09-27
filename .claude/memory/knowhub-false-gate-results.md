---
name: knowhub-false-gate-results
description: 'Two ways `pnpm verify` lies — a stale gitignored contracts/dist causes a false RED, and piping it hides its real exit code'
metadata:
  node_type: memory
  type: project
  originSessionId: 890b9e0a-55db-46b3-83a4-29f346815f65
  modified: 2026-08-30T09:19:41.955Z
---

Also (T16 merge abort, 2026-08-30, same class as T10): making a shared-contract field
REQUIRED broke a structural consumer (admin spec fixture) that a symbol-name grep can't
find. A branch adding a required field to a contracts schema must run EVERY package's
test+typecheck (admin/web included), not just the packages it edited — fixtures
construct shapes structurally.

Also (T10 merge abort, 2026-08-30): "targeted tests only" briefs let a red slip — T10
changed a shared contracts schema (required `gallery`), updated web fixtures, but never
ran `pnpm --filter @knowhub/contracts test`; its reviewer ran contracts TYPECHECK only.
Any branch touching packages/contracts must run that package's full test suite, and
reviewers must too — schema consumers' fixtures live in the contracts package itself.

Also (T9 merge, 2026-08-30): `pnpm test -- paths` does NOT filter — the bare `vitest run`
script ignores the arg and runs the FULL backend suite (~12 min). To run a subset, call
`node_modules/.bin/vitest run src/paths` (or `pnpm exec vitest run <path>`) directly.

Two mechanical ways the KnowHub gate reports something other than the truth. Both hit on
2026-08-25 merging T9. Neither is a defect in any branch.

**1. A stale `packages/contracts/dist` causes a FALSE TYPECHECK FAILURE after a merge.**
`backend` resolves contracts types through `../packages/contracts/dist/index.d.ts` — a
BUILD ARTIFACT, and `dist/` is gitignored. So merging a branch that adds a new contracts
export (a schema, a type, an error code) leaves the primary checkout's `dist` stale, and
`pnpm verify` fails at typecheck claiming the new export does not exist. The branch is
fine; the artifact is old. **Fix: `pnpm --filter @knowhub/contracts build`, then re-run
the gate.** Do NOT go looking for a bug in the merged code, and do NOT "fix" the import.
Expect this on every merge that touches `packages/contracts`, and note a worktree can pass
the gate while the primary checkout fails it for exactly this reason.

**2. `pnpm verify | tee | tail` reports the PIPE's exit code, not the gate's.**
In a pipeline the shell's `$?` is the LAST command's status, so `tail` succeeding masks a
failing gate — a false GREEN, which is the dangerous direction. `${PIPESTATUS[0]}` is a
bash-ism and comes back EMPTY in this repo's zsh (it is `$pipestatus[1]` there), so the
obvious guard silently does nothing. **Capture the exit code explicitly rather than
piping**, e.g. run the gate unpiped, or `pnpm verify > log 2>&1; code=$?`.

Related and independent: `pnpm verify` is a plain `&&` chain, so a failure at `test` means
`scripts/guards.sh` never ran at all — see [[knowhub-harness-gaps]]. Combining that with
trap 2 gives the worst case: a gate that failed, never reached the security guard, and
still reported success. **The reliable positive signal is seeing `guards: OK` printed** —
it is the last step, so reaching it proves every earlier step passed.
