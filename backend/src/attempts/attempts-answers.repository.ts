import { Injectable } from '@nestjs/common';
import { eq } from 'drizzle-orm';

import type { AttemptStatus } from '@knowhub/contracts';

import type { DbExecutor } from '../audit/audit.repository';
import { attempt_answers, test_attempts } from '../db/schema/attempts.schema';

/**
 * The `PUT /attempts/{attemptId}/answers/{attemptQuestionId}` write path's own statements
 * (T5, docs/05-API.md § Assessment — taking a test). No secret column lives on
 * `attempt_answers` (the correctness flag and `points_awarded` are `NULL` until grading and
 * this file never sets either), so it needs no place on the `scripts/guards.sh` allow-list
 * and is a plain, ungated repository like `attempts-start.repository.ts`'s non-secret half.
 *
 * Both methods take an `executor` with NO default falling back to `this.dbClient.db` — the
 * same rule `attempts-grading-write.repository.ts` states for the same reason. They are
 * only correct as ONE transaction: `lockAttemptForAnswerWrite` outside a transaction takes
 * a row lock and releases it on the next statement, which is worse than no lock at all
 * because it looks like protection and provides none. This repository therefore holds no
 * `DbClient` at all; the caller opens the transaction.
 *
 * `upsertAnswer` targets the table's own `attempt_answers_attempt_question_id_unique`
 * constraint (`UNIQUE (attempt_question_id)`, docs/04-DATA-MODEL.md § 7) — one row per
 * attempt_question, ever, so answering the same question twice replaces the row in place
 * rather than inserting a second one. Ownership (does `attemptQuestionId` really belong to
 * `attemptId`, is the shape valid for this question's type, are `selectedOptionIds` frozen
 * options for it) is the CALLER's job — `attempts-answers.service.ts` calls
 * `AttemptsRepository.findAttemptQuestionType` and
 * `AttemptsRepository.findAttemptQuestionOptionIds` before this method ever runs. This file
 * trusts its input and only shapes the write.
 */

export type AnswerWriteAttemptLockRow = {
  userId: string;
  status: AttemptStatus;
  deadlineAt: Date | null;
};

export type UpsertAnswerRow = {
  attemptId: string;
  attemptQuestionId: string;
  selectedOptionIds: string[];
  textAnswer: string | null;
  answeredAt: Date;
};

@Injectable()
export class AttemptsAnswersRepository {
  /**
   * Locks the attempt row the write is about, and returns exactly the three fields the
   * caller's ownership, status and deadline checks need — nothing else, and nothing
   * secret. Holding this lock for the rest of the transaction is what orders an answer
   * write against `AttemptsGradingService`'s grading transaction, which locks the SAME row
   * with the SAME `FOR UPDATE`: whichever arrives second waits, then re-reads a status the
   * first one has already committed. Without it the two interleave and a grade can be
   * computed from answers that an in-flight write then replaces.
   *
   * Uses the query builder's `.for('update')` rather than raw SQL on purpose: the builder
   * runs the column's own `mapFromDriverValue`, so `deadline_at` arrives as a real `Date`.
   * A raw `.execute()` would hand back Postgres TEXT for that column and a `Date`-typed
   * field would silently be a string (see `lockAttemptForGrading`'s comment on the same
   * trap).
   */
  async lockAttemptForAnswerWrite(
    executor: DbExecutor,
    attemptId: string,
  ): Promise<AnswerWriteAttemptLockRow | undefined> {
    const [row] = await executor
      .select({
        userId: test_attempts.userId,
        status: test_attempts.status,
        deadlineAt: test_attempts.deadlineAt,
      })
      .from(test_attempts)
      .where(eq(test_attempts.id, attemptId))
      .for('update');
    return row ? { ...row, status: row.status as AttemptStatus } : undefined;
  }

  async upsertAnswer(executor: DbExecutor, input: UpsertAnswerRow): Promise<void> {
    await executor
      .insert(attempt_answers)
      .values({
        attemptId: input.attemptId,
        attemptQuestionId: input.attemptQuestionId,
        selectedOptionIds: input.selectedOptionIds,
        textAnswer: input.textAnswer,
        answeredAt: input.answeredAt,
      })
      .onConflictDoUpdate({
        target: attempt_answers.attemptQuestionId,
        set: {
          selectedOptionIds: input.selectedOptionIds,
          textAnswer: input.textAnswer,
          answeredAt: input.answeredAt,
        },
      });
  }
}
