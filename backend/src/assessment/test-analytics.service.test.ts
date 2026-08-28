import { describe, expect, it, vi } from 'vitest';

import { ErrorCode } from '@knowhub/contracts';

import { TestAnalyticsService } from './test-analytics.service';
import type { TestRow } from './assessment.repository';
import type {
  TestAnalyticsQuestionCountsRow,
  TestAnalyticsQuestionPromptRow,
  TestAnalyticsTotalsRow,
} from './test-analytics.repository';

/**
 * T11 — `TestAnalyticsService.getAnalytics`, stubbed against both repositories it
 * depends on. Pins the aggregation math (rounding, null-vs-zero, the timesAnswered
 * denominator) and the hardest-first ordering, none of which an integration test alone
 * can isolate from real Postgres's own arithmetic — a bug in `round2` or in the ordering
 * comparator could silently agree with Postgres on simple fixtures and only diverge on an
 * edge case a hand-picked unit input can force.
 */

const TEST_ID = '00000000-0000-4000-8000-000000000001';
const OWNER = 'teacher-1';
const OTHER_TEACHER = 'teacher-2';

const testRow = (overrides: Partial<TestRow> = {}): TestRow =>
  ({
    id: TEST_ID,
    authorId: OWNER,
    // Only `authorId` is read by the service — every other field is irrelevant to
    // ownership, so the cast below stands in for the rest of `TestRow`.
    ...overrides,
  }) as TestRow;

function buildService(params: {
  test?: TestRow | undefined;
  totals?: TestAnalyticsTotalsRow;
  counts?: TestAnalyticsQuestionCountsRow[];
  prompts?: TestAnalyticsQuestionPromptRow[];
}) {
  const assessmentRepository = {
    findTestById: vi.fn().mockResolvedValue('test' in params ? params.test : testRow()),
  };
  const analyticsRepository = {
    findTotals: vi
      .fn()
      .mockResolvedValue(
        params.totals ?? { attemptsGraded: 0, attemptsPassed: 0, averageScorePercentRaw: null },
      ),
    findQuestionCounts: vi.fn().mockResolvedValue(params.counts ?? []),
    findQuestionPromptSamples: vi.fn().mockResolvedValue(params.prompts ?? []),
  };
  const service = new TestAnalyticsService(
    assessmentRepository as never,
    analyticsRepository as never,
  );
  return { service, assessmentRepository, analyticsRepository };
}

