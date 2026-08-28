import { Injectable } from '@nestjs/common';

import {
  ErrorCode,
  type TestAnalyticsQuestionItem,
  type TestAnalyticsResponse,
} from '@knowhub/contracts';

import { assertTestOwner, throwAssessmentDomainError } from './assessment-domain.error';
import { AssessmentRepository } from './assessment.repository';
import {
  TestAnalyticsRepository,
  type TestAnalyticsQuestionCountsRow,
} from './test-analytics.repository';

/**
 * T11 — `GET /tests/{testId}/analytics` (docs/05-API.md § Assessment — authoring).
 *
 * Ownership uses the plain authoring rule (`404` missing, `403 NOT_OWNER` wrong owner) —
 * NOT the attempts existence-opaque carve-out, which is scoped to attempts specifically
 * (owner ruling, 2026-08-09). A test is teacher-owned content like any other.
 *
 * Every rate here is computed, never stored (AGENTS.md hard rule 7) — `passRatePercent`
 * and `averageScorePercent` are `null`, not `0`, when their denominator is zero, and
 * `correctRatePercent` is `null` when a question was never answered by anyone.
 */
@Injectable()
export class TestAnalyticsService {
  constructor(
    private readonly assessmentRepository: AssessmentRepository,
    private readonly analyticsRepository: TestAnalyticsRepository,
  ) {}

  async getAnalytics(userId: string, testId: string): Promise<TestAnalyticsResponse> {
    const test = await this.assessmentRepository.findTestById(testId);
    if (test === undefined) {
      throwAssessmentDomainError(ErrorCode.NOT_FOUND);
    }
    assertTestOwner(test.authorId, userId);

    const [totals, counts, prompts] = await Promise.all([
      this.analyticsRepository.findTotals(testId),
      this.analyticsRepository.findQuestionCounts(testId),
      this.analyticsRepository.findQuestionPromptSamples(testId),
    ]);

    const promptByQuestion = new Map(prompts.map((row) => [row.questionId, row.prompt]));

    const questions = counts
      .map((row) => buildQuestionItem(row, lookupPrompt(promptByQuestion, row.questionId)))
      .sort(compareHardestFirst);

    return {
      testId,
      attemptsGraded: totals.attemptsGraded,
      attemptsPassed: totals.attemptsPassed,
      passRatePercent:
        totals.attemptsGraded === 0
          ? null
          : round2((totals.attemptsPassed / totals.attemptsGraded) * 100),
      averageScorePercent:
        totals.averageScorePercentRaw === null ? null : round2(totals.averageScorePercentRaw),
      questions,
    };
  }
}

/**
 * `findQuestionCounts` and `findQuestionPromptSamples` share the exact same
 * `test_attempts.test_id` + graded-status filter, joined through the same
 * `attempt_questions` rows, so every `questionId` the counts query returns is guaranteed
 * to have a matching prompt sample. A miss means that guarantee broke, not that the
 * question legitimately has no sample — loud, not a silently blank `prompt`.
 */
function lookupPrompt(promptByQuestion: Map<string, string>, questionId: string): string {
  const prompt = promptByQuestion.get(questionId);
  if (prompt === undefined) {
    throw new Error(`test analytics: no prompt sample found for question ${questionId}`);
  }
  return prompt;
}

function round2(value: number): number {
  return Math.round(value * 100) / 100;
}

function buildQuestionItem(
  row: TestAnalyticsQuestionCountsRow,
  prompt: string,
): TestAnalyticsQuestionItem {
  return {
    questionId: row.questionId,
    prompt,
    timesPresented: row.timesPresented,
    timesAnswered: row.timesAnswered,
    timesCorrect: row.timesCorrect,
    correctRatePercent:
      row.timesAnswered === 0 ? null : round2((row.timesCorrect / row.timesAnswered) * 100),
  };
}

/** Hardest first: `correctRatePercent` ascending, `null` rows last, `questionId` as a
 * stable tiebreak (docs/05-API.md). */
function compareHardestFirst(a: TestAnalyticsQuestionItem, b: TestAnalyticsQuestionItem): number {
  if (a.correctRatePercent === null && b.correctRatePercent !== null) {
    return 1;
  }
  if (a.correctRatePercent !== null && b.correctRatePercent === null) {
    return -1;
  }
  if (a.correctRatePercent !== null && b.correctRatePercent !== null) {
    const diff = a.correctRatePercent - b.correctRatePercent;
    if (diff !== 0) {
      return diff;
    }
  }
  return a.questionId < b.questionId ? -1 : a.questionId > b.questionId ? 1 : 0;
}
