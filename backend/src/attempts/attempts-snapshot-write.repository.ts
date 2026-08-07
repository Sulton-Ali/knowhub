import { Inject, Injectable } from '@nestjs/common';

import type { MatchMode } from '@knowhub/contracts';

import type { DbClient } from '../db/client';
import { DRIZZLE } from '../db/db.constants';
import {
  attempt_question_answer_keys,
  attempt_question_options,
} from '../db/schema/attempts.schema';

/**
 * WRITE-ONLY store for the frozen snapshot's secret columns (ADR-007 / AGENTS.md hard
 * rule 3). No method here returns a row — a file that can only write cannot leak. T4
 * freezes `attempt_question_options.isCorrect` and `attempt_question_answer_keys.answerNorm`
 * from here, at attempt start, and nowhere else: never from `attempts.repository.ts`
 * (safe reads — structurally cannot see these columns) and never from
 * `attempts-grading.repository.ts` (secret READS, scoped to grading and post-submit
 * review only — its own header says a caller reaches it only after submit, not at start).
 *
 * This is the third file the file split needs. Without it, T4's only allow-listed
 * neighbour to write the secret columns from is the grading-read file — reusing that
 * either breaks its "never from attempt start" contract, or the cheaper way out,
 * allow-listing `attempts.repository.ts` too, which would blanket-exempt the safe reads
 * right back into the exact HAZARD the assessment-module extraction (see
 * `assessment-attempt-safe.repository.ts`) removed. Kept deliberately tiny — no reads, no
 * business logic, no eligibility/sampling/shuffling decisions — so the write path itself
 * cannot become the leak.
 */

export type InsertAttemptQuestionOptionRow = {
  attemptQuestionId: string;
  optionId: string;
  sortOrder: number;
  text: string;
  isCorrect: boolean;
};

export type InsertAttemptQuestionAnswerKeyRow = {
  attemptQuestionId: string;
  matchMode: MatchMode;
  answerNorm: string;
};

@Injectable()
export class AttemptsSnapshotWriteRepository {
  constructor(@Inject(DRIZZLE) private readonly dbClient: DbClient) {}

  async insertAttemptQuestionOptions(rows: InsertAttemptQuestionOptionRow[]): Promise<void> {
    if (rows.length === 0) {
      return;
    }
    await this.dbClient.db.insert(attempt_question_options).values(rows);
  }

  async insertAttemptQuestionAnswerKeys(rows: InsertAttemptQuestionAnswerKeyRow[]): Promise<void> {
    if (rows.length === 0) {
      return;
    }
    await this.dbClient.db.insert(attempt_question_answer_keys).values(rows);
  }
}
