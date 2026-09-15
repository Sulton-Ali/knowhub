# 08 — AI Workflow

KnowHub is built AI-native: the owner writes **zero production code**. Architecture,
decomposition, review and acceptance are human. Every line of implementation comes from
directed agents.

This is not a productivity note. It is the thesis of the project, and this document is a
deliverable — the other three portfolio projects (PayFlow, GridPulse, Askly) were built
the opposite way, with AI as mentor and the owner as author. KnowHub inverts that to
answer a different question: _can this person direct an agent fleet to ship a real
multi-application product?_

## The fleet

The fleet is Claude-only (owner decision, 2026-08-28 — Cursor and its Grok/Composer
models were dropped when the subscription changed; `.cursor/rules/` was removed with it).

| Role              | Model               | Does                                                                                                                                                                                      | Never does                                                                  |
| ----------------- | ------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------- |
| **Owner** (human) | —                   | Sets scope, approves architecture, resolves ambiguity, approves dependencies, accepts or rejects a closed phase                                                                           | Write production code; run the loop by hand. Merging is delegated to agents |
| **Orchestrator**  | Fable 5.1           | **The interactive session itself** — talks with the owner, reasons about tasks, decomposes, spawns subagents with the _minimum_ context each needs, sequences, merges, tracks the roadmap | Implement. An orchestrator that starts coding has stopped orchestrating     |
| **Implementer**   | Sonnet 5            | Writes code and tests for exactly one scoped task                                                                                                                                         | Touch files outside its brief; tick roadmap boxes; merge                    |
| **Reviewer**      | Opus 5 (+ Sonnet 5) | Reviews a diff against the docs and the phase bar; reports findings. Ordinary branches: one Opus review. Correctness-critical: Opus **and** Sonnet, split scope                           | Fix what it finds — a reviewer that edits has reviewed its own work         |
| **Scribe**        | Haiku 4.5           | Bulk reads, searches, web lookups, file moves, formatting, changelogs, commit messages                                                                                                    | Make a design decision                                                      |
| **DB agent**      | Sonnet 5            | Drizzle schema edits, generated migrations, seed data                                                                                                                                     | Hand-write SQL migrations; run a destructive migration                      |

**The orchestrator is not a subagent, and it does not execute.** The session the owner
is talking to IS the orchestrator, running on Fable 5.1 — the brain of the system. There is
no `.claude/agents/orchestrator.md` any more: spawning the brain inside the brain only
duplicates context. The orchestrator reasons, decomposes, spawns agents with the minimum
context each needs, tracks the roadmap, and reports to the owner. **It produces no work
product itself**: no file edits, no implementation, no test runs, no gates, no merges —
each of those is delegated to the proper agent. Light read-only orientation needed to
reason or dispatch is fine; bulk reading goes to the scribe.

**Merging is delegated like everything else.** A fresh Sonnet session that wrote none of
the diff runs the merge checklist and `pnpm verify` itself, then merges `--no-ff`
(`07-DEVOPS.md` § Branch and PR protocol). The gate rule is unchanged: the session that
merges is the session that ran the gate. The orchestrator reads the merge report and
tracks the result; it never performs the merge.

**Review models.** Ordinary branches get ONE reviewer on Opus (owner ruling 2026-09-13:
Opus is the default reviewer). Correctness-critical branches — the attempt lifecycle,
anything reading a secret column, the ADR-005 rich-text path — get **two reviewers on
different models: Opus and Sonnet**, each in a fresh session, ideally with split scopes
(e.g. correctness vs. secrecy/authorization). The different-model requirement is about the
REVIEWERS, not merely differing from the implementer. The dispatcher sets the model per
`Agent` call; the reviewer definition's default is Opus.

Model choice is a cost decision, not a status one. Bulk reading and mechanical edits go
to the scribe model — spending orchestrator tokens on reading forty files is waste, and
the orchestrator's context is the scarce resource worth protecting.

## The loop

```mermaid
flowchart TD
  A["/phase-start — orchestrator reads 06-ROADMAP.md<br/>identifies the current phase"] --> B[Decompose into tasks with explicit file scope]
  B --> C{Ambiguous?}
  C -->|yes| D[Ask the owner. Do not guess.]
  D --> B
  C -->|no| E[Dispatch implementer with minimum context]
  E --> F[Implementer writes code + tests, opens a PR]
  F --> G["/phase-review — reviewer agent, fresh session"]
  G --> H{Findings?}
  H -->|yes| I[Report to owner → owner decides → implementer fixes]
  I --> G
  H -->|no| J["Third session runs the merge checklist<br/>and merges --no-ff"]
  J --> K{All tasks done?}
  K -->|no| E
  K -->|yes| L["/phase-done — verify the Done-when bar<br/>then tick the boxes"]
  L --> A
```

