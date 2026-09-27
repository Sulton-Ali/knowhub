---
name: knowhub-harness-gaps
description: "Eight KnowHub gate gaps that let violations through: the commit-msg hook, the secret-column guard's false positives, unformatted drizzle output, verify testing a stale contracts dist, thin cover when a rule's only test is Docker-skippable, protections deletable with a green suite, code comments citing doc text that does not exist, and SQL compiling to a different function than the source reads as"
metadata:
  node_type: memory
  type: project
  originSessionId: b966bee5-2786-4067-b623-898f9f603d1e
  modified: 2026-08-31T12:45:19.492Z
---

Also (2026-08-30, T4b merge abort): the ADR-002 guard
(`search-outbox.request-path.test.ts`) substring-scans four source files for the
literal "meilisearch" — it fires on COMMENTS too. Don't write the word in
content/library repository+service files; say "search-index document" instead.

CONTENTION ESCALATION (2026-08-31, wave-2 merges): even IMPLEMENTER/REVIEWER
full-suite web/admin runs (vitest ~15 forks each) starve a concurrent merge gate's
pool on this box — not just twin backend Testcontainers gates. Orchestrator rule
learned: while a merge session is gating, do NOT dispatch tasks that run full app
suites; batch implementer waves BETWEEN gate windows, or grant the merge session
explicit gate priority + a quiet window (poll other-worktree vitest procs by
/proc cwd until 2 consecutive quiet checks, then one solo retry).

