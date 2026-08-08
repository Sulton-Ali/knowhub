import { Inject, Injectable } from '@nestjs/common';

import type { MatchMode } from '@knowhub/contracts';

import type { DbExecutor } from '../audit/audit.repository';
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
 * `insertAttemptQuestionAnswerKeys` also carries `answerText` (docs/04-DATA-MODEL.md § 6
 * — `short_answer_keys.answer_text`) through the freeze, alongside `answerNorm`. It is not
 * a marking secret, but for a short-answer question it is still the entire correct-answer
 * content, so it gets the same write-only treatment as everything else here. The frozen
 * prompt (`attempt_questions.prompt`) is NOT written from this file — it is not a secret
 * column, and `attempt_questions` itself is written by whichever repository T4 adds for
 * the non-secret half of the snapshot (see the transaction note below), not by this one.
 *
 * This is the third file the file split needs. Without it, T4's only allow-listed
 * neighbour to write the secret columns from is the grading-read file — reusing that
 * either breaks its "never from attempt start" contract, or the cheaper way out,
 * allow-listing `attempts.repository.ts` too, which would blanket-exempt the safe reads
 * right back into the exact HAZARD the assessment-module extraction (see
 * `assessment-attempt-safe.repository.ts`) removed. Kept deliberately tiny — no reads, no
 * business logic, no eligibility/sampling/shuffling decisions — so the write path itself
 * cannot become the leak.
 *
 * Both methods take an optional `executor` (house pattern —
 * `backend/src/users/users-roles.repository.ts`, `backend/src/audit/audit.repository.ts`),
 * defaulting to the plain (non-transactional) client. Attempt start writes
 * `test_attempts` + `attempt_questions` + these two frozen tables in ONE transaction — a
 * partial freeze is exactly the state `AttemptSnapshotIncompleteError` exists to catch —
 * and that transaction spans repositories this file does not own (the non-secret
 * `test_attempts`/`attempt_questions` writes belong to whatever repository T4 adds for
 * them). A repository-owned `this.dbClient.db.transaction(...)` (the pattern
 * `AssessmentRepository.insertQuestionWithNested` uses) only works when every write in
 * the transaction is a method on that same class, which is not the case here — so the
 * caller (T4's service) must own the transaction and pass its `tx` down to every
 * repository it writes through, this one included.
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
  /** Display text, copied verbatim alongside answerNorm — see attempts.schema.ts. */
  answerText: string;
};

@Injectable()
export class AttemptsSnapshotWriteRepository {
  constructor(@Inject(DRIZZLE) private readonly dbClient: DbClient) {}

  async insertAttemptQuestionOptions(
    rows: InsertAttemptQuestionOptionRow[],
    executor: DbExecutor = this.dbClient.db,
  ): Promise<void> {
    if (rows.length === 0) {
      return;
    }
    await executor.insert(attempt_question_options).values(rows);
  }

  async insertAttemptQuestionAnswerKeys(
    rows: InsertAttemptQuestionAnswerKeyRow[],
    executor: DbExecutor = this.dbClient.db,
  ): Promise<void> {
    if (rows.length === 0) {
      return;
    }
    await executor.insert(attempt_question_answer_keys).values(rows);
  }
}