### Operating constraints (owner-locked 2026-08-05)

Lessons from Phase 2 Wave 1. These do not replace the loop above — they keep it from
collapsing under parallel agents.

1. **One writer per worktree.** Never dispatch two implementers (or an implementer plus a
   merger) against the same git checkout. Parallel work uses `git worktree add` (under
   `.claude/worktrees/`, already gitignored) or runs strictly serial on one tree. A shared
   checkout is how branches get contaminated and mid-merge `checkout` steals the tree.
2. **Merge early, in dependency order.** Prefer contracts → schema → services →
   controllers → clients. Do not stack a long pile of unmerged tips that all assume the
   same `main`. Schema tasks that both emit the next Drizzle migration number must be
   serial: merge the first, then rebase and **regenerate** the second (never hand-rename).
3. **Cap review rounds on ordinary modules.** On APPROVE with only MINOR / NIT findings,
   merge and open a follow-up task if needed — do not burn cycles on optional hardening
   in the same PR. **Exception:** correctness-critical modules and ADR-005 rich-text
   security still require a clean dual-model gate (see Rule 10).
4. **The orchestrator owns the queue.** It decides what runs next and when to merge. The
   merging session must hold the primary checkout (or a dedicated merge worktree) until
   the merge commits land; it does not start while another agent can `git checkout` that
   tree.

## Context discipline

The single biggest failure mode in agent-built software is an agent with too much
context making a confident change in the wrong place. The orchestrator's real job is
**deciding what each agent is not allowed to see.**

Every dispatched task carries exactly this and nothing more:

1. **The goal** — one or two sentences, in terms of observable behaviour.
2. **The file scope** — the paths it may create or modify. Anything else is out of
   bounds, and touching it is a review finding regardless of whether the code is good.
3. **The doc sections that apply** — pointers, not paste. `04-DATA-MODEL.md § 7` and
   `05-API.md § Assessment — taking a test`, not the whole file.
4. **The acceptance check** — the test that must pass, or the behaviour to demonstrate.
5. **Known traps** — the specific things previous agents got wrong here.

An implementer that needs context outside its brief must **stop and ask**, not go
reading. That request is a signal the decomposition was wrong, and the fix belongs in the
task, not in the agent.

## Rules

These are enforced in `AGENTS.md` and are non-negotiable.

1. **No agent merges its own work.** Reviewer and implementer are separate sessions, and
   the merge is performed by a third session that wrote none of the diff. Agents merge —
   the owner delegated that on 2026-08-04 — but never their own code. What makes the gate
   real is the separation of sessions, not the presence of a human at the end of it.
2. **Reviewers report; they never fix.** A reviewer that edits has reviewed itself.
3. **The docs are the specification.** Code disagreeing with `docs/` is a bug in the
   code — unless the owner rules the doc wrong, in which case the doc is fixed _first_,
   in its own commit.
4. **Roadmap boxes are ticked only by `/phase-done`.** Never by hand, never
   speculatively.
5. **Ask, don't guess.** An ambiguity in a spec is escalated to the owner. A guess that
   happens to be right is still a process failure, because the next one will not be.
6. **Pinned versions are checked against the registry**, never against training data
   (`02-TECH-STACK.md`).
7. **Destructive migrations need explicit owner approval** in the PR description.
8. **One task, one PR, one concern.** An agent that "also fixed" something unrelated gets
   the PR sent back.
9. **Tests are written by the implementer, in the same PR.** Not "later", not by a
   separate agent — untested agent code is unreviewable at volume.
10. **Correctness-critical code gets a second reviewer** on a different model. That means
    everything in `assessment`, `attempts`, `scoring` and `certificates`, plus
    **ADR-005 rich-text allow-list / HTML render** (reject-not-sanitise is a security
    promise, not ordinary content CRUD).

## What only the owner decides

Agents propose; the owner decides. Escalate rather than guess on:

- Any change to `01-OVERVIEW.md` scope, or anything in § Non-goals
- New dependencies, or version bumps of pinned ones
- New ADRs, or reversal of an existing one
- Schema changes beyond additive columns; anything destructive
- Auth, authorization, rate limits, CSP, CORS
- Anything touching answer secrecy or attempt timing (ADR-007)
- Anything that costs money — a paid service, a new host, an LLM call
- Publishing, deploying, or anything that reaches a real user