describe('TestAnalyticsService.getAnalytics', () => {
  it('throws NOT_FOUND when the test does not exist', async () => {
    const { service } = buildService({ test: undefined });
    await expect(service.getAnalytics(OWNER, TEST_ID)).rejects.toMatchObject({
      code: ErrorCode.NOT_FOUND,
    });
  });

  it('throws NOT_OWNER for a test owned by another teacher — never 404', async () => {
    const { service } = buildService({ test: testRow({ authorId: OTHER_TEACHER }) });
    await expect(service.getAnalytics(OWNER, TEST_ID)).rejects.toMatchObject({
      code: ErrorCode.NOT_OWNER,
    });
  });

  it('returns null rates, not zeros, when there are no graded attempts', async () => {
    const { service } = buildService({
      totals: { attemptsGraded: 0, attemptsPassed: 0, averageScorePercentRaw: null },
    });
    const result = await service.getAnalytics(OWNER, TEST_ID);
    expect(result).toEqual({
      testId: TEST_ID,
      attemptsGraded: 0,
      attemptsPassed: 0,
      passRatePercent: null,
      averageScorePercent: null,
      questions: [],
    });
  });

  it('rounds a fractional pass rate and a fractional average score to 2dp, once', async () => {
    const { service } = buildService({
      totals: { attemptsGraded: 42, attemptsPassed: 30, averageScorePercentRaw: 68.187 },
    });
    const result = await service.getAnalytics(OWNER, TEST_ID);
    // 30 / 42 * 100 = 71.428571... -> 71.43, matching docs/05-API.md's worked example.
    expect(result.passRatePercent).toBe(71.43);
    expect(result.averageScorePercent).toBe(68.19);
  });

  it('divides correctRatePercent by timesAnswered, not timesPresented', async () => {
    const { service } = buildService({
      totals: { attemptsGraded: 42, attemptsPassed: 30, averageScorePercentRaw: 68.2 },
      counts: [
        {
          questionId: '00000000-0000-4000-8000-000000000010',
          timesPresented: 42,
          timesAnswered: 40,
          timesCorrect: 25,
        },
      ],
      prompts: [{ questionId: '00000000-0000-4000-8000-000000000010', prompt: 'Q1' }],
    });
    const result = await service.getAnalytics(OWNER, TEST_ID);
    // 25 / 40 * 100 = 62.5, NOT 25 / 42 * 100 (= 59.52...).
    expect(result.questions).toEqual([
      {
        questionId: '00000000-0000-4000-8000-000000000010',
        prompt: 'Q1',
        timesPresented: 42,
        timesAnswered: 40,
        timesCorrect: 25,
        correctRatePercent: 62.5,
      },
    ]);
  });

  it('gives a never-answered question a null rate, not a divide-by-zero 0', async () => {
    const { service } = buildService({
      totals: { attemptsGraded: 5, attemptsPassed: 2, averageScorePercentRaw: 40 },
      counts: [
        {
          questionId: '00000000-0000-4000-8000-000000000020',
          timesPresented: 5,
          timesAnswered: 0,
          timesCorrect: 0,
        },
      ],
      prompts: [{ questionId: '00000000-0000-4000-8000-000000000020', prompt: 'Q2' }],
    });
    const result = await service.getAnalytics(OWNER, TEST_ID);
    expect(result.questions[0]).toMatchObject({ timesAnswered: 0, correctRatePercent: null });
  });

  it('orders hardest first: correctRatePercent ascending, null last, questionId tiebreak', async () => {
    const questionA = '00000000-0000-4000-8000-0000000000a0'; // 10% — hardest
    const questionB = '00000000-0000-4000-8000-0000000000b0'; // never answered — null, last
    const questionC = '00000000-0000-4000-8000-0000000000c0'; // 50%, tie with D on rate
    const questionD = '00000000-0000-4000-8000-0000000000d0'; // 50%, tie with C — questionId breaks it

    const { service } = buildService({
      totals: { attemptsGraded: 10, attemptsPassed: 5, averageScorePercentRaw: 50 },
      counts: [
        { questionId: questionC, timesPresented: 10, timesAnswered: 10, timesCorrect: 5 },
        { questionId: questionB, timesPresented: 10, timesAnswered: 0, timesCorrect: 0 },
        { questionId: questionD, timesPresented: 10, timesAnswered: 10, timesCorrect: 5 },
        { questionId: questionA, timesPresented: 10, timesAnswered: 10, timesCorrect: 1 },
      ],
      prompts: [questionA, questionB, questionC, questionD].map((questionId) => ({
        questionId,
        prompt: `prompt-${questionId}`,
      })),
    });

    const result = await service.getAnalytics(OWNER, TEST_ID);
    expect(result.questions.map((q) => q.questionId)).toEqual([
      questionA, // 10%
      questionC, // 50%, ties with D, C < D lexicographically
      questionD, // 50%
      questionB, // null, last regardless of rate
    ]);
  });

  it('throws when a question in the counts has no matching prompt sample', async () => {
    const { service } = buildService({
      totals: { attemptsGraded: 1, attemptsPassed: 1, averageScorePercentRaw: 100 },
      counts: [
        {
          questionId: '00000000-0000-4000-8000-000000000030',
          timesPresented: 1,
          timesAnswered: 1,
          timesCorrect: 1,
        },
      ],
      prompts: [], // no matching sample — the invariant `findQuestionCounts` and
      // `findQuestionPromptSamples` share a population is broken here on purpose
    });
    await expect(service.getAnalytics(OWNER, TEST_ID)).rejects.toThrow(/no prompt sample found/);
  });
});
