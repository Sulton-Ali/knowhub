import { Inject, Injectable } from '@nestjs/common';

import type { DbClient } from '../db/client';
import { DRIZZLE } from '../db/db.constants';
import { attempt_answers } from '../db/schema/attempts.schema';

/**
 * Write-only for `attempt_answers` — the answer-upsert half of T5 (`PUT
 * /attempts/{attemptId}/answers/{attemptQuestionId}`, docs/05-API.md § Assessment — taking
 * a test). No secret column lives on `attempt_answers` (the correctness flag and
 * `points_awarded` are `NULL` until grading and this file never sets either), so it needs
 * no place on the `scripts/guards.sh` allow-list and is a plain, ungated repository like
 * `attempts-start.repository.ts`'s non-secret half.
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

export type UpsertAnswerRow = {
  attemptId: string;
  attemptQuestionId: string;
  selectedOptionIds: string[];
  textAnswer: string | null;
  answeredAt: Date;
};

@Injectable()
export class AttemptsAnswersRepository {
  constructor(@Inject(DRIZZLE) private readonly dbClient: DbClient) {}

  async upsertAnswer(input: UpsertAnswerRow): Promise<void> {
    await this.dbClient.db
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