## Tooling

| File              | Purpose                                                                       |
| ----------------- | ----------------------------------------------------------------------------- |
| `AGENTS.md`       | Source of truth for agent behaviour. `CLAUDE.md` delegates to it.             |
| `.claude/agents/` | Subagent definitions with per-role tool restrictions                          |
| `.claude/skills/` | `/phase-start`, `/phase-review`, `/phase-done`, `/new-module`                 |
| `.mcp.json`       | context7 + local postgres MCP (`@modelcontextprotocol/server-postgres@0.6.2`) |

**context7 is not optional.** This stack is current as of August 2026 — Angular 22,
NestJS 11.1, Expo 57, better-auth 1.6, Drizzle 0.45. Model training data lags. Verify
API surfaces against context7 before asserting how something works, and especially
before "fixing" code that looks unfamiliar.

## Measuring the process

Tracked honestly in the phase log, including the numbers that look bad:

| Metric                                       | Target            | What a bad number means                                                  |
| -------------------------------------------- | ----------------- | ------------------------------------------------------------------------ |
| Human-written production lines               | 0                 | The process failed; log where and why                                    |
| Review catch rate                            | > 0               | Near zero means the review gate is theatre, not that agents are flawless |
| Rework rate (phases needing a second pass)   | falling           | Measures the **owner's** specs, not the agents                           |
| Escalations per phase                        | non-zero, falling | Zero escalations means agents are guessing                               |
| Correctness-critical defects reaching `main` | 0                 | The only category with no acceptable rate                                |

**Phase 0 actuals (2026-08-04):** human-written production lines = 0. Review catch rate >
0 (scope hygiene on Karpathy docs; commitlint vs `merge:` subjects; Postgres 18 volume
mount). Escalations non-zero (tooling/Docker pins, husky, Cursor-only Grok/Composer,
remote deferred for CI until Phase 8 / MVP readiness). Correctness-critical defects =
n/a (no such modules yet).

**Phase 1 actuals (2026-08-05):** human-written production lines = 0. Escalations non-zero
(T12 OAuth deferred to Phase 8 until client secrets; T11 mobile refresh/JWT deferred;
UI stack confirmed Tailwind+CDK / Material; local Node 24.17 vs engines `>=24.19`).
Review catch rate > 0 (auth drizzle schema keys vs `modelName`; `/auth` proxy vs Angular
UI routes; Testcontainers vs Compose `DATABASE_URL`). Correctness-critical defects = n/a
(assessment/attempts/scoring/certificates not in scope yet).

**Phase 2 actuals (2026-08-06):** human-written production lines = 0. Escalations non-zero
(gallery attach → Phase 7; `zod@4.4.3` direct on `web/` for Vite SSR; `allowedHosts`
localhost only until deploy host exists; published re-edit first-publish path). Review
catch rate > 0 (cover PATCH on published → NOT_EDITABLE; ng serve missing `zod`; empty
`allowedHosts` blocked prod SSR). Correctness-critical defects = n/a.

**Phase 3 actuals (2026-08-06):** human-written production lines = 0. Escalations non-zero
(`meilisearch@0.60` approved; library moderation = `in_review` + moderator PATCH;
`usage_count` transactional + rebuild job; Meili bootstrap only `content`+`library` for
Phase 3; T21 authoring contracts pulled into Phase 3). Review catch rate > 0 (seed corpus
non-UUID author broke public content list; drain concurrent test polluted by
`seedSearchCorpus` outbox; seed CLI `main()` ran under Vitest import). Correctness-critical
defects = n/a (assessment/attempts not in scope yet).

**Phase 4 actuals (2026-08-06):** human-written production lines = 0 (AI-native; owner
production input = architecture, decompose, review and accept only). Escalations non-zero
(Meilisearch `tests` index deferred; GET `/tests/{id}` for web cold-open deferred;
certificate PDF layout and template admin stay Phase 6). Review catch rate > 0 (bulk-import
template download). Correctness-critical defects = n/a (attempts/scoring not in scope yet;
authoring only).

