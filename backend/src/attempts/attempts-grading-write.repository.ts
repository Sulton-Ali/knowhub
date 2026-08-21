import { Injectable } from '@nestjs/common';
import { sql } from 'drizzle-orm';

import type { AttemptStatus } from '@knowhub/contracts';

import type { DbExecutor } from '../audit/audit.repository';
import {
  DuplicateAnswerMarkError,
  GradingAwardAmbiguousError,
  GradingAwardAttemptMissingError,
} from './attempts-domain.error';

/**
 * T6-E1: the four SQL statements the grading transaction is built from. Each one is a
 * single statement whose exact text is load-bearing, so each gets its own method, its own
 * doc comment and its own integration assertions. The LOOP that calls them — read the
 * frozen paper, mark each question through `AttemptsMarkingService`, decide what to do
 * with the result — is T6-E2 and lives in a service; this file does not loop, does not
 * mark, and does not open a transaction of its own.
 *
 * Every method takes an `executor` with NO default falling back to `this.dbClient.db`,
 * unlike the house's usual optional-executor pattern (`audit.repository.ts`,
 * `attempts-snapshot-write.repository.ts`). That is deliberate: all four statements are
 * only correct as part of ONE grading transaction. `lockAttemptForGrading` outside a
 * transaction takes a row lock and releases it on the next statement, which is worse than
 * no lock at all — it looks like protection and provides none.
 *
 * **Why this file is separate from `attempts-grading.repository.ts`.** That file is the
 * grading READ path and is on `scripts/guards.sh`'s file-level `secret_column_allowlist`,
 * because it legitimately extracts the frozen answer key. Nothing here reads any of it.
 * This file writes `attempt_answers.is_correct` — the STUDENT'S OWN marks, which is not one
 * of the columns AGENTS.md hard rule 3 protects — so it goes on the narrower
 * `correctness_token_scoped_allowlist` instead. Merging the two files would blanket-exempt
 * this one over the answer key for no reason.
 *
 * That exemption is conditional and re-checked on every gate run: it holds only while this
 * file names NONE of the protected tables (`protected_table_pattern` in `scripts/guards.sh`).
 * Both T6-E1 reviewers proved the earlier, purely token-scoped version let a genuine
 * forbidden read through here — the token is identical whether it qualifies the student's
 * marks or an answer key, and this file, unlike the pure marking files already on that list,
 * can reach the database. So the premise moved to the table, which a read cannot avoid
 * naming. Concretely: adding a read of a protected table to this file fails the gate, by
 * name and by line, rather than passing silently. If a future change here genuinely needs
 * one, that is the signal to put the read in the grading READ repository and call it — never
 * to widen the allow-list.
 */

export type GradingAttemptLockRow = {
  id: string;
  userId: string;
  testId: string;
  status: AttemptStatus;
  /** The PAPER'S total — `test_attempts.points_possible`, the `score_percent` denominator. */
  pointsPossible: number;
  deadlineAt: Date | null;
};

export type MarkAnswerRow = {
  attemptQuestionId: string;
  isCorrect: boolean;
  pointsAwarded: number;
};

export type FinalisedAttemptRow = {
  status: AttemptStatus;
  pointsAwarded: number;
  /**
   * Returned as the raw Postgres `numeric` STRING, not a JS number — this is the exact
   * two-decimal value now stored in the column, and the one `passed` below was compared
   * against. Converting it to a float is the caller's step, done once, at the API edge.
   */
  scorePercent: string;
  passed: boolean;
};

export type PointsAwardResult = {
  points: number;
  /** `false` means an award for this attempt already existed — `idempotent_award` held. */
  inserted: boolean;
};

