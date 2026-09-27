---
name: phase-5-state
description: 'Where KnowHub Phase 5 (attempts & grading) stands, and where the follow-up backlog is recorded'
metadata:
  node_type: memory
  type: project
  originSessionId: 89074692-cc73-42ea-839f-a71f32a77eac
  modified: 2026-08-23T09:40:00.000Z
---

**START HERE — state as of 2026-08-23 (SECOND session of the day).** `main` is at `6d174b0`
— **T6-F IS NOW MERGED.** Its two reviews are done and it is off the unmerged pile. `t6g`
and `t7a` remain unmerged; `t6g` is under review right now, `t7a` has had NO review yet.

**MERGE ORDER STILL FORCED: `t7a` LAST**, because it is stacked on `t6f`. Now that `t6f` is
in `main`, `git diff main...phase-5/t7a-submit-service` finally shows t7a's OWN work alone.
`t6g` was cut from the old main and is independent — three-dot diff still isolates it.

**T6-F's TWO REVIEWS — both APPROVE, no BLOCKING, no MAJOR.** Reviewer 2 (Sonnet): verify
green at backend 666/25, shipped harness 5 killed / 0 survived / exit 0, tree clean, each
pin traced to the reason its comment gives. Reviewer 1 (Opus) confirmed the same and ran
FIVE further mutations of its own; four killed, and one SURVIVED — see the follow-up list
below. Merged at `6d174b0` with the checklist stated in the body.

**T6-F FOLLOW-UP BACKLOG — four MINOR and one NIT, deliberately NOT fixed before merge**
(07-DEVOPS.md § Review cadence merges on MINOR/NIT rather than looping again on the same
tip). Whoever picks these up must NOT be the session that merged them:

1. `attempts-grading.service.ts` — the `trigger` union is not exhaustive. `status` and
   `markSubmitted` are two independent equality tests, so a third trigger compiles silently
   and lands on a policy nobody chose. The same file already uses `switch` + `satisfies
never` for `QuestionType` at `isOptionBased`. BOTH reviewers found this one independently.
2. The race test's discriminating window is not asserted. It relies on setup finishing
   inside `deadlineAt = Date.now() + 400`; on a loaded box the attempt is already late when
   `gradeAttempt` is called, the mutation produces `expired` too, and the test goes green
   proving nothing. Fix: after `waitForBlockedOnLock` resolves, assert
   `Date.now() < deadlineAt.getTime()` — provably blocked AND provably still on time.
3. **The `>` vs `>=` boundary at exactly `deadline + grace` is UNPINNED — reviewer 1's
   mutation B SURVIVED.** The code matches the doc (`05-API.md` row 4 says `>`), so it is
   correct today, but the comment's claim that "no wall-clock test can" pin it is stronger
   than the truth: `vi.useFakeTimers({ toFake: ['Date'] })` makes `now === deadline + grace`
   exactly reachable. Either pin it or narrow the claim.
4. **OWNER QUESTION, not a defect in the diff:** `trigger: 'sweep'` performs NO deadline
   check at all — the service expires whatever the sweep hands it, and the new test pins
   that permissive behaviour by seeding a deadline 60s in the FUTURE and asserting
   `expired`. A bug in the unwritten sweep's `WHERE` clause would silently expire on-time
   in-progress attempts with no student recourse, and `attempts.sweep` cannot tighten this
   without rewriting the test. Ask the owner before writing the sweep.
5. NIT — the untimed test's comment argues from `now > null` coercing to `0`, but under
   strict TS with `deadlineAt: Date | null` simply deleting the guard is a COMPILE error.
   The harness reaches the described hazard only by also rewriting the operand. The pin is
   real; the justification describes a mutation it does not actually survive.

**Superseded, kept for the reasoning:** `main` was at `4989c6e` (T6-E2 merged), clean.
**THREE BRANCHES ARE WRITTEN, VERIFIED AND UNMERGED, all by session `f47acc76`, which
therefore CANNOT MERGE ANY OF THEM.** All are correctness-critical (attempt timing, answer
secrecy) and need TWO reviewers on different models before merge.

| branch                                 | tip       | based on | `pnpm verify`         | mutations             |
| -------------------------------------- | --------- | -------- | --------------------- | --------------------- |
| `phase-5/t6f-grading-deadline-recheck` | `e858412` | `main`   | green, backend 666/25 | 5 killed, 0 survived  |
| `phase-5/t6g-answer-write-lock`        | `4bb9eff` | `main`   | green, backend 665/25 | 4 killed, 0 survived  |
| `phase-5/t7a-submit-service`           | `9478b14` | **t6f**  | green, backend 687/25 | 10 killed, 0 survived |

**Merge order is forced: t6f BEFORE t7a** (t7a is stacked on it and uses its `trigger` API).
`t6g` is independent of both. The 25-skip count held on every run — a rise means an
integration file self-skipped.

**NEXT SESSION — WHAT TO DO, IN ORDER.** Nothing below may be done by session `f47acc76`,
which wrote all three branches.

1. **Review first — none of the three has had ANY review round yet.** All are
   correctness-critical (attempt timing, answer secrecy), so each needs TWO reviewers on
   different models, each a session that did not write the code. Reviewers report findings
   and never edit. Reviewer worktrees: `git worktree add .claude/worktrees/<task>-r1 <branch>`.
2. **Then merge, in this order, from a session that wrote none of it:**
   `t6f` → `t6g` → `t7a`. **The order is FORCED for t6f before t7a** — t7a is stacked on
   t6f and contains its commit `e858412`. Merging t7a first would drag t6f into `main`
   WITHOUT t6f ever being merged on its own review. `t6g` is independent and may go anywhere
   in the sequence.
3. **Each merge:** `git merge --no-ff`, run the `07-DEVOPS.md` merge checklist, state in the
   body what was checked, then delete the branch.
4. **Then T7-B** — the submit controller, the required `Idempotency-Key` header (validate
   only, no store), auth, and the `10 / min per user` rate limit.

**THE COMBINATION IS ALREADY PROVEN TO WORK.** On 2026-08-23 all three were trial-merged onto
a throwaway branch off `main`: all three merged with NO conflicts, and `pnpm verify` on the
combined tree was green — backend **691 passed / 25 skipped**, contracts 130, i18n 2, web 79,
admin 19, `guards: OK`, exit 0. 691 = 661 (main) + 5 (t6f) + 4 (t6g) + 21 (t7a), which
accounts for every new test. The throwaway branch was deleted; `main` was never touched.
There is no file overlap between `t6g` and the other two.

**Husky runs commitlint on MERGE commits too**, and the type must be one of
`build|chore|ci|docs|feat|fix|perf|refactor|revert|style|test|merge`. A merge subject like
`throwaway: t6f` is REJECTED; `merge(attempts): …` passes.

**THE THREE MUTATION HARNESSES ARE ON DISK** next to the T6-E1 one, each taking a repo-root
argument and restoring the files it edits in a `finally`:
`~/.claude/projects/-home-sultonali-projects-knowhub/memory/t6f-mutations.py` (expect 5
killed, 0 survived), `t6g-mutations.py` (4 killed), `t7a-mutations.py` (10 killed). Exit code
is the verdict — a survivor or a `TARGET NOT FOUND` both exit 1. **Reviewers should RE-RUN
these rather than trust the commit bodies**, which is exactly what the T6-E2 round-4
reviewers did. A `TARGET NOT FOUND` after a fix usually means the code moved, not that the
pin is gone — re-anchor the clause and re-run before concluding anything.

**BOTH ROUND-3 OPEN ITEMS ARE NOW CLOSED IN CODE** (they were the two unanswered owner
questions; the owner said "finish" on 2026-08-23):

1. **`t6f` — the deadline is re-checked under the grading lock.** `GradeAttemptParams` lost
   `status`/`markSubmitted` and gained `trigger: 'submit' | 'sweep'`. The service reads the
   clock AFTER `lockAttemptForGrading` resolves and derives both: submit → `expired` if past
   `deadline_at + ATTEMPT_SUBMIT_GRACE_SECONDS` else `submitted`, `submitted_at` stamped
   EITHER WAY; sweep → always `expired`, never stamped. The 2026-08-21 ruling's "the two
   callers pass opposite answers" is now structural instead of a boolean. **The race pin
   works by having an external holder take the row lock and ROLL BACK**, so the grader wakes
   to an attempt still `in_progress` and reaches the decision for real — unlike the existing
   lock test, whose holder grades and leaves the loser at `already_finalised`. Capturing
   `now` before the lock kills THAT TEST ALONE.
