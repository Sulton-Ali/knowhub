import { Inject, Injectable } from '@nestjs/common';
import { and, desc, eq, inArray, sql } from 'drizzle-orm';

import type { DbClient } from '../db/client';
import { DRIZZLE } from '../db/db.constants';
import { attempt_answers, attempt_questions, test_attempts } from '../db/schema/attempts.schema';

/**
 * T11 — the reads behind `GET /tests/{testId}/analytics` (docs/05-API.md § Assessment —
 * authoring). Every query below filters to `test_attempts.status IN ('submitted',
 * 'expired')` — the GRADED population — before it touches anything else, for the reason
 * the doc spells out: `attempt_answers.is_correct` is NULL on every answer of an
 * `in_progress` attempt (written only at grading), so counting those rows would make an
 * unfinished attempt read as a wall of wrong answers.
 *
 * This file holds no protected column and names no protected table
 * (`scripts/guards.sh`'s `protected_table_pattern`) — the only reason it needs the
 * token-scoped exemption at all is `attempt_answers.is_correct`, the STUDENT's OWN mark
 * (AGENTS.md hard rule 3 protects the correct ANSWER, not a student's own recorded
 * result), read here only for rows that already passed the graded-status filter below.
 * Same category as `attempts-review-read.repository.ts`.
 */

const GRADED_ATTEMPT_STATUSES = ['submitted', 'expired'] as const;

export type TestAnalyticsTotalsRow = {
  attemptsGraded: number;
  attemptsPassed: number;
  /** `AVG(score_percent)` over the graded population — `null` when there are none, which
   * is Postgres's own "AVG of zero rows is NULL" behaviour, not a service-layer special
   * case. Cast to `float8` at the SQL edge so node-postgres returns a JS number, never the
   * TEXT it would return for a bare `numeric` column. */
  averageScorePercentRaw: number | null;
};

export type TestAnalyticsQuestionCountsRow = {
  questionId: string;
  timesPresented: number;
  timesAnswered: number;
  timesCorrect: number;
};

export type TestAnalyticsQuestionPromptRow = {
  questionId: string;
  /** The FROZEN `attempt_questions.prompt` from the sampled attempt — never a live read
   * of the authoring translation table (docs/05-API.md: "a sample for identification, not
   * the current live question text"). */
  prompt: string;
};

@Injectable()
export class TestAnalyticsRepository {
  constructor(@Inject(DRIZZLE) private readonly dbClient: DbClient) {}

  /**
   * `attemptsGraded`, `attemptsPassed` and the raw average score, in one pass over
   * `test_attempts`. Always returns exactly one row — `COUNT(*)` with no `GROUP BY`
   * returns a single row even over zero matches, so the caller never has to special-case
   * an empty result.
   */
  async findTotals(testId: string): Promise<TestAnalyticsTotalsRow> {
    const [row] = await this.dbClient.db
      .select({
        attemptsGraded: sql<number>`count(*)::int`,
        attemptsPassed: sql<number>`count(*) filter (where ${test_attempts.passed} = true)::int`,
        averageScorePercentRaw: sql<number | null>`avg(${test_attempts.scorePercent})::float8`,
      })
      .from(test_attempts)
      .where(
        and(
          eq(test_attempts.testId, testId),
          inArray(test_attempts.status, GRADED_ATTEMPT_STATUSES),
        ),
      );
    if (!row) {
      throw new Error('test_attempts totals aggregate returned no row');
    }
    return row;
  }

  /**
   * Per-question `timesPresented`/`timesAnswered`/`timesCorrect` over the graded
   * population, via `attempt_questions LEFT JOIN attempt_answers` — a question with no
   * `attempt_answers` row (never answered) still gets a `timesPresented` count and a
   * `timesAnswered` of 0, the same LEFT JOIN reasoning `GET /attempts/{attemptId}/review`
   * uses for the same absence (docs/05-API.md).
   *
   * `attempt_answers` is unique on `attempt_question_id`, so this join can add at most one
   * row per `attempt_questions` row — no fan-out to correct for.
   */
  async findQuestionCounts(testId: string): Promise<TestAnalyticsQuestionCountsRow[]> {
    return this.dbClient.db
      .select({
        questionId: attempt_questions.questionId,
        timesPresented: sql<number>`count(*)::int`,
        timesAnswered: sql<number>`count(${attempt_answers.attemptQuestionId})::int`,
        timesCorrect: sql<number>`count(*) filter (where ${attempt_answers.isCorrect} = true)::int`,
      })
      .from(attempt_questions)
      .innerJoin(test_attempts, eq(test_attempts.id, attempt_questions.attemptId))
      .leftJoin(attempt_answers, eq(attempt_answers.attemptQuestionId, attempt_questions.id))
      .where(
        and(
          eq(test_attempts.testId, testId),
          inArray(test_attempts.status, GRADED_ATTEMPT_STATUSES),
        ),
      )
      .groupBy(attempt_questions.questionId);
  }

  /**
   * The SAMPLE `prompt` for each question: the frozen `attempt_questions.prompt` from the
   * most recently STARTED graded attempt that presented it (docs/05-API.md — "a sample for
   * identification, not the current live question text"). `DISTINCT ON` keeps the FIRST
   * row per `question_id` under the `ORDER BY` below, so the ordering IS the selection
   * rule, not just display order. `attempt_questions.id` is the tiebreak behind
   * `started_at` for the same reason `attempts-review-read.repository.ts` orders on it:
   * two attempts of the same test can share a `started_at` down to driver precision, and
   * an unbroken tie would make this endpoint answer differently across two reads of the
   * same data.
   */
  async findQuestionPromptSamples(testId: string): Promise<TestAnalyticsQuestionPromptRow[]> {
    return this.dbClient.db
      .selectDistinctOn([attempt_questions.questionId], {
        questionId: attempt_questions.questionId,
        prompt: attempt_questions.prompt,
      })
      .from(attempt_questions)
      .innerJoin(test_attempts, eq(test_attempts.id, attempt_questions.attemptId))
      .where(
        and(
          eq(test_attempts.testId, testId),
          inArray(test_attempts.status, GRADED_ATTEMPT_STATUSES),
        ),
      )
      .orderBy(
        attempt_questions.questionId,
        desc(test_attempts.startedAt),
        desc(attempt_questions.id),
      );
  }
}