@Injectable()
export class AttemptsGradingWriteRepository {
  /**
   * Locks the attempt row for the rest of the transaction and returns its current state
   * (docs/04-DATA-MODEL.md § 7, "The grading write is guarded against concurrent submits").
   * The caller MUST re-check the returned `status` before issuing any grading write: two
   * concurrent submits on the same `in_progress` attempt both pass a status check taken
   * before either commits, and only the row lock orders them. Under READ COMMITTED — this
   * backend's level — a blocked `FOR UPDATE` re-reads the row once the winner commits, so
   * the loser sees the winner's final status here rather than the stale one it started
   * from.
   *
   * Returns `undefined` when no such attempt exists. Ownership is NOT checked here; the
   * caller compares `userId` and answers `404` (never `403`) for a mismatch, the same
   * existence-opacity rule as every other attempts endpoint (docs/05-API.md § Errors).
   */
  async lockAttemptForGrading(
    executor: DbExecutor,
    attemptId: string,
  ): Promise<GradingAttemptLockRow | undefined> {
    const locked = await executor.execute<{
      id: string;
      user_id: string;
      test_id: string;
      status: AttemptStatus;
      points_possible: number;
      // Postgres TEXT, not a parsed Date: node-postgres/session.js overrides TIMESTAMPTZ
      // to identity for BOTH this raw path and the query builder. The query builder only
      // differs because drizzle then runs the column's `mapFromDriverValue` — for
      // `withTimezone: true`, literally `new Date(value)` (pg-core/columns/timestamp.js) —
      // so the conversion below is byte-identical to what drizzle itself does for this same
      // column (`attempts.repository.ts:120`, `findAttemptById`). Contrast `score_percent`
      // on `FinalisedAttemptRow`, which stays a raw string ON PURPOSE (the exact stored
      // decimal, never a float) — do not "fix" that one to match this.
      deadline_at: string | null;
    }>(sql`
      SELECT id, user_id, test_id, status, points_possible, deadline_at
      FROM test_attempts
      WHERE id = ${attemptId}
      FOR UPDATE
    `);

    const row = locked.rows[0];
    if (!row) {
      return undefined;
    }

    return {
      id: row.id,
      userId: row.user_id,
      testId: row.test_id,
      status: row.status,
      pointsPossible: row.points_possible,
      deadlineAt: row.deadline_at === null ? null : new Date(row.deadline_at),
    };
  }

  /**
   * Writes each question's marks onto the `attempt_answers` row the STUDENT already
   * created. `UPDATE`, never `INSERT` and never an upsert: a question the student never
   * touched gets no row at all (docs/04-DATA-MODEL.md § 7, "Unanswered questions get no
   * `attempt_answers` row") — `answered_at` is `NOT NULL DEFAULT now()`, so inserting one
   * here would record the student as having answered at submit time, which is false. The
   * review screen derives those questions from `attempt_questions LEFT JOIN
   * attempt_answers` instead.
   *
   * One statement for the whole paper, not one per question: these are plain column
   * assignments with no per-row failure mode to isolate, so the per-key savepoint reasoning
   * that applies to short-answer MATCHING (docs/04-DATA-MODEL.md § 7) has nothing to
   * protect against here.
   *
   * `attempt_id` is in the `WHERE` clause as well as `attempt_question_id`. The latter is
   * already unique, so the extra clause changes no result — it makes it structurally
   * impossible for a caller that mixed up two attempts' ids to write one attempt's marks
   * onto another attempt's answers, which would be silent and unrecoverable.
   *
   * Returns the number of rows actually updated. The caller passes only questions it found
   * an answer row for, so a count below `rows.length` means a row vanished mid-transaction
   * and the attempt is being scored against a paper that changed — the caller decides what
   * to do about it; this method does not guess. That count is only an honest signal because
   * duplicates are rejected below: `UPDATE … FROM (VALUES …)` with a repeated key applies
   * one row arbitrarily and still reports `1`, so without the check a duplicate would look
   * to the caller exactly like a vanished row and invite the wrong diagnosis.
   */
  async markAnswers(
    executor: DbExecutor,
    attemptId: string,
    rows: readonly MarkAnswerRow[],
  ): Promise<number> {
    if (rows.length === 0) {
      return 0;
    }

    const seen = new Set<string>();
    for (const row of rows) {
      if (seen.has(row.attemptQuestionId)) {
        throw new DuplicateAnswerMarkError(row.attemptQuestionId);
      }
      seen.add(row.attemptQuestionId);
    }

    const values = sql.join(
      rows.map(
        (row) =>
          sql`(${row.attemptQuestionId}::uuid, ${row.isCorrect}::boolean, ${row.pointsAwarded}::int)`,
      ),
      sql`, `,
    );

    const updated = await executor.execute<{ attempt_question_id: string }>(sql`
      UPDATE attempt_answers AS a
      SET is_correct = v.is_correct,
          points_awarded = v.points_awarded
      FROM (VALUES ${values}) AS v(attempt_question_id, is_correct, points_awarded)
      WHERE a.attempt_question_id = v.attempt_question_id
        AND a.attempt_id = ${attemptId}::uuid
      RETURNING a.attempt_question_id
    `);

    return updated.rows.length;
  }

