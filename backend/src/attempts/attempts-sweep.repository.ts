import { Inject, Injectable } from '@nestjs/common';
import { and, eq, isNotNull, lt, sql } from 'drizzle-orm';

import type { AttemptStatus } from '@knowhub/contracts';

import type { DbExecutor } from '../audit/audit.repository';
import type { DbClient } from '../db/client';
import { DRIZZLE } from '../db/db.constants';
import { test_attempts } from '../db/schema/attempts.schema';

/**
 * T8-A — the two SQL shapes `attempts-sweep.service.ts` is built from: finding due
 * attempts, and the `abandoned` escape hatch's own locked write. Grading itself is NOT
 * here — the sweep hands every due attempt to `AttemptsGradingService.gradeAttempt`
 * unchanged (`owner: 'unchecked'`, `trigger: 'sweep'`), which already owns the ONE locked,
 * re-checked, conditionally-updated grading transaction (docs/04-DATA-MODEL.md § 7). This
 * file must never issue a competing grading write.
 *
 * **`findDueAttemptIds` takes no lock** (docs/04-DATA-MODEL.md:1213-1216 leaves the lock
 * mode to this task; settled design — see this module's task instructions): each due
 * attempt is graded in its own transaction by `gradeAttempt`, which takes a plain
 * `FOR UPDATE` on that one row. Locking the whole due-attempt set up front would hold every
 * one of those rows for the length of the batch, delaying a live submit on ANY of them
 * rather than just the one row it actually touches.
 *
 * **`lockAttemptForAbandon` / `finaliseAbandoned` exist because the `abandoned` write is
 * ALSO an `in_progress ->` transition** (docs/04-DATA-MODEL.md:1213-1216) and therefore
 * needs the SAME shape of protection as `gradeAttempt`'s own terminal write — a lock, a
 * re-check, and a conditional `UPDATE ... WHERE status = 'in_progress'` — even though it
 * carries no score. Reusing `AttemptsGradingWriteRepository.finaliseAttempt` for this is
 * not an option: that statement always computes and stores a score from `attempt_answers`,
 * which `graded_has_score` requires for `'submitted'`/`'expired'` but explicitly does NOT
 * require for `'abandoned'` — the whole reason `abandoned` exists is to accept a NULL
 * score. Duplicating the LOCK-THEN-CONDITIONAL-UPDATE shape here, scoped to this one
 * column, is smaller and more honest than bending the scoring statement to also handle "no
 * score at all". Both methods take an `executor` with no default, same reasoning as
 * `AttemptsGradingWriteRepository`'s own methods: correct only as two statements of ONE
 * transaction the caller opens.
 */
@Injectable()
export class AttemptsSweepRepository {
  constructor(@Inject(DRIZZLE) private readonly dbClient: DbClient) {}

  /**
   * `status = 'in_progress' AND deadline_at IS NOT NULL AND deadline_at < now()`, ordered by
   * `deadline_at` and capped at `batchSize` — served by the `attempts_sweep` partial index
   * (`test_attempts (deadline_at) WHERE status = 'in_progress'`,
   * `backend/src/db/schema/attempts.schema.ts`).
   *
   * The `isNotNull` guard is load-bearing, not defensive padding that Postgres's `< now()`
   * would make redundant. SQL's own three-valued logic already excludes NULL rows from
   * `deadline_at < now()` (`NULL < x` is `UNKNOWN`, which `WHERE` treats as false) — so this
   * query would filter them out even without the explicit check. The check stays anyway
   * because the untimed guard is the load-bearing rule this whole task turns on: an
   * untimed test's `deadline_at IS NULL` must never be read as "sweepable", the same trap
   * `now > null` is in JavaScript (docs/05-API.md:555-557). Writing it out states that rule
   * where a reader of THIS query can see it, rather than relying on an implicit SQL
   * NULL-comparison rule holding forever.
   */
  async findDueAttemptIds(batchSize: number): Promise<string[]> {
    const rows = await this.dbClient.db
      .select({ id: test_attempts.id })
      .from(test_attempts)
      .where(
        and(
          eq(test_attempts.status, 'in_progress'),
          isNotNull(test_attempts.deadlineAt),
          lt(test_attempts.deadlineAt, new Date()),
        ),
      )
      .orderBy(test_attempts.deadlineAt)
      .limit(batchSize);

    return rows.map((row) => row.id);
  }

  /**
   * Locks the attempt row and returns its CURRENT status, for the caller to re-check before
   * writing `abandoned` — the same pattern as
   * `AttemptsGradingWriteRepository.lockAttemptForGrading`'s own doc comment: under READ
   * COMMITTED, a blocked `FOR UPDATE` re-reads the row once a concurrent grader commits, so
   * this sees that grader's FINAL status rather than a stale `in_progress`.
   *
   * Returns `undefined` when no such attempt exists — nothing for the caller to abandon.
   */
  async lockAttemptForAbandon(
    executor: DbExecutor,
    attemptId: string,
  ): Promise<{ status: AttemptStatus } | undefined> {
    const locked = await executor.execute<{ status: AttemptStatus }>(sql`
      SELECT status
      FROM test_attempts
      WHERE id = ${attemptId}::uuid
      FOR UPDATE
    `);

    return locked.rows[0];
  }

  /**
   * The `abandoned` escape hatch's terminal write (docs/04-DATA-MODEL.md:936-946): no score,
   * no `submitted_at` — nobody submitted and nobody graded a paper. `graded_at` IS stamped:
   * grading was ATTEMPTED and the attempt is leaving `in_progress` for good, which is the
   * same fact `gradeAttempt`'s own `graded_at` records for every other terminal write
   * (docs/04-DATA-MODEL.md:1193-1195, "stamped on EVERY grading write, whichever status the
   * attempt lands on").
   *
   * `WHERE id = $1 AND status = 'in_progress'` is the conditional half of the same
   * lock-then-conditional-update shape `finaliseAttempt` uses — the load-bearing half is
   * the caller's re-check right after `lockAttemptForAbandon`, and this is belt-and-braces
   * for the same reason. Returns `undefined` when the condition matched nothing: a
   * concurrent grader (submit or another sweep pass) moved the row first.
   */
  async finaliseAbandoned(
    executor: DbExecutor,
    attemptId: string,
  ): Promise<{ status: AttemptStatus } | undefined> {
    const updated = await executor.execute<{ status: AttemptStatus }>(sql`
      UPDATE test_attempts
      SET status = 'abandoned'::attempt_status,
          graded_at = now()
      WHERE id = ${attemptId}::uuid
        AND status = 'in_progress'
      RETURNING status
    `);

    return updated.rows[0];
  }
}
