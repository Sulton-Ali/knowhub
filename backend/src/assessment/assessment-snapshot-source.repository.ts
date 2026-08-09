import { Inject, Injectable } from '@nestjs/common';
import { inArray } from 'drizzle-orm';

import type { MatchMode } from '@knowhub/contracts';

import type { DbClient } from '../db/client';
import { DRIZZLE } from '../db/db.constants';
import { question_options, short_answer_keys } from '../db/schema/assessment.schema';

/**
 * The ONLY read of the LIVE `is_correct` / `answer_norm` / `answer_text` columns anywhere
 * (ADR-007 / AGENTS.md hard rule 3) — hence this file, and only this file among the
 * attempt-start read path, is on the `scripts/guards.sh` secret-column allow-list.
 * `AssessmentAttemptSafeRepository` (this module) and `AttemptsRepository` (attempts
 * module) are both structurally blind to these columns by design; freezing the paper at
 * attempt start (T4) still needs the real values to copy them into
 * `attempt_question_options.is_correct` / `attempt_question_answer_keys.answer_norm` /
 * `.answer_text`, so this file exists to feed exactly that freeze and nothing else.
 *
 * Deliberately tiny: two read methods, no joins beyond a plain `inArray` filter, no
 * business logic, no eligibility/sampling/shuffling decision. A caller passes in the live
 * option ids / question ids it already resolved via `AssessmentAttemptSafeRepository`;
 * this file only answers "what is the secret value for these ids", the same narrow
 * contract `attempts-snapshot-write.repository.ts` (write-only) uses on the other side of
 * the freeze. Only the attempts module's start service may inject this — export it from
 * `AssessmentModule` for that caller alone, never widen its reach.
 */

export type SnapshotSourceOptionCorrectness = {
  id: string;
  isCorrect: boolean;
};

export type SnapshotSourceShortAnswerKey = {
  questionId: string;
  matchMode: MatchMode;
  answerNorm: string;
  answerText: string;
};

@Injectable()
export class AssessmentSnapshotSourceRepository {
  constructor(@Inject(DRIZZLE) private readonly dbClient: DbClient) {}

  async findOptionCorrectness(optionIds: string[]): Promise<SnapshotSourceOptionCorrectness[]> {
    if (optionIds.length === 0) {
      return [];
    }
    return this.dbClient.db
      .select({ id: question_options.id, isCorrect: question_options.isCorrect })
      .from(question_options)
      .where(inArray(question_options.id, optionIds));
  }

  /** May return more than one row per question — a question can carry several accepted keys. */
  async findShortAnswerKeys(questionIds: string[]): Promise<SnapshotSourceShortAnswerKey[]> {
    if (questionIds.length === 0) {
      return [];
    }
    const rows = await this.dbClient.db
      .select({
        questionId: short_answer_keys.questionId,
        matchMode: short_answer_keys.matchMode,
        answerNorm: short_answer_keys.answerNorm,
        answerText: short_answer_keys.answerText,
      })
      .from(short_answer_keys)
      .where(inArray(short_answer_keys.questionId, questionIds));
    return rows.map((row) => ({ ...row, matchMode: row.matchMode as MatchMode }));
  }
}
