import { Injectable } from '@nestjs/common';

import {
  ErrorCode,
  attemptResumeResponseSchema,
  type AttemptQuestion,
  type AttemptResumeResponse,
} from '@knowhub/contracts';

import { throwAttemptsDomainError } from './attempts-domain.error';
import { AttemptsRepository, type AttemptSafeQuestionRow } from './attempts.repository';

/**
 * `GET /attempts/{attemptId}` (docs/05-API.md § Assessment — taking a test) — resume after
 * refresh or device switch. Phase 5's Done-when bar is that this returns the IDENTICAL
 * paper every time, including against the very first `POST /tests/{testId}/attempts`
 * response: this service reads ONLY the frozen snapshot
 * (`AttemptsRepository.findAttemptPaper` / `.findRecordedAnswers`), never the live question
 * tables, and both of those reads are already deterministically ordered for exactly this
 * reason — see their own headers in `attempts.repository.ts`. Only `serverTime` is allowed
 * to differ between calls (docs/05-API.md: "for the client to compute clock skew"), which is
 * why it is the one field this service computes fresh instead of reading back.
 *
 * Ownership: `attempt.userId !== userId` (including "no such attempt at all") maps to the
 * SAME `NOT_FOUND` as `attempts-answers.service.ts` uses, for the same reason — a caller
 * must not learn "this attempt does not exist" apart from "this attempt exists but is not
 * yours" (task brief).
 *
 * Deliberately does NOT gate on `attempt.status`: an attempt already `submitted` (or, once
 * a later task builds the states, `expired`/`abandoned`) may still be resumed — the response
 * shape here never carries a correctness flag, an answer key or any grading result regardless of
 * status (`attemptResumeResponseSchema` is `strictObject` all the way down and simply has no
 * field for any of them), so there is no secret to protect by refusing the read, and a
 * student reloading the page right after submitting still needs to see what they answered.
 */
@Injectable()
export class AttemptsResumeService {
  constructor(private readonly repository: AttemptsRepository) {}

  async resumeAttempt(userId: string, attemptId: string): Promise<AttemptResumeResponse> {
    // Fresh only for `serverTime` — every other field below comes from the frozen snapshot
    // or the attempt row itself, never recomputed.
    const now = new Date();

    const attempt = await this.repository.findAttemptById(attemptId);
    if (!attempt || attempt.userId !== userId) {
      throwAttemptsDomainError(ErrorCode.NOT_FOUND);
    }

    const [paper, recordedAnswers] = await Promise.all([
      this.repository.findAttemptPaper(attemptId),
      this.repository.findRecordedAnswers(attemptId),
    ]);

    const response: AttemptResumeResponse = {
      attemptId: attempt.id,
      testId: attempt.testId,
      attemptNo: attempt.attemptNo,
      startedAt: attempt.startedAt.toISOString(),
      deadlineAt: attempt.deadlineAt ? attempt.deadlineAt.toISOString() : null,
      serverTime: now.toISOString(),
      pointsPossible: attempt.pointsPossible,
      questions: paper.map(toAttemptQuestion),
      answers: recordedAnswers.map((row) => ({
        attemptQuestionId: row.attemptQuestionId,
        selectedOptionIds: row.selectedOptionIds,
        textAnswer: row.textAnswer,
      })),
    };

    return attemptResumeResponseSchema.parse(response);
  }
}

/** `options` is absent for `short_answer` — never an empty array standing in for it, same
 * rule `attempts-start.service.ts` follows for the `201` response (docs/05-API.md). */
function toAttemptQuestion(question: AttemptSafeQuestionRow): AttemptQuestion {
  const base = {
    attemptQuestionId: question.id,
    type: question.questionType,
    sortOrder: question.sortOrder,
    pointsPossible: question.pointsPossible,
    prompt: question.prompt,
    translationFallback: question.translationFallback,
  };
  return question.questionType === 'short_answer'
    ? base
    : {
        ...base,
        options: question.options.map((option) => ({ id: option.optionId, text: option.text })),
      };
}
