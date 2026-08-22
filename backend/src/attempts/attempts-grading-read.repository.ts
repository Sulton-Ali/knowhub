import { Injectable } from '@nestjs/common';
import { asc, eq, inArray } from 'drizzle-orm';

import type { QuestionType } from '@knowhub/contracts';

import type { DbExecutor } from '../audit/audit.repository';
import { questions } from '../db/schema/assessment.schema';
import {
  attempt_answers,
  attempt_question_answer_keys,
  attempt_question_options,
  attempt_questions,
} from '../db/schema/attempts.schema';
import { assertSnapshotComplete } from './attempts-snapshot-invariant';

/**
 * T6-E2's grading READ path — the SAFE reads the grading TRANSACTION needs, once the
 * attempt row is locked (`AttemptsGradingWriteRepository.lockAttemptForGrading`): the
 * frozen paper's shape and the student's own recorded answers. Every method here takes an
 * `executor` with NO default, same reasoning as `attempts-grading-write.repository.ts`
 * right next to it: a read that runs on a different pooled connection from the row lock
 * is not protected by it.
 *
 * This file holds NO protected column (owner ruling, 2026-08-22 — see
 * `attempts-grading.repository.ts`'s header for the sibling that does). It never selects
 * the frozen option-correctness flag, and never reads anything from the frozen
 * short-answer-key table beyond an existence-only projection of `attemptQuestionId`
 * (confirms a key row was frozen, never reads its stored value or match mode). This file
 * deliberately names none of the six answer-secrecy tokens `scripts/guards.sh` greps for,
 * anywhere — not even in prose — so it stays off every allow-list there and that grep
 * watches it in full.
 *
 * The correct-option-id set `attempt-marking.ts`'s pure `markOptionBasedAnswer` needs
 * comes from `AttemptsGradingRepository#findCorrectOptionIds` instead — that file is
 * already on the secret-column allow-list because it legitimately extracts the frozen
 * answer key, so the ONE genuinely secret read this grading loop needs lives there, not
 * here. `AttemptsGradingService` calls both repositories, on the SAME executor, and
 * merges their results — see its own header for why.
 */

export type GradingPaperQuestionRow = {
  attemptQuestionId: string;
  questionType: QuestionType;
  /** `attempt_questions.points_possible` — PER-QUESTION, never the paper's total. */
  pointsPossible: number;
};

export type GradingAnswerRow = {
  attemptQuestionId: string;
  selectedOptionIds: string[];
  textAnswer: string | null;
};

@Injectable()
export class AttemptsGradingReadRepository {
  /**
   * The frozen paper for one attempt, in sort order — question type and per-question
   * points, nothing secret. Throws `AttemptSnapshotIncompleteError` (shared with
   * `attempts.repository.ts#findAttemptPaper` and `attempts-grading.repository.ts` via
   * `assertSnapshotComplete`) if a choice/true_false question has zero frozen option
   * rows, or a short_answer question has zero frozen key rows — a snapshot write that
   * missed a question type must surface as a hard error here, never as a silent gap the
   * caller discovers only when `findCorrectOptionIds` comes back empty for it.
   *
   * The existence checks below read the frozen option table and the frozen
   * short-answer-key table, but ONLY for row existence — `attemptQuestionId` alone from
   * each, never the match mode, the key's stored value, or which option is correct.
   * Naming a protected table is not itself a secret-column read; `scripts/guards.sh`'s
   * grep fires on the six answer-secrecy tokens, not on a table name alone.
   */
  async findGradingPaper(
    executor: DbExecutor,
    attemptId: string,
  ): Promise<GradingPaperQuestionRow[]> {
    const questionRows = await executor
      .select({
        id: attempt_questions.id,
        pointsPossible: attempt_questions.pointsPossible,
        questionType: questions.type,
      })
      .from(attempt_questions)
      .innerJoin(questions, eq(attempt_questions.questionId, questions.id))
      .where(eq(attempt_questions.attemptId, attemptId))
      .orderBy(asc(attempt_questions.sortOrder));

    const attemptQuestionIds = questionRows.map((row) => row.id);
    if (attemptQuestionIds.length === 0) {
      return [];
    }

    // Existence-only projection — confirms an option row was frozen for this
    // attempt_question WITHOUT reading which one is correct.
    const optionRows = await executor
      .select({ attemptQuestionId: attempt_question_options.attemptQuestionId })
      .from(attempt_question_options)
      .where(inArray(attempt_question_options.attemptQuestionId, attemptQuestionIds));

    // Existence-only projection — confirms a key row was frozen for this
    // attempt_question WITHOUT reading the key value itself, same pattern as
    // `attempts.repository.ts#findAttemptPaper`.
    const answerKeyRows = await executor
      .select({ attemptQuestionId: attempt_question_answer_keys.attemptQuestionId })
      .from(attempt_question_answer_keys)
      .where(inArray(attempt_question_answer_keys.attemptQuestionId, attemptQuestionIds));

    const optionRowExistsFor = new Set(optionRows.map((row) => row.attemptQuestionId));
    const answerKeyExistsFor = new Set(answerKeyRows.map((row) => row.attemptQuestionId));

    return questionRows.map((row) => {
      const questionType = row.questionType as QuestionType;
      assertSnapshotComplete(
        row.id,
        questionType,
        optionRowExistsFor.has(row.id),
        answerKeyExistsFor.has(row.id),
      );

      return {
        attemptQuestionId: row.id,
        questionType,
        pointsPossible: row.pointsPossible,
      };
    });
  }

  /**
   * The student's own recorded answers for one attempt — never secret (ADR-007 protects
   * the CORRECT answer, not the student's own submission). Unanswered questions have no
   * row here at all (docs/04-DATA-MODEL.md § 7, "Unanswered questions get no
   * `attempt_answers` row") — the caller derives "unanswered" from a paper question with
   * no matching entry in this list, not from a row with empty fields.
   */
  async findRecordedAnswers(executor: DbExecutor, attemptId: string): Promise<GradingAnswerRow[]> {
    return executor
      .select({
        attemptQuestionId: attempt_answers.attemptQuestionId,
        selectedOptionIds: attempt_answers.selectedOptionIds,
        textAnswer: attempt_answers.textAnswer,
      })
      .from(attempt_answers)
      .where(eq(attempt_answers.attemptId, attemptId));
  }
}