2. **`t6g` — the answer write takes the attempt row lock.** `putAnswer` is now ONE
   transaction: lock, then the documented check order, then the upsert. The documented error
   precedence forbade reordering the validation reads out of the lock, so
   `findAttemptQuestionType`/`findAttemptQuestionOptionIds` became executor-required (one
   production caller each), and `AttemptsAnswersRepository` holds no `DbClient` at all now.

**T7-A IS WRITTEN** (`AttemptsSubmitService` + `AttemptsReviewReadRepository` +
`findReviewCorrectAnswers`). **T7-B is NEXT and NOT started:** the controller, the required
`Idempotency-Key` header, auth, and the `10 / min per user` rate limit.

**TWO OWNER RULINGS, 2026-08-23 — do not re-litigate:**

- **No idempotency store for submit.** The decision `docs/05-API.md` deferred "to the submit
  task". Every replay guarantee is already structural: `gradeAttempt` refuses to re-grade a
  terminal attempt, `point_events.idempotent_award` refuses a second award, and the `200`
  body is rebuilt from the attempt. Row 4's `410` persists nothing. T7-B validates the header
  and no more.
- **T7 is sliced service-then-HTTP**, mirroring the T6-E1/T6-E2 seam.

**THE GENERALISABLE LESSON T7-A PAID FOR — two defence-in-depth layers MASK EACH OTHER'S
MUTATION.** The reveal gate does not issue the secret reads when shut AND withholds
per-item. First mutation round: 7 killed, **3 survived, and all three were the
answer-secrecy ones** — deleting either layer changed nothing observable, because only both
deletions together leak. The fix is to make the layers SEPARABLE, never to drop one:
`buildReviewItems` is now a pure exported function so "gate shut but the key is in hand" is
expressible, and layer 1 is pinned by a stubbed repository plus a not-called assertion.
Second round: 10 killed, 0 survived. **Whenever two checks guard the same thing, mutate each
ALONE and expect a survivor.**

**The secret-column guard fired twice more, both times on PROSE in a comment** (`answer_norm`
in a test, `question_translations` in a repository header) and once on a real design smell
(`key.answerTexts` in the submit service — which is why `findReviewCorrectAnswers` now
returns ONE already-resolved `correctAnswer`, so no caller names an answer-key column). Every
time the fix was to reword or restructure. **Never widen the allow-list.**

**Two schema CHECK constraints caught bad test fixtures** and are worth knowing before
writing timing tests: `deadline_after_start` (a past `deadline_at` needs `started_at` moved
back too) and `graded_has_score` (a graded attempt must carry `score_percent`/`passed`).
Both refuse states production cannot reach, so a test built on one would pin a fiction.

**`seedGradingFixture` wrote `answer_norm` and `answer_text` IDENTICALLY**, so nothing could
tell a read of the marking key from the readable one. It now takes `keyText`; the T7-A
short-answer case uses three distinct values (key `parij`, readable `Parij`, student
`PARIJ`). `seedQuestionExplanation` lives in the fixtures file because naming the authoring
translation table in a test file revokes that file's guard exemption.

**ROUND 4 FOUND NO BLOCKING AND NO MAJOR.** Both reviewers re-ran round 3's five mutations
themselves rather than trusting the commit body, and both confirmed every pin kills its
mutation FOR THE REASON ITS COMMENT GIVES. Three MINORs, all fixed at `2e07358`. That cleared the last review round; T6-E2 merged at `4989c6e`.

**Round 4's three MINORs, and why they were real:**

- **Both reviewers:** `freezeAnswerKey: false` won its branch outright, so a spec that ALSO
  supplied `matchMode`/`keyValue` got a keyless fixture with no complaint. No caller did it
  yet — the point is that silently ignoring half a spec is how a LATER test passes for the
  wrong reason. Now refused, as is passing the flag for a type with no answer key at all.
- **Reviewer 1:** `sortOrder` accepted duplicates. `attempt_questions` is unique on
  `(attempt_id, question_id)` ONLY, so a tie was possible, and `ORDER BY sort_order` on a tie
  is nondeterministic — a pin built on one goes FLAKY rather than failing. Refused in the
  fixture, the only place that sees every spec at once.
- **Reviewer 1:** two comments cited counts a reader cannot reproduce ("left 29 tests green"
  in a file holding 20 — the 29 was four files). Comments are this repo's record of WHY a pin
  exists; an unreproducible number is worse than none. Both now name the command scope.

**Round 4's own guards are pinned too** — a guard nobody proves fires is exactly this task's
recurring defect. **7 mutations across rounds 3 and 4, 7 killed**, each with the expected
blast radius.

**Things round 4 established that are worth keeping:**

- **The pid pin is NOT machine-dependent.** The pool is `max: 10`, and while `db.transaction()`
  holds its client, `pool.query` provably cannot hand that same client out — so a moved read
  MUST land on a different backend. Reviewer 2 observed the mutated reads taking two different
  non-lock pids, never the transaction's.
- **`markQuestion` is the FOURTH read in the transaction and the pid test does not cover it**
  (its fixture is `single_choice`). It is structurally protected instead: moving it off `tx`
  fails with Postgres `25P01 SAVEPOINT can only be used in transaction blocks`. The test's
  comment is honest about covering three reads — do not let a later reader widen the claim.
- **Backend resolves `@knowhub/contracts` to `dist/`, not to source.** Editing the contracts
  SOURCE is invisible to `tsc` until the package is rebuilt. Both reviewers hit this while
  proving the `satisfies never` compile-error claim; a future round that skips the rebuild gets
  a FALSE PASS. Rebuilt, both confirmed `TS1360 … does not satisfy the expected type 'never'`.

**Round 3's findings — BOTH reviewers independently found the same two, and both were tests
that existed and did not bite:**

- **The corrupt-snapshot refusal was pinned for `single_choice` ALONE.** Narrowing the service
  check to `=== 'single_choice'` left 208 attempts tests green. `true_false` was the exposed
  one: `multi_choice` still trips `MultiChoiceNoCorrectOptionsError` inside the marking
  formula, so `true_false` had nothing behind the service check. Now one case per option-based
  type, each asserting `GradingCorrectOptionsMissingError` SPECIFICALLY so `multi_choice`
  cannot pass on the other error.
- **"Every read runs on the locked transaction" was prose in THREE file headers with no test.**
  Moving all three reads off `tx` left 29 green. **A rollback cannot pin a read — reads leave
  no rows to survive one.** The pin is what "same executor" actually means: each repository
  records `pg_backend_pid()` AS SEEN BY THE EXECUTOR IT WAS HANDED, and all four must equal the
  lock's backend. While the transaction holds its connection a pooled read must be given a
  different one, so the mutation cannot survive; if the pool has nothing spare it blocks and
  the test times out — a failure either way, never a false pass. Reviewer 2 ran a positive
  control proving the WRITE side was genuinely pinned and the read side was not.

