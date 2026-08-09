import { Inject, Injectable } from '@nestjs/common';
import { and, eq, sql } from 'drizzle-orm';

import type { LocaleCode } from '@knowhub/contracts';

import type { DbExecutor } from '../audit/audit.repository';
import type { DbClient } from '../db/client';
import { DRIZZLE } from '../db/db.constants';
import { attempt_questions, test_attempts } from '../db/schema/attempts.schema';

/**
 * The non-secret half of the attempt-start snapshot write: `test_attempts` and
 * `attempt_questions` (`attempts-snapshot-write.repository.ts` next to this file owns the
 * other half — the frozen correctness flag and short-answer key columns). T4's
 * start service owns the ONE transaction both halves write inside and passes its `tx`
 * down to every method here, this file does not open its own — see
 * `attempts-snapshot-write.repository.ts`'s header for why a repository-owned transaction
 * cannot work when the writes span repositories it does not own.
 *
 * `insertAttemptQuestions`'s row type requires `translationFallback` explicitly rather
 * than leaning on the column's `DEFAULT false` (docs/04-DATA-MODEL.md § 7): a default that
 * silently means "not a fallback" would produce a wrong value that looks valid, for a flag
 * whose whole job is telling the client when a fallback DID happen
 * (docs/05-API.md response-conventions rule 4).
 *
 * `isUniqueViolationOnConstraint` reads the Postgres error off `(error as
 * {cause}).cause.{code,constraint}`, NOT `error.code` directly — verified against this
 * repo's pinned `drizzle-orm@0.45.2` + `pg@8.22.0`: a real `insert().values()` conflict
 * throws a wrapper `Error` whose OWN `code` is `undefined`; `code`/`constraint` live on
 * `.cause`, the raw driver error. `backend/src/db/schema/attempts.schema.integration.test.ts`
 * (`pgErrorOf`) already established this shape for this exact table. This differs from the
 * simpler `error.code === '23505'` pattern in `assessment.repository.ts` /
 * `content.repository.ts` — outside this task's file scope to fix, flagged in the T4
 * report instead — but the ONE-active-attempt-vs-attempt_no-race distinction below is
 * genuinely correctness-critical, so this file gets its own, verified-correct check.
 *
 * The distinction matters because `test_attempts` has TWO relevant unique constraints
 * (docs/04-DATA-MODEL.md § 7's own comment on `attempts.schema.integration.test.ts`): the
 * partial `one_active_attempt_per_test` index, and a table-wide `UNIQUE (test_id, user_id,
 * attempt_no)`. Two concurrent requests racing to the SAME computed `attempt_no` (the
 * "two concurrent start requests" scenario) hit the table-wide unique, not the partial
 * index — Postgres reports whichever constraint has the lower OID, and the table-wide one
 * was created first. That collision is RETRYABLE (a fresh count produces a fresh
 * `attempt_no`), not proof of an active attempt; the attempt-start service (T4) retries it
 * instead of reporting `ATTEMPT_ALREADY_ACTIVE`, exactly as that schema test's own comment
 * instructs.
 */
export const ONE_ACTIVE_ATTEMPT_CONSTRAINT = 'one_active_attempt_per_test';

function pgError(error: unknown): { code?: string; constraint?: string } | undefined {
  if (typeof error !== 'object' || error === null) {
    return undefined;
  }
  const cause = (error as { cause?: unknown }).cause;
  if (typeof cause !== 'object' || cause === null) {
    return undefined;
  }
  const record = cause as { code?: unknown; constraint?: unknown };
  return {
    code: typeof record.code === 'string' ? record.code : undefined,
    constraint: typeof record.constraint === 'string' ? record.constraint : undefined,
  };
}

export type InsertAttemptRow = {
  testId: string;
  userId: string;
  attemptNo: number;
  locale: LocaleCode;
  startedAt: Date;
  deadlineAt: Date | null;
  pointsPossible: number;
};

export type InsertedAttempt = {
  id: string;
  attemptNo: number;
  startedAt: Date;
  deadlineAt: Date | null;
};

export type InsertAttemptQuestionRow = {
  attemptId: string;
  questionId: string;
  sortOrder: number;
  pointsPossible: number;
  prompt: string;
  translationFallback: boolean;
};

export type InsertedAttemptQuestion = {
  id: string;
  questionId: string;
  sortOrder: number;
};

@Injectable()
export class AttemptsStartRepository {
  constructor(@Inject(DRIZZLE) private readonly dbClient: DbClient) {}

  /** How many attempts (any status) this user already holds on this test — feeds
   * `attemptNo` and the `max_attempts` eligibility check. Not secret. */
  async countAttemptsForUserAndTest(
    testId: string,
    userId: string,
    executor: DbExecutor = this.dbClient.db,
  ): Promise<number> {
    const [row] = await executor
      .select({ count: sql<number>`count(*)::int` })
      .from(test_attempts)
      .where(and(eq(test_attempts.testId, testId), eq(test_attempts.userId, userId)));
    return row?.count ?? 0;
  }

  async insertAttempt(
    input: InsertAttemptRow,
    executor: DbExecutor = this.dbClient.db,
  ): Promise<InsertedAttempt> {
    const [row] = await executor
      .insert(test_attempts)
      .values({
        testId: input.testId,
        userId: input.userId,
        attemptNo: input.attemptNo,
        locale: input.locale,
        startedAt: input.startedAt,
        deadlineAt: input.deadlineAt,
        pointsPossible: input.pointsPossible,
      })
      .returning({
        id: test_attempts.id,
        attemptNo: test_attempts.attemptNo,
        startedAt: test_attempts.startedAt,
        deadlineAt: test_attempts.deadlineAt,
      });
    if (!row) {
      throw new Error('test_attempts insert returned no row');
    }
    return row;
  }

  async insertAttemptQuestions(
    rows: InsertAttemptQuestionRow[],
    executor: DbExecutor = this.dbClient.db,
  ): Promise<InsertedAttemptQuestion[]> {
    if (rows.length === 0) {
      return [];
    }
    return executor.insert(attempt_questions).values(rows).returning({
      id: attempt_questions.id,
      questionId: attempt_questions.questionId,
      sortOrder: attempt_questions.sortOrder,
    });
  }

  isUniqueViolation(error: unknown): boolean {
    return pgError(error)?.code === '23505';
  }

  isUniqueViolationOnConstraint(error: unknown, constraintName: string): boolean {
    const info = pgError(error);
    return info?.code === '23505' && info.constraint === constraintName;
  }
}