GATE CONTENTION IS A FALSE-RED SOURCE (2026-08-31, t25 merge): TWO concurrent backend
`pnpm verify` runs (t25 retry racing t30's self-gate) on the 8GB box produced two
consecutive infra-only reds — first a vitest worker-pool crash ("Worker exited
unexpectedly"), then a `beforeAll` Docker-availability probe timing out at 10s in
media-process.integration.test.ts — with 1436 backend tests PASSING and zero assertion
failures. Cause: 8.6GiB used / 7.7 swapped / 3.2 free, two Testcontainers suites racing
for Docker+ryuk. Signature of a contention false-red: the failure is a hook/pool/ENOSPC
error, not an assertion, and it's nowhere near the diff's files. Fix: SERIALIZE gates —
run ONE gate solo, clear /tmp/node-compile-cache first. WARNING: an
`until ! pgrep -f "pnpm verify" ...; done` wait-loop SELF-MATCHES (its own cmdline
contains "pnpm verify") and spins forever — match a narrower string or check by
worktree cwd instead. Dev box is 14GiB (prod VPS is the 8GiB one); the reds were
Docker/ryuk contention between two Testcontainers suites, not RAM. t25 gated green on
the 3rd solo attempt with identical code — proof the earlier reds were infra. Do not reset a merge on an infra-only
red; re-run clean first. Orchestrator lesson: with backend-touching branches, run merge
gates ONE AT A TIME on this box, not in parallel.

ENVIRONMENT (2026-08-30, T17 merge): /tmp is a 7.5G tmpfs shared by all sessions;
/tmp/node-compile-cache grew to 5.8G under 3 concurrent agent gate runs and filled it —
spurious ENOSPC/tool-capture failures. Clearing that cache is safe (V8 bytecode,
regenerates). Also: tool-level 2-min timeouts do NOT kill the underlying pnpm verify
process — orphaned runs pile up and add contention; merge sessions should pgrep and
kill their own leftovers. Throttle: avoid 3+ simultaneous full gates.

FLAKE STATUS CHANGE (T17 merge): create-knowhub-auth-client.spec.ts failed
DETERMINISTICALLY twice in one session (was intermittent) — may have graduated from
flake to regression; under investigation on clean main. Until resolved: isolation-run
decides (passes alone = proceed with both results recorded; fails alone = real red).

Second admin flake (T15 merge, 2026-08-30): `moderation-detail-view.component.spec.ts`
locale-fallback tests read English instead of Uzbek under FULL-SUITE contention only
(4 tests; clean in isolation) — likely shared Transloco/jsdom state across specs in
the vitest pool. Same rerun-once handling; same future ticket as the auth-client
flake (root-cause the admin suite's test isolation).

New (2026-08-30, T11b): `admin/src/app/auth/create-knowhub-auth-client.spec.ts` flakes
~1 run in 3 once the admin suite exceeds ~15 spec files — vi.mock module-caching race in
the Angular unit-test builder's worker pool; always that one test, passes in isolation.
Rerun-once policy for reviews/merges; needs a harness ticket, not a bundled fix.

Two gaps in KnowHub's local gate, both found on 2026-08-09 during T5 review, both still
open:

1. `.husky/commit-msg` strips attribution trailers with a grep hardcoded to Cursor's
   identity (`^Co-authored-by: Cursor <cursoragent@cursor\.com>$|^Made-with: Cursor$`).
   `AGENTS.md` bans ANY agent/tool attribution trailer, and `CLAUDE.md` makes Claude Code
   the implementing harness — whose own default is to append `Co-Authored-By: Claude ...`.
   So the ban is enforced against one agent and unenforced against the other. A trailer
   reached a T5 commit and was caught only by a reviewer reading commit messages.

2. `scripts/guards.sh`'s secret-column grep (`is_correct|isCorrect|answer_norm|...`) is a
   plain string match with no code/comment distinction, so it fires on English prose. The
   fix for a false positive is therefore to reword the comment — which over time teaches
   authors to describe a real leak in synonyms the grep misses, with no signal that the
   guard was dodged.

3. `drizzle-kit generate` does not emit Prettier-formatted JSON, and the repo's Prettier
   glob covers `.json` with no `.prettierignore` entry for `backend/drizzle`. So every
   migration task must run `prettier --write` on the new `meta/_journal.json` and
   `meta/NNNN_snapshot.json` or `pnpm verify` fails at its FIRST step, `format:check`,
   before any test runs. Every migration up to 0014 was formatted; T6-B's 0015 was not,
   and the gate caught it.

4. **`pnpm verify` never builds `packages/contracts`, and `backend` imports its compiled
   `dist/`, not its `src/`.** Found 2026-08-11 during T6-C. `packages/contracts/package.json`
   `exports` points at `./dist/index.js` (and `dist/cjs` for require); `dist/` is
   gitignored and is refreshed only by `pnpm install`'s `prepare` hook or an explicit
   `pnpm --filter @knowhub/contracts build`. `verify` is
   `format:check → lint → typecheck → test` — no build step. So **any edit to
   `packages/contracts/src` is tested against whatever `dist` that machine happens to
   hold**, and the gate can go green on stale code. It bit T6-C: the new schema rule
   appeared not to work and looked like a logic bug until the package was rebuilt by hand.
   Note `typecheck` reads `src` while `test` reads `dist`, so the two steps can disagree.
   **It is per-WORKTREE drift, not just per-machine — found 2026-08-11 merging T6-D.** Each
   worktree carries its own `dist`, and all real verification happens in per-task worktrees, so
   the PRIMARY checkout's `dist` silently rotted for two days: built 2026-08-09 13:17, while
   `a3f9af9` added `TEXT_ANSWER_MAX_LENGTH` on 2026-08-11 13:40. The post-merge `pnpm verify` on
   `main` then failed at typecheck with `TS2305 ... has no exported member
'TEXT_ANSWER_MAX_LENGTH'` — nothing to do with the branch being merged, and alarming until
   diagnosed. Implication: `pnpm verify` had probably not passed on the primary checkout's
   `main` since `a3f9af9`, because merges get verified on the BRANCH and nobody re-runs the gate
   on `main` afterwards. Run `pnpm --filter @knowhub/contracts build` in the primary checkout
   before believing any post-merge verify, and treat a green branch gate as saying nothing about
   `main`.

5. **A rule guarded ONLY by a Testcontainers test has thin cover — but `guards.sh` already
   closes the obvious hole.** Found 2026-08-11 by T6-C's second reviewer. Every integration
   test in `backend/src/attempts/` opens with
   `if (!dockerAvailable) { context.skip(); return; }`, and T6-C's round-1 MAJOR (the
   `textAnswer` bound short-circuiting `validateAnswerShape`) is caught by exactly one such
   test and by nothing in the contracts package — the reviewer re-added `.max(2000)` and all
   17 contracts tests stayed green.
   **Do not overstate this, as one session did:** `scripts/guards.sh` detects an unreachable
   container runtime and sets `fail=1`, so `pnpm verify` does NOT go silently green without
   Docker. The residual hole is only the documented opt-out
   `KNOWHUB_ALLOW_SKIPPED_INTEGRATION=1`, and the guard's own message already says such a
   run cannot be cited as Done-when evidence. Still worth a second assertion at the
   pure/unit layer when a rule's only guard is a skippable integration test — but as
   coverage depth, not as an open gate.

6. **A protection the docs call load-bearing can be DELETED with the whole suite green.**
   Found 2026-08-11 by T6-D's round-3 reviewers, who mutation-tested every line of the new
   marking code rather than reading it. Three separate protections in
   `attempts-short-answer-marking.repository.ts` each vanished without a single test
   failing: `SET LOCAL statement_timeout = '250ms'`, the `kh_unaccent(...)` call, and the
   error-path `RELEASE SAVEPOINT`. `docs/04-DATA-MODEL.md` § 7 names the first two as two of
   the THREE reasons short-answer matching cannot move to Node — so the gate permitted
   deleting the justification for the design. The tests all asserted the protection's
   _aftermath_ (the timeout is lifted again; the match returns the right boolean on ASCII
   fixtures) and never that the protection itself fired.
   **Generalise this:** when a doc justifies a design by naming a mechanism, there must be a
   test that fails when that mechanism is removed. Ask of every guard, timeout, normalisation
   call and cleanup statement: _if I delete this line, does anything go red?_

7. **A code comment can cite a doc passage that does not exist.** Same round. Both the
   repository comment and a test quoted `docs/04-DATA-MODEL.md` § 7 for "one savepoint per
   question, released or rolled back" — a phrase present in NO version of the doc, checked
   across four commits. The rule it invented was real and load-bearing, but non-normative and
   untested, so it read as settled spec while being one agent's invention. In a repo where
   `docs/` IS the specification, verify a quoted citation before trusting it; a reviewer
   caught this only by grepping the doc for the quoted string.

8. **SQL can compile to a different function than the one you read in the source, and
   nothing in the gate looks at the compiled plan.** Found 2026-08-20 in
   `search-drain.service.ts`. `substring(${col} from ${claimTsStart})` reads as
   "from character 22", but `claimTsStart` goes out as a **bound parameter**, so Postgres
   resolves `substring(text, text)` — the POSIX-**regex** overload — and searches for the
   pattern `22`. Source review cannot catch this: the TypeScript is correct, the SQL string
   is correct, and the defect is created by parameter binding at plan time. `EXPLAIN
(verbose, costs off)` printed `"substring"(y.last_error, '22'::text)` and ended a
   multi-hour hunt in one line. **Two rules follow.** When a hand-written `sql\`\`` fragment
calls a function whose arguments select an overload (`substring`, `trim`, `position`,
`overlay`, `extract`), cast the discriminating argument explicitly (`${n}::int`) and say
in a comment why the cast is load-bearing, or a later reader will delete it as noise.
And when behaviour contradicts the SQL you believe you wrote, read the compiled
`Filter:` line before theorising about isolation levels — this bug was blamed on READ
   COMMITTED and EvalPlanQual for nine days.
   Note this is gap 6 in its worst form: the stale-lease branch had **no test at all**, so
   a mechanism that had never once worked sat behind a green suite, and the failure surfaced
   only when wall-clock digits happened to contain "22".

**Why:** all eight are gates that exist to catch a specific violation and that failed to
catch it, or a generated artifact the gate rejects with no tooling to prevent it. None is
visible from reading the code they guard.

**How to apply:** when dispatching any subagent that will commit in this repo, tell it
explicitly not to add an attribution trailer — the harness default overrides otherwise.
When a task touches `packages/contracts`, tell it to run
`pnpm --filter @knowhub/contracts build` before believing any backend test result, and
treat a green `pnpm verify` on a contracts diff as unproven until the package was rebuilt.
When a guards.sh secret-column hit is a comment, reword it, but never add the file to
`secret_column_allowlist`: allowlisting an attempts/assessment file blinds the grep for
exactly the file a leak would be written in, which was already caught once as a MAJOR on
T4. See [[phase-5-state]] and [[knowhub-review-loop]].

## Agent-run reliability (observed 2026-08-23/24, one session)

Seven agent failures in one session: four silent stalls at the 600s watchdog, one
"Request timed out", one 529 Overloaded, one session-exit with no completion record.
The machine was healthy every time (11Gi free, load ~0.1, no orphaned Testcontainers).

**Do not read a model into this.** The first four stalls were all on one model and
switching models appeared to fix it, but the later failures hit a different model and one
returned an explicit **529 Overloaded** — server-side capacity. Correlation, not causation.

**How to apply:**

- Every long agent brief gets: print a progress line before AND after each command; STOP
  and report at a stated time budget; a partial report with an honest "not tested" list
  beats a complete one that never arrives.
- Prefer `SendMessage` to resume a dead agent over re-dispatching — the transcript
  survives and the diff read is already paid for.
- **A hand-run mutation has no `finally`.** A reviewer killed mid-mutation leaves the
  mutated file on disk; the next run reads it as baseline and reports a fabricated finding
  or a fabricated pass. This actually happened: a timeout left
  `@ThrottleAttemptSubmit()` deleted in a reviewer worktree. ALWAYS `git status --short`
  every worktree after an agent dies, inspect residue before restoring it, and instruct
  reviewers to restore-and-confirm after each mutation.
- Work only ever advances through a commit, so a failure in a throwaway worktree costs
  time and never work. Keep it that way.

## Gate-wait deadlock (2026-09-13)

Briefs told agents to wait for the primary gate with `pgrep -f "pnpm verify"`. Each
agent's own wait loop (`until ! pgrep -f "pnpm verify"; do sleep 5; done`) contains
that string, so several waiting agents matched EACH OTHER and spun forever after the
real gate had exited. Use `ps -eo args= | grep -E '^node [^ ]*pnpm verify( |$)'` —
the real gate's argv starts with `node …/pnpm verify`; wait loops start with `bash`/`sh`.

## Gate OOM-kill under parallel agents (2026-09-13)

With 3 implementers + reviewers running admin suites and Playwright while a merge
session ran `pnpm verify`, the box OOM-killed the gate mid admin/web build (backend had
already passed, zero assertion failures). Signature: process killed, no failing test.
Fix: wait ~2 min, confirm memory recovered, re-run once solo. Do not start `ng serve`
or Playwright while a gate is in its build phase.

## admin/web `typecheck` does not compile spec files (2026-09-13)

`pnpm --filter admin typecheck` / `web typecheck` = `ng build` on tsconfig.app.json —
spec files are excluded. A contract change that adds a REQUIRED field passes typecheck
and fails only in `ng test` (TS2741 on fixture literals). Any branch that changes a
contract consumed by admin/web must run `pnpm --filter admin test` and `web test`
(after `contracts build`) before hand-off; reviewers should demand it.

## Subagents cannot reach context7 (2026-09-15)

Two subagents (implementer F7, reviewer F7) reported `mcp__context7__*` is NOT in their
tool list even though AGENTS.md § MCP tells them to verify APIs there. Briefs that say
"verify on context7" silently degrade to "verify empirically". Either the orchestrator
does the context7 lookup and pastes the relevant doc excerpt into the brief, or the
brief must name an empirical fallback (drive the pinned compiler/library directly).

## Two merge sessions on one primary checkout (2026-09-15)

F10's merge session started merging while F12's `pnpm verify` was still running (its
"wait until no gate" loop found a gap between F12's i18n test and its verify start, or
polled too coarsely). A concurrent merge stages foreign files into the tree that a live
gate is reading. RULE for future merge briefs: take a lock — create
`.claude/merge.lock` (contents: branch + pid) in the primary checkout before `git merge`,
refuse to start if it exists, delete it only after the gate reports; the orchestrator
dispatches ONE merge session at a time and waits for its report before the next.

## Branches must rebase onto main before hand-off (2026-09-15)

M4 was gated green in its worktree but red on main: main had meanwhile widened the
prettier glob to tsx, and the branch's tests were never checked against it. Merge
sessions then fix-forward with a style commit — noise. Rule for implementer briefs: last
step before reporting = `git rebase main` + re-run the scoped gate on the rebased tip.