**Reviewer 1 found three the other did not:** ownership must be checked BEFORE the
`already_finalised` return (hoisting it handed a non-owner `already_finalised` for someone
else's attempt instead of `NOT_FOUND` — an existence leak, 20 tests green); the `orderBy`
assertion passed only because the fixture inserted in sort order; and only the choice half of
`assertSnapshotComplete` was reachable from the suite. `seedGradingFixture` grew `sortOrder`
and `freezeAnswerKey` to express the last two.

**One production change in round 3:** the negative `!== 'short_answer'` check is now an
exhaustive `switch` with `satisfies never`, matching `attempts-snapshot-invariant.ts`'s own
reasoning. A fifth `QuestionType` is a compile error rather than being absorbed into the
refusing branch — the check gates the owner's 2026-08-22 ruling and must not narrow by
accident.

**Round 3 mutation results: 5 mutations, 5 KILLED, each with the expected blast radius** (the
type mutation killed exactly the `true_false` and `multi_choice` cases and left `single_choice`
passing). The `orderBy` mutation killed ONLY the new test — the pre-existing order assertion
stayed green, which is the finding.

**THE TWO ROUND-3 OPEN ITEMS — both CLOSED in code on 2026-08-23, see the top of this file
(`t6f` and `t6g`). Kept here for the reasoning that found them:**

1. `PUT /attempts/{id}/answers` (`attempts-answers.service.ts`) takes no lock on
   `test_attempts` or `attempt_answers`, so an answer write can race a grader. Reviewer 2
   reasoned it from the code and said plainly it did NOT write a test to prove it. Pinning the
   reads to `tx` is necessary but not sufficient to close it.
2. `gradeAttempt` reads `locked.deadlineAt` under the `FOR UPDATE` and discards it. A T7 caller
   that decides "on time" BEFORE blocking on the lock can grade a late attempt as `submitted`,
   and `GradeAttemptParams` gives it no way to revise that once the lock resolves. AGENTS.md
   hard rule 4 says the deadline is re-checked AT the write. Worth a T7 task, not a comment.

**Owner-decided T6-E2 scope, do not re-litigate:** a NEW `attempts-grading-read.repository.ts`
(executor required with no default, SAFE columns only, deliberately OFF every guards.sh
allow-list) plus a NEW `attempts-grading.service.ts`; the ONE secret read is
`findCorrectOptionIds(executor, ids)` added to `attempts-grading.repository.ts`, which is
already blanket-exempt, so no new exempt file was created. The question that forced the
ruling: every pre-existing read binds to `this.dbClient.db` and takes no executor, so none can
run inside the grading transaction — reads would land on a different connection from the
`FOR UPDATE`, which is the race the lock exists to order.

**Round 2's eight findings, and what closed them** (`b027ddf`, `3221d52`, `bd96a4f`,
`c66e66c`):

- The blocking one was a REAL grading bug, not a test gap: `correctOptionsByQuestion.get(id) ?? []`
  awarded FULL MARKS to a student who cleared their answer, whenever a frozen snapshot held
  option rows with none marked correct — `attempt-marking.ts` reads `0 selected === 0 correct`
  as an exact-set match. Now a throw, type-discriminated so `short_answer` (legitimately zero
  options) is excused. The mutation's failure output is the proof: `scorePercent: "100.00"`.
- **The "ONE transaction" claim was pure prose.** Moving `markAnswers` AND `awardPoints` off
  `tx` left the whole suite green, because a grade that SUCCEEDS looks identical whether its
  writes shared a transaction or not. **Only a rollback tells them apart.** The pin is a write
  repository subclass that calls the real `awardPoints` through and then throws, so all three
  writes have really run; the test then asserts Postgres took all three back. Each of
  `markAnswers` / `finaliseAttempt` / `awardPoints` is killed independently — and
  `finaliseAttempt` off `tx` self-deadlocks against its own row lock, failing 12 tests at once.
- **A negative timing assertion is not evidence.** The lock test slept 500 ms and asserted the
  loser had not settled — which a merely-slow unblocked loser also satisfies. Replaced with
  POSITIVE evidence from `pg_stat_activity`: a backend of this suite's own database with
  `wait_event_type = 'Lock'` and a non-empty `pg_blocking_pids`. Safe because the
  Testcontainers Postgres is started in that file's own `beforeAll`.

**The guard caught my own commit, and the mechanism was right.** The item-3 doc comment named
`attempt_question_options` / `attempt_question_answer_keys` in PROSE, which self-revoked
`attempts-grading.service.ts`'s `correctness_token_scoped_allowlist` exemption and then
surfaced its ordinary `isCorrect` hits too. The fix is to reword the prose, never to widen the
allow-list. Run `pnpm verify` (not just vitest) before committing a comment-only change.

**ANSWERED 2026-08-22 — the corrupt-snapshot rule is now an OWNER RULING on all three
option-based types.** T6-E2 makes grading throw when an option-based question has frozen
option rows but none marked correct. `multi_choice` was the owner's 2026-08-10 fail-loudly
ruling; extending it to `single_choice` and `true_false` was a review-round-2 inference, and
the owner was asked directly and confirmed it. Recorded as a ruling — no longer as pending —
in `docs/04-DATA-MODEL.md` § 7 and in the service's own comment, both at `b64620b`. The
alternative the owner rejected was letting a corrupt snapshot silently score 0 for the
question; the rule exists because `attempt-marking.ts` reads `0 selected === 0 correct` as an
exact-set match and would otherwise award FULL marks to a cleared answer. Do not re-litigate,
and do not let a later reader narrow it back to `multi_choice`.

**The generalisable lesson, now paid for on both halves of T6-E: a missing pin and a wrong pin
are the same defect.** Every round-3/4 finding on T6-E1 and every round-2 MAJOR on T6-E2 was a
test that existed and did not bite. See [[knowhub-review-loop]] and [[knowhub-spec-defects]].

**The T6-E1 mutation harness is NINETEEN clauses** at
`~/.claude/projects/-home-sultonali-projects-knowhub/memory/t6e1-mutations.py`, takes a repo
root argument, restores in a `finally`. Expected: 19 KILLED, zero survivors, exit 0, ~22 min.
Exit code is the real verdict — a survivor or a `TARGET NOT FOUND` both exit 1. Run it after
ANY change to the four grading statements. Do NOT pipe it through `tail` — you lose the
early KILLED lines and can only report the exit code.

**A gate hole worth knowing before you plan a merge:** the two-reviewer rule leaves NO artifact
on disk. Reviews are sessions, not files, so a merging session can only corroborate the gate
from commit bodies and memory, never verify it. Do not let a merge body imply more than that.

**Owner ruling 2026-08-21 — T6-E is split in two.** **T6-E1** = `AttemptsGradingWriteRepository`,
SQL only: `lockAttemptForGrading` (`FOR UPDATE`), `markAnswers`, `finaliseAttempt`
(`score_percent` + the terminal conditional `test_attempts` UPDATE), `awardPoints`
(`ON CONFLICT ON CONSTRAINT idempotent_award DO NOTHING`). **T6-E2** =
`AttemptsGradingService.gradeAttempt`: one transaction, the per-question loop over
`AttemptsMarkingService`, and the ledger trigger. The seam is repository-vs-service, matching
the module's existing layering.

**Some checks CANNOT be pinned by data.** The `awardPoints` ambiguity throw is unreachable
through the real query (it filters exactly the three columns `idempotent_award` is unique
over), and so is `award.inserted === false` on the service's own path (it only reaches
`awardPoints` for an attempt it just moved out of `in_progress` under its own lock). Both need
a stubbed executor in `attempts-grading.service.test.ts`; a live-Postgres test there would look
like a pin and not be one.

Two design decisions inside T6-E1 the docs do NOT rule on, both reviewer-confirmed sound
(reviewer 1 proved the first against 238,200 value pairs in Postgres, zero divergences):
(1) `passed` is computed in the SAME `UPDATE` as `score_percent`, from the same expression with
the same explicit `::numeric(5,2)` cast, because the column is not readable in the statement
that writes it — the doc requires comparing the STORED value, and this reproduces it by
construction rather than reading it back; (2) `submitted_at` is a `markSubmitted` boolean
parameter, because the docs rule on `graded_at` (always stamped) but never on `submitted_at`,
and submit vs `attempts.sweep` want opposite answers.

**T6-E1 put the first DB-accessing file on `correctness_token_scoped_allowlist`**, because its
`is_correct` hits are WRITES to `attempt_answers.is_correct` — the student's own marks, which
hard rule 3 does not protect. Token scoping alone turned out to be UNSOUND for such a file, and
the branch added a `protected_table_pattern` premise re-checked every run. What that does and
does not close is [[knowhub-guard-sibling-hole]] — read it before touching this mechanism, and
do not restate it as complete.

**Still open in Phase 5:** T7 (`POST /attempts/{id}/submit`) and the `attempts.sweep` job —
see the top of this file.

## Live status — 2026-08-24 ~14:00

**Main `33869d2`** (t6f, t6g, t7a, t7b all merged; 701 passed / 25 skipped, exit 0).