  /**
   * The terminal grading write: totals the marks, stores `score_percent`, decides `passed`,
   * and flips `status` — all in ONE conditional statement.
   *
   * The arithmetic is docs/04-DATA-MODEL.md § 7's `score_percent` derivation, verbatim:
   *
   * ```
   * coalesce(sum(attempt_answers.points_awarded), 0)::numeric * 100 / test_attempts.points_possible
   * ```
   *
   * The `::numeric` cast on the coalesced sum, BEFORE the multiply, is the load-bearing
   * part. `sum(points_awarded)` is `bigint`; `bigint * int` is still `bigint` and `bigint /
   * int` is INTEGER division, so reordering the multiply ahead of the divide does not save
   * it — `(17::bigint * 100) / 23::int` is `73`, not `73.91`. The fraction is destroyed by
   * the divide, before the `numeric(5,2)` column cast ever sees it. The six-row truth table
   * in that section is asserted in this file's integration test; a regression must fail one
   * of those six assertions rather than need a fresh prose review.
   *
   * `coalesce(..., 0)` is not defensive padding. A student who starts a test and answers
   * nothing has ZERO `attempt_answers` rows, and `sum()` over an empty set is SQL `NULL`,
   * which would propagate to a `NULL` `score_percent` — which `graded_has_score` then
   * refuses for `status IN ('submitted','expired')`, forcing the sweep into its `abandoned`
   * escape hatch for the most ordinary case there is.
   *
   * `passed` is `score_percent >= tests.pass_score_percent` and is computed from the SAME
   * expression with the SAME explicit `::numeric(5,2)` cast that the column applies on
   * storage. That cast is redundant for `score_percent` (the column's own type does it) and
   * REQUIRED for `passed` (the comparison happens before storage) — writing both makes the
   * stored number and the pass decision identical by construction, which is the point of
   * the ruling: "the number shown to the student and the pass/fail decision must never be
   * able to disagree". `numeric(5,2)` rounds half away from zero, so this decides the
   * boundary in both directions — `17/30` rounds UP to `56.67` and PASSES a threshold of
   * `56.67`; `13/17` stays at `76.47` and FAILS a threshold of `76.48`. Both are asserted.
   *
   * `tests` is read live, not from a snapshot on the attempt (docs/04-DATA-MODEL.md § 7,
   * "Grading reads test config live") — safe only because a published test's config is
   * immutable.
   *
   * `WHERE ... AND status = 'in_progress'` is the belt-and-braces half of the concurrency
   * guard; the load-bearing half is the caller's re-check right after
   * `lockAttemptForGrading`. By the time this statement runs, a caller that skipped that
   * re-check has already written every row the re-check exists to prevent. Returns
   * `undefined` when the condition matched nothing — the attempt moved under a caller that
   * committed first.
   *
   * `markSubmitted` decides whether `submitted_at` is stamped; `graded_at` is stamped
   * unconditionally. What each column MEANS, and therefore what each caller passes, is
   * docs/04-DATA-MODEL.md § 7's ruling ("`submitted_at` records that the STUDENT
   * submitted"), not this comment's to define — a repository that writes a column is the
   * wrong place to fix its semantics for the two callers that disagree about it. This
   * parameter only carries the caller's answer down. Already-set values are never
   * overwritten.
   */
  async finaliseAttempt(
    executor: DbExecutor,
    params: {
      attemptId: string;
      status: Extract<AttemptStatus, 'submitted' | 'expired'>;
      markSubmitted: boolean;
    },
  ): Promise<FinalisedAttemptRow | undefined> {
    const finalised = await executor.execute<{
      status: AttemptStatus;
      points_awarded: number;
      score_percent: string;
      passed: boolean;
    }>(sql`
      WITH awarded AS (
        SELECT coalesce(sum(aa.points_awarded), 0)::numeric AS total
        FROM attempt_answers aa
        WHERE aa.attempt_id = ${params.attemptId}::uuid
      )
      UPDATE test_attempts AS ta
      SET status = ${params.status}::attempt_status,
          points_awarded = awarded.total::int,
          score_percent = (awarded.total * 100 / ta.points_possible)::numeric(5,2),
          passed = (awarded.total * 100 / ta.points_possible)::numeric(5,2) >= t.pass_score_percent,
          submitted_at = CASE
            WHEN ${params.markSubmitted}::boolean THEN coalesce(ta.submitted_at, now())
            ELSE ta.submitted_at
          END,
          graded_at = now()
      FROM awarded, tests t
      WHERE ta.id = ${params.attemptId}::uuid
        AND ta.status = 'in_progress'
        AND t.id = ta.test_id
      RETURNING ta.status, ta.points_awarded, ta.score_percent, ta.passed
    `);

    const row = finalised.rows[0];
    if (!row) {
      return undefined;
    }

    return {
      status: row.status,
      pointsAwarded: row.points_awarded,
      scorePercent: row.score_percent,
      passed: row.passed,
    };
  }

