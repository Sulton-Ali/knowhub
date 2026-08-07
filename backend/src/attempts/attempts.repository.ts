import { Inject, Injectable } from '@nestjs/common';
import { asc, eq, inArray } from 'drizzle-orm';

import type { QuestionType } from '@knowhub/contracts';

import type { DbClient } from '../db/client';
import { DRIZZLE } from '../db/db.constants';
import { questions } from '../db/schema/assessment.schema';
import {
  attempt_question_answer_keys,
  attempt_question_options,
  attempt_questions,
} from '../db/schema/attempts.schema';
import { AttemptSnapshotIncompleteError } from './attempts-domain.error';

/**
 * Attempt-safe reads only (ADR-007 / AGENTS.md hard rule 3): every query in this file is
 * an explicit column projection, and none of them selects the option correctness flag or
 * the short-answer key. This file is deliberately NOT on the `scripts/guards.sh` secret
 * column allow-list — the answer-secrecy grep guard must be free to fire on it. Reads
 * that legitimately need those columns live in `attempts-grading.repository.ts` instead,
 * which is on the allow-list and used only by the grading transaction.
 *
 * `AssessmentRepository.findQuestionsForAttemptByIds` (backend/src/assessment) is the
 * sibling read for the LIVE question bank, used when an attempt is started to build the
 * frozen snapshot. This repository reads the frozen snapshot itself
 * (`attempt_questions` / `attempt_question_options` / `attempt_question_answer_keys`),
 * used by resume and by answer validation.
 */

const CHOICE_QUESTION_TYPES: ReadonlySet<QuestionType> = new Set([
  'single_choice',
  'multi_choice',
  'true_false',
]);

export type AttemptSafeOptionRow = {
  id: string;
  attemptQuestionId: string;
  optionId: string;
  sortOrder: number;
  text: string;
};

export type AttemptSafeQuestionRow = {
  id: string;
  attemptId: string;
  questionId: string;
  questionType: QuestionType;
  sortOrder: number;
  pointsPossible: number;
  /** Present (non-empty) for choice/true_false questions; empty for short_answer. */
  options: AttemptSafeOptionRow[];
};

@Injectable()
export class AttemptsRepository {
  constructor(@Inject(DRIZZLE) private readonly dbClient: DbClient) {}

  /**
   * The frozen paper for one attempt, in sort order — what attempt start, resume and
   * answer validation all read from. Throws `AttemptSnapshotIncompleteError` if a
   * choice/true_false question has zero frozen option rows, or a short_answer question
   * has zero frozen key rows: a snapshot write that missed a question type must surface
   * as an error here, never as a silent zero at grading time.
   */
  async findAttemptPaper(attemptId: string): Promise<AttemptSafeQuestionRow[]> {
    const questionRows = await this.dbClient.db
      .select({
        id: attempt_questions.id,
        attemptId: attempt_questions.attemptId,
        questionId: attempt_questions.questionId,
        sortOrder: attempt_questions.sortOrder,
        pointsPossible: attempt_questions.pointsPossible,
        questionType: questions.type,
      })
      .from(attempt_questions)
      .innerJoin(questions, eq(attempt_questions.questionId, questions.id))
      .where(eq(attempt_questions.attemptId, attemptId))
      .orderBy(asc(attempt_questions.sortOrder));

    const attemptQuestionIds = questionRows.map((row) => row.id);

    const optionRows =
      attemptQuestionIds.length === 0
        ? []
        : await this.dbClient.db
            .select({
              id: attempt_question_options.id,
              attemptQuestionId: attempt_question_options.attemptQuestionId,
              optionId: attempt_question_options.optionId,
              sortOrder: attempt_question_options.sortOrder,
              text: attempt_question_options.text,
            })
            .from(attempt_question_options)
            .where(inArray(attempt_question_options.attemptQuestionId, attemptQuestionIds))
            .orderBy(asc(attempt_question_options.sortOrder));

    // Existence-only projection: confirms a key row was frozen for this attempt_question
    // without reading the key value itself, which belongs only to the grading read.
    const answerKeyRows =
      attemptQuestionIds.length === 0
        ? []
        : await this.dbClient.db
            .select({ attemptQuestionId: attempt_question_answer_keys.attemptQuestionId })
            .from(attempt_question_answer_keys)
            .where(inArray(attempt_question_answer_keys.attemptQuestionId, attemptQuestionIds));

    const optionsByAttemptQuestion = new Map<string, AttemptSafeOptionRow[]>();
    for (const row of optionRows) {
      const list = optionsByAttemptQuestion.get(row.attemptQuestionId) ?? [];
      list.push(row);
      optionsByAttemptQuestion.set(row.attemptQuestionId, list);
    }

    const answerKeyExists = new Set(answerKeyRows.map((row) => row.attemptQuestionId));

    return questionRows.map((row) => {
      const questionType = row.questionType as QuestionType;
      const options = optionsByAttemptQuestion.get(row.id) ?? [];

      if (CHOICE_QUESTION_TYPES.has(questionType) && options.length === 0) {
        throw new AttemptSnapshotIncompleteError(row.id, questionType);
      }
      if (questionType === 'short_answer' && !answerKeyExists.has(row.id)) {
        throw new AttemptSnapshotIncompleteError(row.id, questionType);
      }

      return {
        id: row.id,
        attemptId: row.attemptId,
        questionId: row.questionId,
        questionType,
        sortOrder: row.sortOrder,
        pointsPossible: row.pointsPossible,
        options,
      };
    });
  }

  /**
   * The valid option id set frozen for one attempt_question — what an answer write (T5)
   * checks a submitted `selectedOptionIds` entry against. `selected_option_ids` is a
   * `uuid[]` with no FK (docs/04-DATA-MODEL.md § 7), so this is the only way to catch an
   * id that was never shown for this question.
   */
  async findAttemptQuestionOptionIds(attemptQuestionId: string): Promise<string[]> {
    const rows = await this.dbClient.db
      .select({ optionId: attempt_question_options.optionId })
      .from(attempt_question_options)
      .where(eq(attempt_question_options.attemptQuestionId, attemptQuestionId))
      .orderBy(asc(attempt_question_options.sortOrder));
    return rows.map((row) => row.optionId);
  }
}