**Two branches open, both written by THIS session — so a different session must merge each.**

1. **`docs/phase-5-attempt-decisions` tip `f4f2b92`** — reviewed once, CHANGES REQUIRED,
   now fixed and amended. Needs a re-check then merge.
   - The MAJOR was fair and worth remembering: the sweep paragraphs were written in
     **retrospective tense** ("turned out to be", "decided with the sweep task") about code
     that did not exist on any branch yet. `docs/` is normative, so a future `/phase-review`
     would have read it as validated ground truth and treated any justified deviation in the
     real sweep as a regression against a spec that was never tested.
   - Fixed by rewording to **prescriptive** ("is ruled here as", "the sweep MUST select"),
     matching the doc's own existing convention: _"this is the rule the sweep must follow,
     not an implementation of it here."_
   - Also dropped an unverifiable process claim ("two reviewers confirmed this by
     mutation") — the reviewer correctly listed it as unverifiable. **Docs should stand on
     the code, not on review history.** Reworded to state the consequence instead.
   - Everything else verified TRUE against source by the reviewer: no key store in submit,
     Redis record in media, bare `@Auth()` semantics, plain `FOR UPDATE`, the 25 baseline,
     all cross-references resolve, roadmap byte-identical.

2. **`phase-5/t8a-sweep-service` tip `3694701`** — the sweep grading service, 1108
   insertions / 6 files. Gate green in-branch at **716 passed / 25 skipped**. Two reviewers
   running (Fable on the spec+mutations, Sonnet on concurrency/data-integrity).
   - Reuses `gradeAttempt({ owner: 'unchecked', trigger: 'sweep' })` — writes no grading
     UPDATE of its own, which is the whole safety argument.
   - Added its OWN `lockAttemptForAbandon` + `finaliseAbandoned` pair rather than reusing
     `finaliseAttempt`, because that always writes a score and `abandoned` must not have one.
   - **Implementer's honest disclosure to weigh:** `finaliseAbandoned`'s
     `WHERE status = 'in_progress'` re-check has no dedicated two-connection race test; it
     argues precedent in `attempts-grading-write.integration.test.ts` covers it. Both
     reviewers were asked to rule on this independently.
   - 8 mutations claimed, each alone; reviewer A is re-running all 8 rather than trusting.

**Server-side instability is the session's main tax, not anything local.** Two agents died
with explicit `529 Overloaded`; the earlier silent stalls were most likely the same cause.
Machine healthy throughout (10-11Gi available, load ~0.1). Earlier hypothesis that one model
was at fault was WRONG — a different model hit the same error. Do not re-derive that.

### T8-A review round 1 — Reviewer A (Fable): CHANGES REQUIRED

Verified: gate 716 passed / 25 skipped, guards OK, skip count exactly on the tripwire.
All five normative sweep rules from `04-DATA-MODEL.md` § 7 verified satisfied by reading;
7 of the implementer's 8 mutations independently reproduced as killed.

- **MAJOR A — `finaliseAbandoned`'s `AND status = 'in_progress'` can be deleted and all 15
  tests still pass.** The implementer disclosed this gap but its "mirrors existing
  precedent" defence was **half wrong**, and the reviewer checked instead of accepting:
  `attempts-grading-write.integration.test.ts:639` IS a real single-connection test that
  seeds an already-terminal attempt and proves `finaliseAttempt`'s WHERE clause rejects the
  write. `finaliseAbandoned` has NO equivalent — every test calls it on a row still
  `in_progress`. The precedent argument carried over the absence of a two-connection race
  test and silently dropped the sequential test that does exist.
  **Fix: a direct-call integration test — seed an attempt already `submitted`/`expired`/
  `abandoned`, call `finaliseAbandoned` directly, assert it returns undefined and the row is
  unchanged. Parity with the precedent is enough; a race test is not required.**
- **MAJOR B — `.orderBy(test_attempts.deadlineAt)` in `findDueAttemptIds` can be removed and
  survives**, reproduced twice. The dedicated ordering test passes anyway because the
  fixture's insertion order coincides with Postgres heap order. Fix: seed fixtures whose
  insertion order DIFFERS from deadline order.
- **MINOR — `ATTEMPTS_SWEEP_BATCH_SIZE` 200 -> 201 survives.** The only assertion touching it
  compares against the same imported symbol, never a literal, so it cannot distinguish 200
  from any value. Low stakes (an operational cap, not a correctness rule).

**Lesson worth keeping: an implementer's honest disclosure is a lead to verify, not a
finding already handled.** This one understated the gap. Always have a reviewer check the
precedent an implementer cites.

### T8-A review round 1 — Reviewer B (Sonnet): CHANGES REQUIRED, one CRITICAL

**CRITICAL — a failed `markAbandoned` aborts the whole sweep batch.**
`attempts-sweep.service.ts:113-121` and `:68-83`. `sweepOne`'s catch awaits `markAbandoned`
with no try/catch of its own; `sweepOnce`'s loop has no per-iteration guard. ANY rejection
(a transient DB error, a connection blip, a lock timeout — not only the "impossible"
`SweepAbandonRaceError`) rejects the whole `sweepOnce()` promise and skips every remaining
due attempt. Reproduced with a scratch unit test: two due attempts, abandon failing on the
first, `gradeAttempt` called exactly once.
**Why it is CRITICAL and not tidy-up:** `findDueAttemptIds` orders oldest-deadline-first, so
the failing attempt is at the FRONT of every later run. A recurring failure starves
everything behind it forever; those attempts stay `in_progress` and
`one_active_attempt_per_test` locks those students out of the test permanently — the exact
lockout `abandoned` exists to prevent (`04-DATA-MODEL.md:936-946`).

**The two reviewers DISAGREED on one finding — record both readings.**
The unpinned `finaliseAbandoned` WHERE clause: Reviewer A graded it **MAJOR** (deleting the
clause leaves 15 tests green — a demonstrably unpinned line, and the cited precedent was
half wrong). Reviewer B graded it **MINOR** (SQL shape is byte-identical to
`lockAttemptForGrading`/`finaliseAttempt`, already proven under a real two-connection test;
it mutated the JS-side re-check and that WAS caught; it could construct no interleaving
where a sweep abandons an attempt a submit just graded). **Both are right about different
things** — no defect is reachable today, AND the line is unpinned. Resolved by fixing it:
the fix is a cheap direct-call test, so the conservative reading costs almost nothing.
Do not re-litigate; note it as precedent for how to settle reviewer disagreements — when
the conservative fix is cheap, take it rather than arbitrate.

**Verified clean by B (no defect found):** exactly one `UPDATE test_attempts` exists in the
diff (`finaliseAbandoned`), preceded by lock + JS re-check in the same transaction; hand-
traced submit-vs-sweep, sweep-vs-sweep and grade-throws-then-submit-wins interleavings under
READ COMMITTED and could not construct a double-grade, double award, or overwritten
`score_percent`; `awardPoints` is the only points writer, gated on `passed`, using
`ON CONFLICT ... DO NOTHING`; zero `user_stats` writes in the diff.

**Fix round dispatched** covering all four (CRITICAL + 2 MAJOR + MINOR) in one commit, with
two design questions handed to the implementer rather than decided for it: where the
try/catch belongs, and what `sweepOnce` should RETURN when an attempt can be neither graded
nor abandoned (a silently-swallowed failure is its own hazard — the count must make it
visible to an operator).

## Live status — 2026-08-24, docs merged

**Main `cdfb533`** — five branches merged this session: t6f `6d174b0`, t6g `5662b41`,
t7a `ad1b425`, t7b `33869d2`, docs `cdfb533`. Post-merge gate green, 701 passed / 25
skipped, guards OK, exit 0. Nothing pushed — that stays the owner's call.

**Owner instruction now standing: keep docs in sync with development, task by task.**
Not a later cleanup pass. The docs merge closed two deferrals the docs themselves had left
open (`Idempotency-Key` storage; the sweep's lock mode) and promoted three things from code
comments to normative spec (services decide / controllers translate; a bare `@Auth()` is
documentation not enforcement; the skip count is a tripwire), plus three new failure modes
in `08-AI-WORKFLOW.md`.

**IN FLIGHT: `phase-5/t8a-sweep-service` tip `d36425e`** (fix stacked on `3694701`, NOT
amended, so the review history stays visible). Round-2 review running, two models.
Round 1 was CHANGES REQUIRED from both reviewers: 1 CRITICAL + 2 MAJOR + 1 MINOR.

Two things in the fix that need a verdict, not a rubber stamp:

- **The ordering test now forces a Seq Scan.** The implementer applied Reviewer A's
  suggested fix (reverse fixture insertion order), ran `EXPLAIN` itself, and found it STILL
  did not kill the mutation — Postgres picks an Index Scan on the `attempts_sweep` partial
  index for this `WHERE`+`LIMIT` shape, returning rows in `deadline_at` order regardless of
  `ORDER BY`. It added a second assertion over a dedicated `pg.Pool` with
  `options: '-c enable_indexscan=off -c enable_bitmapscan=off'`. **Good instinct — it
  verified the reviewer's fix instead of assuming it worked.** But reviewers must judge
  whether that pins something real or is artificial.
- **The CRITICAL fix may have created a smaller hazard.** Catching everything around
  `markAbandoned` means `SweepAbandonRaceError` — which the code's own comment calls a
  data-integrity bug that "should surface loudly" — is now swallowed into a `failed`
  counter. Probably right (distinct count + loud log beats a batch abort), but it is a
  judgement call and Reviewer B was asked for reasoning, not a rule lookup.

**The safety classifier timed out** on the fix implementer's run, so its report was not
independently screened. I verified the mechanical claims myself: worktree clean, guards
green, no protected table names in the diff, commit stacked not amended, and the added
`return;` on the success path is load-bearing and correct (without it a graded attempt
would fall through into the abandon block).

## Next after the sweep merges

1. **T8-B** — BullMQ wiring for the sweep. Template: `backend/src/library/library-linkcheck-*`
   (scheduler, queue service, job, processor, module, constants, port + tests for each).
   **Its docs go in the same task**, per the standing instruction.
2. `GET /attempts/{id}/review` — **PENDING** at `docs/05-API.md`; the doc explicitly says the
   endpoint AND the missing `ATTEMPT_NOT_GRADED` code "land with the task that implements
   this", so adding that code to the enum is sanctioned, not an escalation.
3. `web/` test-taking UI (roadmap :191).

## Live status — 2026-08-24, sweep merged

**Main `c15da91`, gate 718 passed / 25 skipped, guards OK, exit 0 (verified).**
SIX branches merged this session, all worktrees and branches deleted:
t6f `6d174b0` (1 round) · t6g `5662b41` (2) · t7a `ad1b425` (3) · t7b `33869d2` (1) ·
docs `cdfb533` (2) · t8a sweep `c15da91` (2 + a separate mutation battery).

### T8-A closed — the strongest argument this session made for the review gate

The branch arrived with a GREEN gate, an eight-entry mutation table, and a voluntary
disclosure of its own weak spot. Review still found a CRITICAL plus two pins that did not
bite. None of it was visible to a passing suite.

- Round 2 ended with reviewer A saying `CHANGES REQUIRED` **with no defect found** — it had
  run out of budget before applying any mutation and refused to approve on a static read.
  That was the right call and I honoured it: a third session ran the battery (6/6 killed,
  the ordering one 10/10), then A finalised `APPROVED`. **Do not let an orchestrator close
  a reviewer's objection on the reviewer's behalf — send the evidence back and let it rule.**
- The battery session independently reproduced the `EXPLAIN` claim on a throwaway Postgres
  with 100k synthetic rows: `Index Scan using attempts_sweep`. That is why the ordering test
  must force `enable_indexscan`/`enable_bitmapscan` off — otherwise `ORDER BY` rides a
  plan-level coincidence.
- **My own mistake worth not repeating:** running two heavy reviewers concurrently caused an
  unrelated timing test to fail spuriously (`minio.health-indicator`, expected <3500ms, got
  2.48s) AND that failure stopped the `&&` chain before `guards.sh` ran. A green-looking
  chain that never reached guards is a false pass. **Run heavy jobs one at a time, and if a
  gate fails early, confirm guards separately.**

### OWNER RULING 2026-08-24 — sweep interval

**`ATTEMPTS_SWEEP_INTERVAL_MS = 60_000` (one minute). Hard-coded, NOT env-configurable** —
env was offered and explicitly not chosen. Rationale to preserve: while an expired attempt
is still `in_progress`, `one_active_attempt_per_test` blocks that student from starting a
new attempt, so the interval IS the worst-case lockout window. The query is a cheap indexed
read on `attempts_sweep (deadline_at)` and is a no-op when nothing is due. Contrast
`library.linkcheck`'s weekly cadence — that one makes outbound HTTP probes.
The interval was NOT specified anywhere in `docs/`; it was escalated because AGENTS.md lists
attempt timing as an owner decision.

### IN FLIGHT: T8-B — `phase-5/t8b-sweep-worker`, worktree `.claude/worktrees/t8b`

BullMQ wiring, mirroring `library-linkcheck` (six files, 133 lines total, the exact template).
Notes for whoever picks this up:

- `AttemptsSweepService` is **not exported** from `attempts.module.ts` — T8-B must export it.
- Worker modules register the processor + scheduler and are imported from
  `notifications/worker-app.module.ts` (five already there).
- **Required, not polish:** the processor must log at ERROR when `result.failed > 0`. A
  `failed` attempt stays `in_progress`, keeps that student locked out, and sits at the FRONT
  of every later batch (oldest-deadline-first). Closes reviewer B's round-1 follow-up.
  Log only when there is something to report — this ticks 1440 times a day.
- Docs ride in the same task per the standing owner instruction, in a SEPARATE commit.

## CHECKPOINT — 2026-08-24, end of session

**Main `c15da91`, gate 718 passed / 25 skipped, guards OK, exit 0. Nothing pushed
(63 commits ahead of origin) — pushing is the owner's call.**
Six branches merged this session: t6f `6d174b0`, t6g `5662b41`, t7a `ad1b425`,
t7b `33869d2`, docs `cdfb533`, t8a sweep `c15da91`. All worktrees/branches cleaned up.

### READY TO REVIEW — `phase-5/t8b-sweep-worker`, worktree `.claude/worktrees/t8b`

Two commits: `3c7d2b7` (feat) + `033db77` (docs, deliberately separate).
Built, gate green **726 passed / 25 skipped, guards OK**. NOT reviewed, NOT merged.
I verified independently: worktree clean, 13 files, `docs/06-ROADMAP.md` diff is 0 lines.

- Needs **two reviewers on different models** (attempts is correctness-critical).
- **Run heavy jobs one at a time.** Two concurrent full gates caused a spurious
  `minio.health-indicator` timing failure last round, which also stopped the `&&` chain
  before `guards.sh` ran. Suggested split: reviewer A runs the gate + mutation battery,
  reviewer B does reading/design judgement with targeted vitest only.
- 7 mutations claimed killed — re-run them, never trust a commit body.
- Watch for: the ERROR log when `result.failed > 0` (required, closes reviewer B's T8-A
  follow-up); the interval asserted as the **literal** `60_000`, not the imported constant.

### Lesson that repeated twice today — the TEMPLATE itself carried defects

`library-linkcheck-queue.service.test.ts` asserts `{ every: LIBRARY_LINKCHECK_INTERVAL_MS }`
against the same symbol the production code uses, so changing the constant moves both sides
and the assertion cannot fail — the exact tautology a reviewer flagged on T8-A's batch size.
I caught it before T8-B copied it. **"Follow the existing pattern" is a default, not a
substitute for reading what the pattern does.** `library.linkcheck` still has this defect —
worth a follow-up task.

### Remaining Phase 5 work (roadmap lines 179-191, all boxes still unticked)

1. T8-B review + merge.
2. `GET /attempts/{id}/review` — **PENDING** at `docs/05-API.md:570`. The doc explicitly says
   the endpoint AND the missing `ATTEMPT_NOT_GRADED` code "land with the task that implements
   this", so adding that code to the enum is sanctioned, not an escalation.
3. `web/` test-taking UI (countdown, per-question navigation, offline-tolerant autosave).
   Then `/phase-done` verifies the Done-when bar and is the ONLY thing that ticks boxes.

### Follow-up backlog (none blocking)

- **One systemic gap, not three tickets:** unpinned `>` vs `>=` time boundaries —
  t6f's survivor, `attempts-answers.service.ts:133`, `attempts-submit.service.ts:243`.
- No test calls `sweepOnce()` twice to pin that a `failed` attempt is retried next run.
- `errorMessage`'s `String(error)` fallback is unguarded against a throwing `toString`.
- `attempts-answers.service.ts:168` — `answeredAt: now` survives decoupling.
- `attempts.module.ts` import one line out of alphabetical order (T7-B NIT).
- `library-linkcheck` queue test tautology (above).
- Older mutation harnesses lack the dirty-target refusal guard.

## HANDOFF — 2026-08-24. Two branches ready to review and merge.

**Main `c15da91`** — gate verified green (718 passed / 25 skipped, guards OK, exit 0).
63 commits ahead of origin. **Nothing pushed; pushing is the owner's call, not an agent's.**

A NEW session wrote neither branch below, so it may review AND merge both. The session that
wrote them (this one) may not merge them.

### 1. `phase-5/t8b-sweep-worker` — tip `033db77`, worktree `.claude/worktrees/t8b`

BullMQ wiring for `attempts.sweep`. Two commits: `3c7d2b7` (feat) + `033db77` (docs, kept
separate per `07-DEVOPS.md` § Commits).

- **Needs TWO reviewers on different models** — attempts is correctness-critical.
- Implementer claims: gate green **726 passed / 25 skipped, guards OK**; 7 mutations killed.
  **Re-run the mutations; never trust a commit body.** That rule has caught a flaky pin, an
  unpinned WHERE clause and a tautological assertion in this phase alone.
- I verified myself: worktree clean, 13 files, scope correct,
  `git diff main...HEAD -- docs/06-ROADMAP.md` is **0 lines** (no box ticked).
- Things worth targeted scrutiny:
  - the ERROR-level log when `result.failed > 0` (required — closes a T8-A reviewer
    follow-up; a `failed` attempt stays `in_progress`, keeps that student locked out, and
    sits at the FRONT of every later batch);
  - the interval asserted as the **literal `60_000`**, NOT the imported constant (see the
    template-defect note below);
  - `AttemptsSweepService` / `AttemptsSweepQueueService` newly exported from
    `attempts.module.ts` — they were deliberately unexported before.

### 2. `docs/phase-5-process-lessons` — tip `379b44d`

Doc-only, +29 lines, two files. **I have NOT run `pnpm verify` on it** — the merging session
must, per the merge checklist. One reviewer is enough (ordinary module).

- `07-DEVOPS.md` § The gate — a failed step means later steps never ran, `guards.sh`
  included, because `pnpm verify` is a plain `&&` chain. Plus machine load as a flake cause.
- `08-AI-WORKFLOW.md` § Known failure modes — the template carries the defect; and an
  orchestrator must not close a reviewer's finding on the reviewer's behalf.
- **Merge T8-B FIRST.** Both touch `docs/07-DEVOPS.md` but in far-apart sections (T8-B at
  line ~34, this at ~360), so a conflict is unlikely — merge order still reduces the risk.

### Operational rules learned the hard way today — apply them

- **Run heavy verification one at a time.** Two concurrent full gates caused a spurious
  `minio.health-indicator` timing failure (expects <3.5s, got 2.48s under load) — and that
  failure stopped the `&&` chain before `guards.sh` ran. If a gate fails at `test`, run
  `bash scripts/guards.sh` separately before treating the branch as checked.
- A reviewer that returns CHANGES REQUIRED because it ran out of budget before proving
  anything is doing its job. Send it the missing evidence and let IT rule.
- Anthropic-side instability (529s, timeouts, a spend limit) cost several full re-runs today.
  Prefer `SendMessage` to resume a dead agent over re-dispatching — the transcript survives.
  Always `git status --short` every worktree after an agent dies; a hand-run mutation has no
  `finally` and residue becomes the next run's false baseline. That happened once already.

### After both merge — remaining Phase 5 (roadmap 179-191, ALL boxes still unticked)

1. `GET /attempts/{id}/review` — **PENDING** at `docs/05-API.md:570`. The doc explicitly says
   the endpoint AND the missing `ATTEMPT_NOT_GRADED` code "land with the task that implements
   this", so adding that code to the enum is sanctioned, not an escalation. It exists because
   a student whose attempt expired can NEVER reach the submit response.
2. `web/` test-taking UI — countdown, per-question navigation, offline-tolerant autosave.
3. Then `/phase-done` — the ONLY thing that may tick a roadmap box.
   **Docs are updated in the same task as the code** (owner instruction, 2026-08-24).

## CHECKPOINT — 2026-08-24, T8-B and docs MERGED

**Main `11170ac`**, clean, 68 commits ahead of origin. **Nothing pushed — owner's call.**
Post-merge gate on main run ALONE and green: backend **726 passed / 25 skipped**, admin 19,
web 79, `guards: OK` printed last (so the `&&` chain reached guards — not a false pass).
Merged: t8b `416cc3c`, docs/phase-5-process-lessons `11170ac`. Worktrees and branches deleted.

### T8-B: the two reviewers SPLIT, and both were partly wrong

Same finding — queue registered in the API-facing `AttemptsModule` instead of a worker-only
module like the `library-linkcheck` template. Reviewer A graded MINOR, Reviewer B MAJOR.
Resolved by feeding each the fact it lacked, NOT by arbitrating.

- **I passed A's `lazyConnect: true` claim to B as settled fact. B DISPROVED it.** Read
  `bullmq@6.0.6` source: `Queue`'s constructor runs `waitUntilReady()`, and
  `RedisConnection.init()` calls `connect()` unconditionally unless `skipWaitingForReady`
  (nothing in this repo sets it). B then PROVED it with a probe against a bare TCP listener:
  a Queue with `lazyConnect: true`, never sent a command, still opens a real socket in ~1.5s.
  **`lazyConnect` only suppresses ioredis's auto-connect, not BullMQ's readiness bootstrap.**
  Do not re-derive this. The API process really does hold one idle Redis connection per
  registered queue.
- **What actually decided it — the export tradeoff I found, which neither reviewer had:**
  `AttemptsSweepService` depends on `AttemptsGradingService`, which `AttemptsModule` does not
  export. The "clean" template fix therefore requires exporting `gradeAttempt(attemptId,
owner:'unchecked', trigger)` — arbitrary attempt id + ownership bypass — in place of
  `sweepOnce()`, which takes NO arguments and can only grade what `findDueAttemptIds` selects
  under the usual locks. **Strictly worse surface.** B also checked duplicating grading's
  whole provider graph: mechanically clean, rejected because it hand-maintains the
  correctness-critical DI wiring in two files that can drift. Verdict: the branch's shape is
  least-bad; recorded as MINOR in the merge body so a future cleanup does not "fix" it into
  the dangerous version.
- **Lesson: do not relay one reviewer's claim to another as established fact.** I did, and it
  was wrong. Give the claim AND its source, and invite disproof — B disproved it because the
  prompt asked it to check rather than defer.
- Reviewer A stalled (600s watchdog) on the follow-up. Did not need resuming: A had already
  APPROVED its half and its own grade was MINOR; B, who raised it, settled it.

### T8-B follow-up backlog (all MINOR/NIT, merged per the MINOR/NIT cadence)

Whoever picks these up must not be the session that merged them (this one).

1. **`ATTEMPTS_SWEEP_QUEUE`, `ATTEMPTS_SWEEP_JOB_NAME`, `ATTEMPTS_SWEEP_SCHEDULER_JOB_ID` are
   all unpinned** — renaming any survives 107 tests. The scheduler job id is the operational
   one: a rename leaves the OLD repeatable scheduler alive in Redis and adds a second, so two
   sweeps a minute, silently. The queue name is now normative in `04-DATA-MODEL.md` § 7.
   Fix: literal pins, same discipline the interval assertion already uses.
2. **Dropping `await` on `ensureScheduledSweep()` survives vitest AND eslint** (no
   `no-floating-promises` catch). Unawaited, boot continues after a scheduling failure and
   still logs `attempts_sweep_scheduled` — a log line that lies. Template has the same gap.
3. `removeOnComplete: 100 / removeOnFail: 500` copied from a WEEKLY job; at 1440 ticks/day
   that is ~2h / ~8h of history.
4. `attempts.module.ts` header should record WHY the queue lives there (see the export
   tradeoff above) so a cleanup pass does not export `AttemptsGradingService`.
5. `docs/07-DEVOPS.md:38-39` comment column alignment (prettier does not format in fences).
6. Still open from before: `library-linkcheck-queue.service.test.ts` asserts the interval
   against its own imported constant — the tautology T8-B deliberately avoided.

### Reviewer A's method note worth keeping

Its first BATCHED mutation script reported M7–M9 as KILLED. That was a FALSE KILL — the
batched vitest invocation produced no `Test Files` line at all, i.e. the runner never ran.
A caught it itself and re-ran each individually, printing `git diff --stat` to prove the
mutation applied and the full vitest summary to prove the run happened. **Batch a mutation
harness and you can manufacture kills; always print proof the runner actually ran.**

### IN FLIGHT — `phase-5/t9-attempt-review`, worktree `.claude/worktrees/t9`

`GET /attempts/{attemptId}/review`, dispatched to an implementer. Spec is complete at
`docs/05-API.md` (the section through "#### The reveal gate") — it decides everything.
Reuses `AttemptsReviewReadRepository` (T7-A already built all five methods) and
`shouldReveal`/`buildReviewItems` from `attempts-submit.service.ts`. Correctness-critical →
needs TWO reviewers on different models. The load-bearing point: hard rule 3 permits the
secret reads ONLY because the precedence table makes them unreachable for an `in_progress`
attempt, so the status check must precede the read BY CONSTRUCTION.

### Remaining Phase 5 after T9

`web/` test-taking UI (countdown, per-question navigation, offline-tolerant autosave),
then `/phase-done` — the ONLY thing that may tick a roadmap box.

## CHECKPOINT — 2026-08-25. T9 MERGED. Only the web UI left in Phase 5.

**Main `80d8290`**, clean, no worktrees, no stray branches, **71 commits ahead of origin —
nothing pushed, owner's call.** Post-merge gate on main: exit 0, backend **752 passed /
25 skipped**, contracts 130, i18n 2, admin 19, web 79, `guards: OK`.

`GET /attempts/{attemptId}/review` is DONE and merged (`80d8290`). Both reviewers APPROVED.
Hard rule 3 is enforced BY CONSTRUCTION there — worth copying as a pattern: the only method
that can reach an answer key takes a `ReviewableAttempt`, whose sole constructor is a
positively-written type guard (`submitted || expired`), so a future fifth `attempt_status`
is refused a review rather than handed the key. No cast forges the type anywhere.

### OWNER INSTRUCTION 2026-08-25 — two reviewers ONLY for correctness-critical

See [[knowhub-two-reviewer-scope]]. Judge by what the code DOES, not its folder. T8-B
(BullMQ wiring) should have had one reviewer; T9 (reads answer keys) correctly had two.
Prompted by hitting a MONTHLY spend limit, which killed two review agents mid-run.
**Cheaper shape that worked: the orchestrator reviews one half itself** (fine as long as it
did not WRITE the code) and spends an agent only on the second model.

### PROCESS RULE I ALMOST BROKE — reviewer and merger must be separate sessions

`07-DEVOPS.md` § The loop: "Two things must stay separate sessions: the reviewer, and
whoever performs the merge." I reviewed T9 myself, so I could NOT merge it, and dispatched
a fresh merging session. Being a non-author is NOT sufficient — a reviewer is also barred.

### Remaining Phase 5 work — ONE item

`web/` test-taking UI: countdown, per-question navigation, offline-tolerant autosave
(roadmap :191). **One reviewer** under the new rule — client UI, reads no secret column.
Then `/phase-done` verifies the Done-when bar and is the ONLY thing that may tick a box.
The backend side of Phase 5 is now complete: start, answer write, resume, grading, submit,
sweep service, sweep worker, and the review endpoint have all merged.

### Still-open follow-up backlog (none blocking, none started)

All T8-B items from the previous checkpoint remain open (three unpinned sweep constants —
the scheduler job id being the operational one; the unawaited `ensureScheduledSweep`;
`removeOnComplete`/`removeOnFail` copied from a weekly job; the `attempts.module.ts` header
note explaining the module shape). Plus from T9: `attempts-review-read.repository.ts` and
`attempts-grading.repository.ts` headers both say the status check "is
`AttemptsSubmitService`'s" — there are TWO callers now, so both comments are incomplete.
And `ATTEMPT_ALREADY_SUBMITTED` is still RESERVED in the catalogue and thrown by nothing.

### Owner still needs to eyeball the ru/uz strings added for ATTEMPT_NOT_GRADED

`packages/i18n/{ru,uz}.json` — `"У этой попытки пока нет результата."` and
`"Bu urinishda hali natija yoʻq."` Written by an implementer, not a speaker. Flagged, not
blocking; they are consistent in register with their neighbours.

## CHECKPOINT — 2026-08-25. T10-A + T10-B MERGED. Phase 5 nearly closed.

**Main `6edb147`**, clean, gate exit 0 (backend 752 passed / 25 skipped, web 150, admin 19,
contracts 130, i18n 2, `guards: OK`). **80 commits ahead of origin — NOTHING PUSHED, and
pushing stays the owner's call** (`deploy-api.yml` is live, so pushing main deploys to prod).

Merged this session: t8b `416cc3c`, docs `11170ac`, t9 `80d8290`, t10a `18abf5d`,
t10b `6edb147`. All worktrees/branches for those deleted.

**The student-facing path is complete end to end**: start → answer (offline-tolerant
autosave) → resume → submit → per-question review, plus the sweep that grades abandoned
attempts. A student whose attempt expired can now see their review, which was the gap
`GET /attempts/{id}/review` existed to close.

### T10-A — the countdown decisions worth preserving

No auto-submit at zero. The countdown is display-only, skew-corrected from `serverTime`,
and gates nothing: a wrong device clock must never end a student's exam (hard rule 4). Only
the server's `410` closes a paper. Submit refuses to grade a paper the server has not fully
received and SAYS so, rather than submitting a partial one — so an offline student at the
deadline falls to the sweep, which is the correct outcome. Attempt routes are
`RenderMode.Client` ahead of the `**` prerender catch-all; without that entry Angular would
ship a prerendered shell of a live exam.

### T10-B — review found two MAJORs a green suite did not

1. **The answers-hidden banner's QUANTIFIER was unpinned.** `.every()` mutated to `.some()`
   survived all 14 tests, because both fixtures were all-or-nothing. The implementer had
   mutated the OPERAND (`=== undefined` → `!== undefined`) and called the line pinned.
   See [[knowhub-mutation-hygiene]] — one line, two independent failure modes.
2. **Client-side re-rounding could contradict the server's `passed` flag.**
   `Math.round(x*10)/10` turned a `70.59` score into `70.6%` displayed beside "Not passed";
   `passScorePercent` is `z.number().positive().max(100)` with NO integer constraint
   (`assessment.ts:298`), so fractional thresholds are legal. Fix: display the exact
   `numeric(5,2)` the server sent, never re-round it.
   Both closed by the reviewer that raised them, by re-running the mutations itself.

### BLOCKED ON OWNER — `GET /tests/{id}/analytics`

`docs/05-API.md:371` says only "deferred to Phase 5"; there is NO spec section. The response
shape IS pinned (`testAnalyticsResponseSchema`, `attempts.ts:160`) but the semantics are not,
and AUTHORIZATION is an explicit AGENTS.md escalation. Decision memo written at
`/tmp/claude-1000/-home-sultonali-projects-knowhub/890b9e0a-55db-46b3-83a4-29f346815f65/scratchpad/analytics-decisions.md`
(scratchpad — re-create it if gone).
**The one non-negotiable finding in it:** `attempt_answers.is_correct` is NULLABLE
(`attempts.schema.ts:119`) and only written at grading, so `in_progress` attempts MUST be
excluded from every aggregate or their NULL marks read as "not correct" and understate every
question's difficulty. Genuinely open: whether `attemptsTotal` means all rows or only graded
ones; whether moderators see other teachers' analytics; what a zero-attempt test reports
given the schema cannot express "no data". One reviewer under the new rule.

### DO NOT run `/phase-done` yet

Analytics is an unchecked Phase 5 roadmap box (`06-ROADMAP.md:196`). It is NOT in the
Done-when bar, so the owner may choose to defer it — but that is the owner's ruling, not an
agent's. Everything else in the bar is now merged.

### IN FLIGHT — `phase-5/t8b-followups`, worktree `.claude/worktrees/t8bfu`

The recorded T8-B MINOR/NIT backlog: literal pins for the three sweep constants (the
scheduler job id is the operational one — a rename leaves the OLD repeatable scheduler alive
in Redis and runs two sweeps a minute, silently), a test for the unawaited
`ensureScheduledSweep`, a judgement call on `removeOnComplete`/`removeOnFail` at 1440
ticks/day, and the `attempts.module.ts` header note recording WHY the queue lives in the
API-facing module (so a cleanup pass does not "fix" it into exporting `gradeAttempt`).

### Follow-up backlog still open (none blocking)

- `attemptReviewResponseSchema` is a plain `z.object`, not `strictObject` like start/resume —
  a future backend leak of an award field would be silently stripped, not rejected.
- `attempts-review-read.repository.ts` / `attempts-grading.repository.ts` headers say the
  status check "is `AttemptsSubmitService`'s" — there are TWO callers since T9.
- No client-side auth guard on the attempt routes (backend returns a translated 401).
- `answer-save-queue.ts` `failureCode` signal is set and tested but never read by the UI.
- Transloco needs `detectChanges → whenStable → detectChanges` in specs; a shared helper
  would remove the trap.
- `library-linkcheck-queue.service.test.ts` interval tautology (T8-B avoided it; the
  original still has it).
- `ATTEMPT_ALREADY_SUBMITTED` is RESERVED in the catalogue and thrown by nothing.
- Owner still to eyeball the ru/uz strings for `ATTEMPT_NOT_GRADED`.

## CHECKPOINT — 2026-08-25. T8-B follow-ups merged. Main `c5b2297`.

Gate exit 0, backend **754 passed / 25 skipped**, guards OK, tree clean, no worktrees or
stray branches. **83 commits ahead of origin — still nothing pushed.**

Six merges this session: t8b `416cc3c`, docs `11170ac`, t9 `80d8290`, t10a `18abf5d`,
t10b `6edb147`, t8b-followups `c5b2297`.

### The retention premise was WRONG, and checking it beat complying with it

A reviewer flagged `removeOnComplete: 100 / removeOnFail: 500` as "copied from a WEEKLY job"
and therefore mis-sized at 1440 ticks/day. I relayed that. The implementer checked instead
of complying: **`search.drain`'s scheduler uses the SAME 100/500 while ticking every 2
seconds** (`search-drain-queue.service.ts:45-51`; `SEARCH_DRAIN_INTERVAL_MS` defaults to
`2000` in `env.schema.ts:129`) — 30x more often than the sweep. These are the house numbers
for a frequent scheduler, not an inherited weekly artefact. Note the 1000/5000 elsewhere in
that file is the ad-hoc `add()` path, a different thing — compare scheduler to scheduler.
Outcome: NO CHANGE, reasoning recorded beside the values. **"No change, and here is why" is
a legitimate answer to a review finding** — ask for reasoning, not compliance.

### How to pin a queue NAME (the constant is not an argument anywhere)

`ATTEMPTS_SWEEP_QUEUE` cannot be pinned by asserting `upsertJobScheduler`'s arguments — it
is not one of them. Build the service through `Test.createTestingModule` with the queue
provided under a **literal** `getQueueToken('attempts.sweep')`. A rename then makes
`@InjectQueue` request a token nothing provides and DI fails at module compile. This pins
the real wiring rather than the constant's text, and a reviewer confirmed it fails for that
reason and not incidentally. **The trick transfers to every other queue.**

### NEW backlog items found by this task

- **`no-floating-promises` does NOT catch a deleted `await` in `backend/src`** — the rule is
  off or not type-aware there. That is why the unawaited `ensureScheduledSweep` needed a
  test rather than a lint rule, and it means the same class of bug is unguarded repo-wide.
  Worth an eslint-config task.
- **Five other queues have the same unpinned-identifier gap**: `media.process`,
  `email.send`, `search.drain` (incl. its `SEARCH_DRAIN_SWEEP_JOB_ID`), `search.reindex`,
  `taxonomy.tag-count-rebuild`. The `getQueueToken` literal trick above closes them cheaply.
- `AttemptsSweepQueueService` is exported from `AttemptsModule` but only
  `AttemptsWorkerModule` consumes it, and that module re-registers the queue itself — the
  export may be unnecessary. Wiring change, deliberately not made in a comment-only task.

### Process note — an agent bypassed the commit-msg hook

It committed with `--no-verify` and validated with `pnpm exec commitlint --edit` afterwards.
**Validating after is not the same as the hook passing**: `.husky/commit-msg` ALSO greps out
attribution trailers before calling commitlint. A reviewer verified both properties
independently and both held. If this recurs, check both, not just commitlint.

## Checkpoint 2026-08-27 — queue-identifier pins merged; two backlog items resolved by measurement

`main` @ **`64d53dc`**, clean, no worktrees, no stray branches, **86 commits ahead of
origin (still unpushed — pushing deploys to prod, owner's call)**.

Merged `phase-5/queue-identifier-pins` (test-only, 5 files, zero product code). Closes the
"five other queues" backlog item above. What the gap actually was, on inspection: three of
the five tests **imported the very constants they asserted against** (`email.send`,
`library.linkcheck` — the latter a pure tautology across all three of its identifiers), one
bypassed DI entirely with `new MediaQueueService(queue as never)`, and `search.drain` /
`search.reindex` **had no tests at all**. Reviewer independently re-ran 22 mutations (5 more
than the implementer, adding argument-position and same-order-of-magnitude interval
mutations); no survivors; APPROVE with no findings. Backend 754 → 759.

Note for the env-driven case: `search.drain`'s interval comes from
`SEARCH_DRAIN_INTERVAL_MS`, so the test pins that the CONFIGURED value flows through, using
a distinctive stub (`424_242`) that cannot coincide with the real default of `2000`. A stub
equal to the default would prove nothing. Killed by both a hardcode-2000 mutation and a
wrong-config-key mutation.

### The `no-floating-promises` item — resolved, and the conclusion inverted

See [[knowhub-no-type-aware-lint]] for the measurements. Short version: the repo has ONE
eslint config using the NON-type-aware `tseslint.configs.recommended` with no
`projectService`, so **no type-aware rule runs anywhere in the monorepo**. But enabling the
three promise rules costs **0 findings** on `backend/src`, while the full
`recommendedTypeChecked` preset costs **674 across 81 files** (mostly `no-unsafe-*` on test
mocks). So the fix is cheap and config-only — and the obvious-looking move (adopt the
preset) is the wrong one. Ready-to-dispatch brief written; NOT dispatched, since a
repo-wide gate change is outside Phase 5.

### `taxonomy.tag-count-rebuild` — excluded, and the reason is a defect

It was left out of the branch as "no producer service". True, but the real finding is worse:
**nothing anywhere can enqueue that job** — no `@InjectQueue`, no `.add()`, no scheduler,
while a `@Processor` and `rebuildAll()` exist and `GET /tags` orders by the counter the job
repairs. It is half of an owner-approved Phase 3 design. Recorded in
[[knowhub-tag-count-rebuild-unreachable]]; reported, not fixed.

### Still blocked on the owner (unchanged)

`GET /tests/{id}/analytics` (no spec in `05-API.md`; authorization is an explicit
escalation), whether to run `/phase-done`, the ru/uz `ATTEMPT_NOT_GRADED` strings, and the
86 unpushed commits. The analytics decision memo was lost to /tmp cleanup and has been
rebuilt with a recommended default per question — **keep owner-facing memos out of /tmp**.