  /**
   * The points ledger award (docs/04-DATA-MODEL.md § 7, "The `point_events` award"). The
   * caller invokes this ONLY on a pass — a failed attempt gets no row at all — and this
   * method does not re-check that, because the pass decision lives in `finaliseAttempt`
   * above and duplicating it here would give two places to disagree.
   *
   * `source_id` is the ATTEMPT id, never the test id, and is taken from `test_attempts.id`
   * inside the statement rather than from a second argument, so the two can never be
   * swapped by a caller. That is what makes retakes work: `max_attempts` bounds how many
   * attempts a student may create, but each passing attempt has its own `source_id` and so
   * its own ledger row. `user_id` and `points` are read the same way — from the attempt and
   * from `tests.points_reward` live — so no scoring input crosses into Node and back.
   * `reason` is left `NULL`; it is never a display sentence.
   *
   * `ON CONFLICT ON CONSTRAINT idempotent_award DO NOTHING` is what makes a replay a no-op.
   * A plain `INSERT` would raise `23505` and abort the whole grading transaction, turning
   * an idempotent resubmit into a failed request. Catching that `23505` afterwards is
   * explicitly NOT the approach: the repository's existing `isUniqueViolation` helper reads
   * `error.code`, and Drizzle/`pg` puts the real SQLSTATE on `error.cause.code`, so it never
   * matches — `ON CONFLICT` stops the error from happening at all and depends on no helper.
   *
   * On a conflict the existing award is read back, so the caller reports the points the
   * student actually holds rather than `0`. Throws when neither branch produced a row,
   * which means the attempt id does not exist — a caller bug, not a client condition.
   */
  async awardPoints(executor: DbExecutor, attemptId: string): Promise<PointsAwardResult> {
    const inserted = await executor.execute<{ points: number }>(sql`
      INSERT INTO point_events (user_id, source_type, source_id, points)
      SELECT ta.user_id, 'test_attempt'::point_source, ta.id, t.points_reward
      FROM test_attempts ta
      JOIN tests t ON t.id = ta.test_id
      WHERE ta.id = ${attemptId}::uuid
      ON CONFLICT ON CONSTRAINT idempotent_award DO NOTHING
      RETURNING points
    `);

    const insertedRow = inserted.rows[0];
    if (insertedRow) {
      return { points: insertedRow.points, inserted: true };
    }

    const existing = await executor.execute<{ points: number }>(sql`
      SELECT pe.points
      FROM point_events pe
      JOIN test_attempts ta ON ta.id = pe.source_id AND ta.user_id = pe.user_id
      WHERE ta.id = ${attemptId}::uuid
        AND pe.source_type = 'test_attempt'
    `);

    // `idempotent_award` is UNIQUE over exactly the three columns this query filters on, so
    // more than one row means a filter was lost — and rows[0] would then be an arbitrary
    // award (a badge, or another student's) reported as this student's test reward. Assert
    // the invariant rather than trust row order; see GradingAwardAmbiguousError.
    if (existing.rows.length > 1) {
      throw new GradingAwardAmbiguousError(attemptId, existing.rows.length);
    }

    const existingRow = existing.rows[0];
    if (!existingRow) {
      throw new GradingAwardAttemptMissingError(attemptId);
    }

    return { points: existingRow.points, inserted: false };
  }
}
