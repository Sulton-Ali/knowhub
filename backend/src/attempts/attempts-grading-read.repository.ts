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
 * T6-E2's grading READ path — the three reads the grading TRANSACTION needs, once the
 * attempt row is locked (`AttemptsGradingWriteRepository.lockAttemptForGrading`). Every
 * method here takes an `executor` with NO default, same reasoning as
 * `attempts-grading-write.repository.ts` right next to it: a read that runs on a
 * different pooled connection from the row lock is not protected by it, and the frozen
 * paper / recorded answers / correct-option-id set this file returns must reflect
 * exactly the state the lock is holding steady, not an earlier or later snapshot read on
 * a different connection.
 *
 * **NOT `attempts-grading.repository.ts`.** That file is the ANSWER KEY read — the
 * short-answer match value and mode — used by the post-submit review read. It also does
 * not take an executor, which is exactly why it cannot serve this transaction: a read
 * outside the grading transaction is not the read the lock is protecting. This file never
 * selects the short-answer key's stored value, and never calls anything that does —
 * short-answer matching stays entirely inside `AttemptsShortAnswerMarkingRepository`
 * (docs/04-DATA-MODEL.md § 7: "the answer key never has to enter the Node process at
 * all"). `findGradingPaper` below reads the frozen short-answer-key TABLE only far enough
 * to confirm a key row EXISTS for a `short_answer` question (an existence-only projection
 * of `attemptQuestionId`, the same pattern `attempts.repository.ts#findAttemptPaper`
 * already uses) — never the key's stored value.
 *
 * `findGradingPaper` DOES read the frozen option-correctness flag — the correct-option-id
 * set `attempt-marking.ts`'s pure `markOptionBasedAnswer` needs as plain JS data (unlike
 * short-answer matching, this comparison is NOT SQL-only; ADR-007 permits it in Node
 * during grading, same as `attempts-grading.repository.ts` already does for the identical
 * column). That is a genuine grading-only secret read, so it is not a mistake that it
 * trips `scripts/guards.sh`'s answer-secrecy grep — this file is deliberately kept OFF
 * every allow-list there rather than widened onto one, per this task's own scope
 * instructions, so the grep still watches this file's OTHER reads. See this change's PR
 * report for why that leaves the grep guard failing on this one file (one hit, in
 * `findGradingPaper`'s option query below), and why that is flagged rather than silently
 * resolved by editing `scripts/guards.sh` (out of this task's file scope).
 */

export type GradingPaperQuestionRow = {
  attemptQuestionId: string;
  questionType: QuestionType;
  /** `attempt_questions.points_possible` — PER-QUESTION, never the paper's total. */
  pointsPossible: number;
  /** The frozen correct option id set. Empty for `short_answer`. */
  correctOptionIds: string[];
};

export type GradingAnswerRow = {
  attemptQuestionId: string;
  selectedOptionIds: string[];
  textAnswer: string | null;
};

@Injectable()
export class AttemptsGradingReadRepository {
  /**
   * The frozen paper for one attempt, in sort order, with the correct-option-id set
   * resolved per question. Throws `AttemptSnapshotIncompleteError` (shared with
   * `attempts.repository.ts#findAttemptPaper` and `attempts-grading.repository.ts` via
   * `assertSnapshotComplete`) if a choice/true_false question has zero frozen option
   * rows, or a short_answer question has zero frozen key rows — a snapshot write that
   * missed a question type must surface as a hard error here, never as a silent
   * `correctOptionIds: []` that grades the question against an empty correct set.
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

    const optionRows = await executor
      .select({
        attemptQuestionId: attempt_question_options.attemptQuestionId,
        optionId: attempt_question_options.optionId,
        correct: attempt_question_options.isCorrect,
      })
      .from(attempt_question_options)
      .where(inArray(attempt_question_options.attemptQuestionId, attemptQuestionIds));

    // Existence-only projection — confirms a key row was frozen for this
    // attempt_question WITHOUT reading the key value itself, same pattern as
    // `attempts.repository.ts#findAttemptPaper`.
    const answerKeyRows = await executor
      .select({ attemptQuestionId: attempt_question_answer_keys.attemptQuestionId })
      .from(attempt_question_answer_keys)
      .where(inArray(attempt_question_answer_keys.attemptQuestionId, attemptQuestionIds));

    const correctOptionsByAttemptQuestion = new Map<string, string[]>();
    const optionRowExistsFor = new Set<string>();
    for (const row of optionRows) {
      optionRowExistsFor.add(row.attemptQuestionId);
      if (!row.correct) {
        continue;
      }
      const list = correctOptionsByAttemptQuestion.get(row.attemptQuestionId) ?? [];
      list.push(row.optionId);
      correctOptionsByAttemptQuestion.set(row.attemptQuestionId, list);
    }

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
        correctOptionIds: correctOptionsByAttemptQuestion.get(row.id) ?? [],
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
