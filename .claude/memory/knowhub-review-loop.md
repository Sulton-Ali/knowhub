---
name: knowhub-review-loop
description: 'How the owner wants agent work gated in KnowHub — two reviewers, tests proved by mutation, merge by a session that wrote none of it'
metadata:
  node_type: memory
  type: feedback
  originSessionId: f442081d-2b2f-4638-86a2-920a5801df1f
  modified: 2026-08-20T13:41:33.719Z
---

The owner runs KnowHub's documented loop for real: correctness-critical branches get
two reviewers on different models, CRITICAL/MAJOR close before merge, and the merging
session must have written none of the diff.

**Why:** across T19 and T4, review caught two tests that looked load-bearing and were
not — a shuffle test where every swap was a self-swap, and an exclusion test with a
~33% false pass because question selection is random whenever the pool exceeds
`question_count`. Neither would fail by running the suite. Reviewers also found a
stale fifth copy of a forbidden-column list that a first round had miscounted as four.

**Never run two agents against the primary checkout at once.** `docs/07-DEVOPS.md`
§ Worktrees requires a separate `git worktree` per concurrent writer, and a reviewer counts
as a writer — a reviewer asked to judge mutation evidence has both the tooling and the
motive to mutate the tree. Running two reviewers plus a scribe in one checkout on T6-B left
a staged revert of the branch's own constraint in the index; the scribe caught it and
refused to commit, but a "style: prettier" commit would otherwise have silently reverted
the change under review. Give every concurrent agent its own worktree, and put the
"mutate only in a throwaway copy under the scratchpad" line in every reviewer brief.

**This applies to any SHARED worktree, not just the primary checkout — 2026-08-11, T6-D
round 2.** An implementer and a reviewer were dispatched into `.claude/worktrees/t6d`
together. The reviewer was injecting disguised secret-reads into `attempt-marking.ts` to probe
the `guards.sh` boundary; the implementer's `pnpm typecheck` picked them up mid-injection and
reported `attempt-marking.ts(101,15): Cannot find name 'row'` in a 99-line file. It cost
nothing this time — the reviewer restored cleanly, the implementer correctly judged the error
spurious and stayed in scope — but a phantom gate failure in a file the implementer was told
not to touch is exactly the kind of noise that makes an agent widen scope to "fix" it. One
worktree per concurrent agent, reviewers included.

**The clearest proof the two-model rule pays for itself — T6-D, 2026-08-11.** Both
reviewers reviewed the same diff. Sonnet RAN the catastrophic-regex test, watched all 8
tests pass against live Postgres, and reported the ReDoS timeout as verified. Opus proved
the same test passes for the WRONG REASON: Postgres' regex engine is not a naive
backtracker, `^(a+)+$` returns in ~7 ms, so the timeout never fires and the whole
`ROLLBACK TO SAVEPOINT` recovery branch had zero coverage — confirmed by the `logger.error`
in that catch block never firing once across the suite. One reviewer's evidence was "the
test is green"; the other's was "I checked what makes it green". A single-reviewer round
merges that. Both independently also found the `guards.sh` purity check evadable, and the
SECOND-opinion model found the worse route (`.select(`/`.insert(`, the codebase's dominant
DB access pattern) that the first missed — so neither model dominates the other; the value
is in the disagreement.

**It paid off a second time on T6-D round 2, 2026-08-11 — with the roles reversed.** Opus
(reviewer 1) found that a whitespace-only `text_answer` skipped the empty short-circuit and
could score full marks. Sonnet (reviewer 2) found the CRITICAL: OR-ing all short-answer keys
into one `EXISTS` makes a correct answer's score depend on physical row order. **Neither model
found the other's finding**, and round 1 (also two models) had found neither. So the two-model
rule is not "a strong model plus a sanity check" — the second model finds different classes of
defect, and a round coming back clean is weak evidence when the previous round was not.

**Check the skip count, not just the pass count — 2026-08-20.** A merging session added a
check nobody asked for and it was the right one: `backend 599 passed | 25 skipped` does not
show whether the branch's NEW tests ran or were Docker-skipped inside that 25. It re-ran the
one file verbosely to prove they execute. Every integration test in this repo opens with
`if (!dockerAvailable) { context.skip(); return; }`, so a green gate can hide a test that
never ran. Ask for the per-file result, not the totals.

**Always verify a subagent's cleanup yourself.** A reviewer given permission to mutation-test
edited the branch worktree and restored it. That was correct — but I confirmed it with
`git status --porcelain` and a diff against the branch tip before trusting the tree, which
costs one command. Same for a merge: check the merge commit's parents, the fixed line's
presence on `main`, and the absence of attribution trailers rather than accepting the report.

**Ban unscoped process kills in the reviewer brief — 2026-08-21, T6-E1 round 3.** A reviewer
disclosed, unprompted and to its credit, that it ran `pkill -f "attempts-grading-write"` to
clear a hung job of its own. That pattern is not worktree-scoped, so it could have killed the
other reviewer's run of the same test file, or the gate run in the primary checkout, and the
victim would have seen an inexplicable failure in a file it was told not to touch. No damage
this time — every concurrent run reported a complete result — but per-worktree isolation does
NOT isolate processes. A worktree brief that says "mutate only in your own tree" must also say
"kill only processes you started, by PID". Related: the phantom-typecheck-error incident above.

**How to apply:** when a task claims a test proves a behaviour, ask it to prove that
by mutation — revert the production change and show the test goes red — not by
assertion. A GREEN test is not evidence the named behaviour occurred: require the
reviewer to show the failure path actually executed (a log line, a thrown SQLSTATE),
not just that the assertion held. Before scoping a doc-sync task, grep for every copy of the text yourself
rather than trusting a reviewer's count. Fence implementer scope tightly and say
"run `pnpm verify` exactly once"; an unfenced pass ran the gate six times and took
eight hours. See [[phase-5-state]].

## Reviewers must not experiment in the shared worktree (2026-09-15)

The M1 reviewer swapped metro.config.js for a stub inside the implementer's worktree to
prove a point, restored it — but the implementer's next round started inside that
window and found an unexplained uncommitted change. Rule for reviewer briefs: any
experiment (mutation, config swap) happens in a throwaway `git worktree add`/copy of the
branch, never in the implementer's worktree; the only allowed touch there is read.

## Mobile-specific review lessons (2026-09-15, Phase 8)

- React Query cache on a shared device: `['me', …]` keys MUST include the user id and
  be removed on session drop, or user B sees user A's cached data until refetch.
- A screen must never render data from route params (deep links are attacker input);
  read by id from a fetched/cached list and fail closed.
- A failed query must show an error state, never a default value (e.g. "0 points").
- Bearer on redirect: RN iOS RCTHTTPRequestHandler replaces headers on redirect and
  OkHttp strips Authorization cross-host — accidental safety; document, re-check on bumps.
