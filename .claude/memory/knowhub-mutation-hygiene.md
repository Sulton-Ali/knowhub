---
name: knowhub-mutation-hygiene
description: 'Commit before mutating, revert immediately, and mutate every failure mode of a line — three rules learned from real losses'
metadata:
  node_type: memory
  type: feedback
  originSessionId: 890b9e0a-55db-46b3-83a4-29f346815f65
  modified: 2026-08-25T05:18:58.794Z
---

Three mutation-testing rules this project paid for. They compound: each one has caused a
real loss on its own.

**1. COMMIT BEFORE MUTATING.** `git checkout -- <file>` restores from HEAD, not from your
pre-mutation working state. A T10-B implementer mutated a file while its own fix was still
uncommitted; the revert silently DELETED the fix, and it committed a spec-only red tree
before catching it on a later grep. If the tree is committed first, `git checkout --` and
"pre-mutation state" are the same thing and the revert is always safe.

**2. REVERT IMMEDIATELY AFTER OBSERVING, never in a batch at the end.** A reviewer stalled
on a watchdog between mutate and revert and left `app.routes.server.ts` mutated in the
worktree — the route-order mutation that ships a prerendered shell of a live exam. Any gate
run against that tree would have measured mutated code. Always `git status --short` every
worktree after an agent dies (see [[knowhub-harness-gaps]]); the residue is invisible
otherwise.

**3. MUTATE EVERY FAILURE MODE OF A LINE, not just one.** `items.every(i => i.correctAnswer
=== undefined)` has TWO independent modes: the OPERAND (`=== undefined` → `!== undefined`)
and the QUANTIFIER (`.every` → `.some`). T10-B mutated only the operand, saw it die, and
reported the line pinned — but `.some()` survived all 14 tests, because both fixtures were
all-or-nothing and could not tell the quantifiers apart. **A mutation table's kill count is
not coverage; it is a list of the modes someone happened to think of.** For a predicate,
ask separately: wrong comparison? wrong quantifier? wrong boundary? missing guard?
Fixtures that are all-or-nothing cannot pin a quantifier — you need a MIXED fixture.

Corollary that keeps proving itself: **never trust a mutation table you did not run.** In
Phase 5 alone, re-running caught a flaky pin, an unpinned WHERE clause, a tautological
assertion, and this quantifier gap. See [[knowhub-review-loop]] and
[[knowhub-flaky-pin-mutations]].