**Phase 5 actuals (2026-08-28):** human-written production lines = 0 (AI-native; owner
production input = architecture, decompose, approve and accept only). Escalations non-zero
(analytics authorization, denominator, null-vs-zero rates and prompt-sampling all
owner-delegated after the spec gap was raised; `guards.sh`
`correctness_token_scoped_allowlist` widened by two analytics files with explicit owner
approval — answer secrecy). Review catch rate > 0 and materially so: a MAJOR display
rounding that could contradict `passed`; an answers-hidden banner that read a partial
reveal as total; a mutation table reported 16/16 killed whose `.every`→`.some` quantifier
had in fact SURVIVED; a status-filter mutation that survived because no test covered
`expired`; and a reviewer-relayed premise about BullMQ retention that turned out to be
wrong when the implementer checked it against `search.drain`. Correctness-critical defects
reaching `main` = 0. Two reviewers on different models were used for the attempt lifecycle,
answer-secrecy and analytics branches; one reviewer for queue wiring and UI, per the owner's
2026-08-25 ruling that the two-reviewer gate is for correctness-critical work only.

**Phase 6 actuals (2026-08-29):** human-written production lines = 0 (AI-native; orchestrator
on Fable 5 never executed; Claude-only fleet). Escalations non-zero (certificate template
admin CRUD, streaks, per-user rebuild paths, Testcontainers env capture, deleted-account
moderation, Playwright e2e — all explicitly deferred to Phase 7/post-MVP by owner). Review
catch rate > 0 (pdf-lib glyph subsetter issue, certificates_count staleness on rebuild
ordering). Correctness-critical defects reaching `main` = 0. Two reviewers on different
models were used for the scoring and certificates branches; one reviewer for badge,
point-event, and leaderboard branches, per the correctness-critical scope rule.

**Phase 7 actuals (2026-08-31):** human-written production lines = 0 (AI-native; orchestrator
on Fable 5 never executed; Claude-only fleet). Escalations non-zero (~24 owner rulings incl.
self-moderation bans, library transition whitelist, completions spec, admin-stats partition
semantics, `GET /me/roles`, the returnUrl convention, and the UI redesign scoping to Phase
7.5). Review catch rate > 0: Opus second reviews caught a deploy-aborting migration backfill
(T4b), a moderation status-laundering hole (T13), and a `DefaultUrlSerializer` outlet-group
open-redirect bypass (t27) the first review missed; the live bar walk caught three unaudited
bar steps (t31); the full merge gate caught a cross-file stale test assertion the scoped
mutation tests could not see. Correctness-critical defects reaching `main` = 0. Two reviewers
on different models were used for the moderation decide()/revision branches and the returnUrl
validator, per the correctness-critical scope rule.

**Phase 7.5 actuals (2026-09-15):** human-written production lines = 0 (AI-native;
orchestrator on Fable 5.1 never executed; Claude-only fleet). Escalations non-zero (~10
owner rulings, incl. admin-first-then-web sequencing, the approved design canvas as
source of truth, and scoping owner findings F1–F13 after the C/D boxes landed). Review
catch rate > 0 and found real defects on nearly every branch: illegal notification types
left in the seed data, a drawer that blocked focus while marked inert, a dialog
max-height rule that lost to Angular CDK's runtime-injected styles until specificity was
fixed (F5/F8), and `body` overflow clipping the auth pages. Correctness-critical defects
reaching `main` = 0 (this phase touched no `assessment`/`attempts`/`scoring`/
`certificates`/ADR-005 code, so the two-reviewer gate did not apply). The live bar walk
itself caught one residual: a shared report-button component on two web detail pages
still styled with raw `slate-*` Tailwind utilities instead of `kh-color-*` tokens —
logged as deferred rather than reworked, since it is cosmetically indistinguishable from
the token palette and the owner had already accepted the running apps.

## Known failure modes

Written down because they _will_ happen, and recognising them fast is most of the skill:

- **Confident wrong version.** An agent writes Angular 21 or NestJS 10 patterns from
  training data. → Pin versions, use context7, make the reviewer check imports.
- **Scope creep inside a PR.** "While I was there I also refactored…" → Reject the PR.
  The refactor may be right; it is not this task.
- **Silent spec drift.** Code and docs diverge, and later agents read the code as truth.
  → `/phase-review` diffs behaviour against `docs/`, not just against itself.
- **Sanitising instead of rejecting.** An agent "helpfully" sanitises bad rich-text input
  rather than returning `400`, quietly voiding ADR-005. → Explicit review checklist item.
- **The "just index it after commit" shortcut.** An agent awaits a Meilisearch call in a
  service instead of writing a `search_outbox` row inside the transaction. It works in
  every test and loses documents in production whenever the process dies mid-write.
  → Called out in `04-DATA-MODEL.md § 11`; a review checklist item.
- **Trusting the index.** An agent returns Meilisearch hits directly instead of hydrating
  from Postgres, and a stale document leaks an unpublished item. → Integration test.
- **Answer-key leak via a new endpoint.** Someone adds an innocuous test-detail endpoint
  that joins `question_options` and serialises the row. → Repository-layer read methods
  plus the integration test that must be extended, never bypassed.
- **Roadmap optimism.** An agent ticks boxes because the code exists. → Only
  `/phase-done` ticks, and only after the Done-when bar is exercised.
- **Shared checkout thrash.** Parallel agents `git checkout` the same working tree;
  branches pick up foreign commits, merges land on the wrong tip. → One writer per
  worktree; merger holds the tree (§ Operating constraints).
- **Migration number collision.** Two schema PRs both generate `000N` with the same
  snapshot `prevId`. Renaming the file breaks the chain silently. → Merge the first,
  rebase the second, `db:generate` for `000N+1`.
- **Unmerged tip pile.** Ten green branches, none on `main`, conflicts explode at
  integrate time. → Merge early in dependency order.
- **A pin that does not bite.** A test exists for the rule and a comment says it is covered,
  but breaking the rule leaves the suite green — the assertion never reads the field, or the
  fixture cannot produce the failure. This is by far the most common review finding in this
  repo, and a passing gate cannot see it. → Never accept "there is a test" as evidence.
  Break the production line deliberately, on its own, and watch a NAMED assertion fail. If
  nothing fails, the pin is decorative.
- **A mutation killed once is not killed.** When a kill depends on which row an unordered
  query returns, a mutation can die eight times and survive the ninth. This has happened
  here: a fixture seeded decoy rows beside a real one, so dropping a `WHERE` clause matched
  three rows and `const [row] = …` picked an arbitrary one. → Design the fixture so the
  MUTATED state matches exactly one row; where that is impossible, re-run before believing
  it. Never add `ORDER BY`/`LIMIT` to correct production code just to stabilise a test.
- **Mutation residue from a dead agent.** A reviewer mutating by hand has no `finally`. An
  agent killed mid-mutation leaves the mutated file on disk, and the next run reads it as
  its own baseline — then reports a fabricated finding, or a fabricated pass. → After any
  agent dies, `git status --short` every worktree and inspect the residue before restoring
  it. Scripted mutation harnesses refuse to start on a dirty target for this reason.
- **The template carries the defect.** "Follow the existing pattern" is the right default and
  it is not a substitute for reading what the pattern does. A queue-service test in this repo
  asserts its scheduling interval against the same exported constant the production code
  reads, so changing that constant moves both sides together and the assertion cannot fail —
  and the next module to copy the file inherits a pin that does not bite. → When you copy a
  file, mutate the thing it claims to check before trusting it, and fix the original in its
  own task rather than propagating it.
- **An orchestrator closing a reviewer's finding.** A reviewer returns `CHANGES REQUIRED`,
  the gap is then filled by someone else, and the coordinator decides the objection is
  satisfied and merges. The verdict was never the coordinator's to overturn. → Send the new
  evidence back to the reviewer that raised it and let it rule. A gate the orchestrator can
  wave through is not a gate. Note the corollary: a reviewer that declines to approve because
  it ran out of budget before proving anything is doing its job, not failing at it.
- **Harness memory watchdog kills the gate.** Claude Code kills long backgrounded commands
  for "low memory" when swap is high even with 8+ GB RAM free. Symptom: `pnpm verify` dies
  with no exit line, even during `format:check`. → Stop idle dev servers and orphaned
  worktree processes, run the gate detached (see § Merge session mechanics in 07-DEVOPS.md).
- **Guarantee without a test.** A correctness rule stated in a code comment (client clock
  never gates submit; flush before submit; client-side schema rejection) ships with zero
  tests pinning it. Reviewers must mutate the guarantee and watch a test fail; implementers
  must ship the pin. → Never accept "the rule is documented" as evidence. Break the
  production line deliberately, on its own, and watch a NAMED assertion fail. If nothing
  fails, the guarantee is decorative.
- **Cache-cleared test passes vacuously.** A TanStack Query test asserting an entry was
  removed must use `gcTime: Infinity` for that client; with `gcTime: 0` the library's own
  GC deletes the entry and a no-op guard still passes. Likewise `isFetchNextPageError`
  implies `isError` — a full-list error state must check `isError && !isFetchNextPageError`.
  → Verify query-cache behaviour before trusting a "the state was cleared" assertion.
