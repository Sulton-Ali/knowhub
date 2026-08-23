import { randomUUID } from 'node:crypto';
import path from 'node:path';

import type { ConfigService } from '@nestjs/config';
import { and, eq, sql } from 'drizzle-orm';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { ErrorCode } from '@knowhub/contracts';

import type { Env } from '../config/env.schema';
import { closeDbClient, createDbClient, type DbClient } from '../db/client';
import { seedDatabase } from '../db/seed';
import { tests } from '../db/schema/assessment.schema';
import { test_attempts } from '../db/schema/attempts.schema';
import { point_events } from '../db/schema/scoring.schema';
import {
  isContainerRuntimeAvailable,
  startInfraTestContainers,
  type StartedInfraTestContainers,
} from '../testing/infra-containers';
import { AttemptsGradingReadRepository } from './attempts-grading-read.repository';
import { AttemptsGradingWriteRepository } from './attempts-grading-write.repository';
import { AttemptsGradingRepository } from './attempts-grading.repository';
import { AttemptsGradingService } from './attempts-grading.service';
import { AttemptsMarkingService } from './attempts-marking.service';
import { AttemptsReviewReadRepository } from './attempts-review-read.repository';
import { AttemptsShortAnswerMarkingRepository } from './attempts-short-answer-marking.repository';
import { AttemptsSubmitService } from './attempts-submit.service';
import {
  insertUser,
  seedGradingFixture,
  seedQuestionExplanation,
  type GradingFixtureQuestionSpec,
} from './attempts-test-fixtures';

/** Answers only the one key `gradeAttempt` reads; throws on any other. */
function graceConfig(graceSeconds: number): ConfigService<Env, true> {
  return {
    get(key: string) {
      if (key !== 'ATTEMPT_SUBMIT_GRACE_SECONDS') {
        throw new Error(`graceConfig: unexpected config key ${key}`);
      }
      return graceSeconds;
    },
  } as unknown as ConfigService<Env, true>;
}

const DEFAULT_GRACE_SECONDS = 10;

/**
 * T7-A — `AttemptsSubmitService.submit` against real Postgres: the submit-precedence table,
 * the response body, and the reveal gate over `review[]`.
 *
 * The reveal gate is the part that carries answer-secrecy weight (AGENTS.md hard rule 3 /
 * ADR-007), so every one of its three settings is exercised here, including the
 * `after_test_closes` + `available_to IS NULL` case docs/05-API.md calls out by name as the
 * one that must NOT reveal.
 */
describe('AttemptsSubmitService.submit (Testcontainers)', () => {
  let infra: StartedInfraTestContainers | undefined;
  let dockerAvailable = false;
  let client: DbClient | undefined;
  let service: AttemptsSubmitService | undefined;

  beforeAll(async () => {
    dockerAvailable = await isContainerRuntimeAvailable();
    if (!dockerAvailable) {
      return;
    }

    infra = await startInfraTestContainers();
    client = createDbClient(infra.env.DATABASE_URL);
    await migrate(client.db, { migrationsFolder: path.join(__dirname, '../../drizzle') });
    await seedDatabase(client);

    service = buildService(client, DEFAULT_GRACE_SECONDS);
  }, 180_000);

  afterAll(async () => {
    if (client) {
      await closeDbClient(client);
    }
    await infra?.stop();
  });

  function buildService(dbClient: DbClient, graceSeconds: number): AttemptsSubmitService {
    const gradingRepository = new AttemptsGradingRepository(dbClient);
    return new AttemptsSubmitService(
      new AttemptsGradingService(
        dbClient,
        new AttemptsGradingWriteRepository(),
        new AttemptsGradingReadRepository(),
        gradingRepository,
        new AttemptsMarkingService(new AttemptsShortAnswerMarkingRepository()),
        graceConfig(graceSeconds),
      ),
      new AttemptsReviewReadRepository(dbClient),
      gradingRepository,
    );
  }

  function ready(): { db: DbClient['db']; dbClient: DbClient; svc: AttemptsSubmitService } {
    if (!client || !service) {
      throw new Error('fixture not ready — a test ran without checking dockerAvailable first');
    }
    return { db: client.db, dbClient: client, svc: service };
  }

  /** `deadline_after_start` forbids a deadline before the attempt's own start, so the start
   * moves with it — the same constraint the grading timing tests respect. */
  async function setDeadline(
    db: DbClient['db'],
    attemptId: string,
    deadlineAt: Date | null,
  ): Promise<void> {
    await db
      .update(test_attempts)
      .set({
        deadlineAt,
        ...(deadlineAt !== null
          ? { startedAt: new Date(deadlineAt.getTime() - 60 * 60 * 1000) }
          : {}),
      })
      .where(eq(test_attempts.id, attemptId));
  }

  async function setReveal(
    db: DbClient['db'],
    testId: string,
    revealAnswers: 'never' | 'after_submit' | 'after_test_closes',
    availableTo: Date | null = null,
  ): Promise<void> {
    await db.update(tests).set({ revealAnswers, availableTo }).where(eq(tests.id, testId));
  }

  const MIXED_PAPER: GradingFixtureQuestionSpec[] = [
    {
      type: 'single_choice',
      pointsPossible: 10,
      options: [true, false],
      answer: { selectedOptionIndexes: [0] }, // correct -> 10
      sortOrder: 0,
    },
    {
      type: 'short_answer',
      pointsPossible: 5,
      matchMode: 'exact',
      // Three DISTINCT values on purpose: the marking key is normalised ('parij'), the
      // readable key is not ('Parij'), and the student typed a third form. Returning the
      // normalised marking key where the readable one belongs is therefore visible in the
      // assertion, which it would not be if the fixture left the two columns equal.
      keyValue: 'parij',
      keyText: 'Parij',
      answer: { textAnswer: 'PARIJ' }, // normalises to 'parij' -> match -> 5
      sortOrder: 1,
    },
    {
      type: 'single_choice',
      pointsPossible: 5,
      options: [true, false],
      // No `answer` at all — the unanswered case.
      sortOrder: 2,
    },
  ];

  it('row 5: an on-time submit grades and returns the full body, with review covering answered, short-answer and unanswered questions', async (context) => {
    if (!dockerAvailable) {
      context.skip();
      return;
    }
    const { db, dbClient, svc } = ready();

    const fixture = await seedGradingFixture(dbClient, {
      suffix: 'submit-row5',
      passScorePercent: '50.00',
      pointsReward: 12,
      questions: MIXED_PAPER,
    });
    await setReveal(db, fixture.testId, 'after_submit');
    await seedQuestionExplanation(dbClient, {
      attemptQuestionId: fixture.questions[0]!.attemptQuestionId,
      locale: 'uz',
      explanation: 'chunki shunday',
    });

    const result = await svc.submit(fixture.studentId, fixture.attemptId);
    expect(result.outcome).toBe('graded');
    if (result.outcome !== 'graded') {
      throw new Error('unreachable');
    }

    // 15 of 20 -> 75.00, stored as numeric(5,2) and surfaced as a NUMBER by the contract.
    expect(result.body).toMatchObject({
      attemptId: fixture.attemptId,
      status: 'submitted',
      scorePercent: 75,
      pointsAwarded: 15,
      pointsPossible: 20,
      passed: true,
      pointsEarned: 12,
    });
    // Phase 6 fields stay absent, not null (the contract makes them optional).
    expect(result.body.certificateCode).toBeUndefined();
    expect(result.body.newBadges).toBeUndefined();

    expect(result.body.review).toHaveLength(3);
    const [choice, shortAnswer, unanswered] = result.body.review;

    expect(choice).toMatchObject({
      attemptQuestionId: fixture.questions[0]!.attemptQuestionId,
      // The FROZEN `attempt_questions.prompt`, never a live read of the authoring
      // translation table — `seedQuestionExplanation` above wrote a live row for this exact
      // question with deliberately distinct text ('live prompt — a review must never show
      // this'), so a review that read the live table instead of the frozen one would show
      // that text here, not this one (review round 1, MAJOR 1).
      prompt: 'grading fixture submit-row5 question 0',
      yourAnswer: [fixture.questions[0]!.optionIds[0]],
      correctAnswer: [fixture.questions[0]!.optionIds[0]],
      isCorrect: true,
      pointsAwarded: 10,
      explanation: 'chunki shunday',
    });

    // The READABLE key, never the normalised marking one — the student typed 'PARIJ', the
    // marking key is 'parij' and the teacher's answer is 'Parij'. Showing the marking form
    // would display a mangled version of the teacher's answer as if it were the answer
    // (docs/04-DATA-MODEL.md § 6).
    expect(shortAnswer).toMatchObject({
      prompt: 'grading fixture submit-row5 question 1',
      yourAnswer: ['PARIJ'],
      correctAnswer: ['Parij'],
      isCorrect: true,
      pointsAwarded: 5,
    });

    // Never answered: no `attempt_answers` row exists, so this comes from the paper alone.
    expect(unanswered).toMatchObject({
      prompt: 'grading fixture submit-row5 question 2',
      yourAnswer: [],
      isCorrect: false,
      pointsAwarded: 0,
    });
  });

  it("a multi_choice question's review shows every correct option, not just the first (review round 1, MAJOR 3)", async (context) => {
    if (!dockerAvailable) {
      context.skip();
      return;
    }
    const { db, dbClient, svc } = ready();

    // `MIXED_PAPER` is two `single_choice` plus one `short_answer` — never a `multi_choice`
    // question, so a `correctAnswer` truncated to its first entry would still pass every
    // other test in this file. A separate, purpose-built fixture is the only way to put a
    // multi-correct question on the review path at all.
    const fixture = await seedGradingFixture(dbClient, {
      suffix: 'submit-multi-choice',
      passScorePercent: '50.00',
      pointsReward: 4,
      questions: [
        {
          type: 'multi_choice',
          pointsPossible: 10,
          options: [true, true, false],
          answer: { selectedOptionIndexes: [0, 1] },
          sortOrder: 0,
        },
      ],
    });
    await setReveal(db, fixture.testId, 'after_submit');

    const result = await svc.submit(fixture.studentId, fixture.attemptId);
    if (result.outcome !== 'graded') {
      throw new Error('unreachable');
    }

    // `findReviewCorrectAnswers` issues no `ORDER BY` over the frozen options, so the two
    // correct ids can come back in either order — only membership and count are pinned.
    expect(result.body.review[0]?.correctAnswer).toHaveLength(2);
    expect(result.body.review[0]?.correctAnswer).toEqual(
      expect.arrayContaining([
        fixture.questions[0]!.optionIds[0],
        fixture.questions[0]!.optionIds[1],
      ]),
    );
  });

  it('row 2: a replay returns the same body, reports the ORIGINAL pointsEarned, and awards nothing more', async (context) => {
    if (!dockerAvailable) {
      context.skip();
      return;
    }
    const { db, dbClient, svc } = ready();

    const fixture = await seedGradingFixture(dbClient, {
      suffix: 'submit-replay',
      passScorePercent: '50.00',
      pointsReward: 9,
      questions: MIXED_PAPER,
    });
    await setReveal(db, fixture.testId, 'after_submit');

    const first = await svc.submit(fixture.studentId, fixture.attemptId);
    const second = await svc.submit(fixture.studentId, fixture.attemptId);

    expect(second).toEqual(first);
    if (second.outcome !== 'graded') {
      throw new Error('unreachable');
    }
    // The load-bearing assertion: `gradeAttempt` awards nothing on the replay, so a
    // `pointsEarned` taken from the grading call would be 0 here instead of 9 —
    // `findAwardedPoints` has to read the ORIGINAL award back off the ledger. Its three
    // filters (`userId`, `sourceType`, `sourceId`) are pinned with decoy rows in "an
    // attempt whose questions were all left unanswered" below instead of here: THIS
    // attempt earns a real award, so a decoy planted alongside it would compete with that
    // real row in the same unordered, un-LIMITed query once a filter is dropped — review
    // round 2 ran exactly that setup nine times and got 8 kills, 1 survivor. The unanswered
    // attempt earns nothing, so no real row is there to race.
    expect(second.body.pointsEarned).toBe(9);

    const ledger = await db
      .select({ id: point_events.id })
      .from(point_events)
      .where(
        and(
          eq(point_events.sourceId, fixture.attemptId),
          eq(point_events.userId, fixture.studentId),
        ),
      );
    expect(ledger).toHaveLength(1);
  });

  it('row 4: a submit past the deadline and grace reports deadline_passed, and the attempt is graded into expired', async (context) => {
    if (!dockerAvailable) {
      context.skip();
      return;
    }
    const { db, dbClient, svc } = ready();

    const fixture = await seedGradingFixture(dbClient, {
      suffix: 'submit-late',
      passScorePercent: '50.00',
      pointsReward: 4,
      questions: MIXED_PAPER,
    });
    await setDeadline(db, fixture.attemptId, new Date(Date.now() - 60_000));

    expect(await svc.submit(fixture.studentId, fixture.attemptId)).toEqual({
      outcome: 'deadline_passed',
    });

    // Graded, not zeroed — an expired attempt still carries its score
    // (docs/04-DATA-MODEL.md § 7); the 410 withholds it from the BODY, that is all.
    const [row] = await db
      .select({
        status: test_attempts.status,
        scorePercent: test_attempts.scorePercent,
        submittedAt: test_attempts.submittedAt,
      })
      .from(test_attempts)
      .where(eq(test_attempts.id, fixture.attemptId));
    expect(row?.status).toBe('expired');
    expect(row?.scorePercent).toBe('75.00');
    // A late submit is still a submit (docs/04-DATA-MODEL.md § 7, owner ruling 2026-08-21).
    expect(row?.submittedAt).toBeInstanceOf(Date);
  });

  it('row 3: an already-expired attempt reports deadline_passed and is never re-graded', async (context) => {
    if (!dockerAvailable) {
      context.skip();
      return;
    }
    const { db, dbClient, svc } = ready();

    const fixture = await seedGradingFixture(dbClient, {
      suffix: 'submit-already-expired',
      passScorePercent: '50.00',
      pointsReward: 4,
      status: 'expired',
      questions: MIXED_PAPER,
    });

    expect(await svc.submit(fixture.studentId, fixture.attemptId)).toEqual({
      outcome: 'deadline_passed',
    });

    // The seeded 0.00 survives — re-grading would have overwritten it with 75.00, which
    // `score_percent` immutability forbids outright.
    const [row] = await db
      .select({ scorePercent: test_attempts.scorePercent })
      .from(test_attempts)
      .where(eq(test_attempts.id, fixture.attemptId));
    expect(row?.scorePercent).toBe('0.00');
  });

  it("row 1: another student's attempt is NOT_FOUND, never a 403 and never a score", async (context) => {
    if (!dockerAvailable) {
      context.skip();
      return;
    }
    const { dbClient, svc } = ready();

    const fixture = await seedGradingFixture(dbClient, {
      suffix: 'submit-wrong-owner',
      passScorePercent: '50.00',
      pointsReward: 4,
      questions: MIXED_PAPER,
    });

    await expect(svc.submit('someone-else', fixture.attemptId)).rejects.toMatchObject({
      code: ErrorCode.NOT_FOUND,
    });
  });

  it("reveal_answers 'never': the student's own result is returned, the answer key is not", async (context) => {
    if (!dockerAvailable) {
      context.skip();
      return;
    }
    const { db, dbClient, svc } = ready();

    const fixture = await seedGradingFixture(dbClient, {
      suffix: 'submit-reveal-never',
      passScorePercent: '50.00',
      pointsReward: 4,
      questions: MIXED_PAPER,
    });
    await setReveal(db, fixture.testId, 'never');
    await seedQuestionExplanation(dbClient, {
      attemptQuestionId: fixture.questions[0]!.attemptQuestionId,
      locale: 'uz',
      explanation: 'leaked?',
    });

    const result = await svc.submit(fixture.studentId, fixture.attemptId);
    if (result.outcome !== 'graded') {
      throw new Error('unreachable');
    }

    for (const item of result.body.review) {
      expect(item.correctAnswer).toBeUndefined();
      expect(item.explanation).toBeUndefined();
    }
    // The gate covers correctAnswer/explanation ONLY — these are the student's own result
    // and are returned under all three settings, `never` included (docs/05-API.md).
    expect(result.body.review[0]).toMatchObject({ isCorrect: true, pointsAwarded: 10 });
    expect(result.body.scorePercent).toBe(75);
  });

  it("reveal_answers 'after_test_closes' with available_to NULL never reveals — a test that never closes never reveals", async (context) => {
    if (!dockerAvailable) {
      context.skip();
      return;
    }
    const { db, dbClient, svc } = ready();

    const fixture = await seedGradingFixture(dbClient, {
      suffix: 'submit-reveal-null-close',
      passScorePercent: '50.00',
      pointsReward: 4,
      questions: MIXED_PAPER,
    });
    await setReveal(db, fixture.testId, 'after_test_closes', null);

    const result = await svc.submit(fixture.studentId, fixture.attemptId);
    if (result.outcome !== 'graded') {
      throw new Error('unreachable');
    }
    // `now > null` is TRUE in JavaScript, so a missing null guard reveals every such test
    // immediately — the exact silent early leak docs/05-API.md rules against.
    for (const item of result.body.review) {
      expect(item.correctAnswer).toBeUndefined();
    }
  });

  it("reveal_answers 'after_test_closes' reveals once available_to has passed, and not before", async (context) => {
    if (!dockerAvailable) {
      context.skip();
      return;
    }
    const { db, dbClient, svc } = ready();

    const open = await seedGradingFixture(dbClient, {
      suffix: 'submit-reveal-open',
      passScorePercent: '50.00',
      pointsReward: 4,
      questions: MIXED_PAPER,
    });
    await setReveal(db, open.testId, 'after_test_closes', new Date(Date.now() + 60 * 60 * 1000));

    const closed = await seedGradingFixture(dbClient, {
      suffix: 'submit-reveal-closed',
      passScorePercent: '50.00',
      pointsReward: 4,
      questions: MIXED_PAPER,
    });
    await setReveal(db, closed.testId, 'after_test_closes', new Date(Date.now() - 60 * 60 * 1000));

    const openResult = await svc.submit(open.studentId, open.attemptId);
    const closedResult = await svc.submit(closed.studentId, closed.attemptId);
    if (openResult.outcome !== 'graded' || closedResult.outcome !== 'graded') {
      throw new Error('unreachable');
    }

    expect(openResult.body.review[0]?.correctAnswer).toBeUndefined();
    expect(closedResult.body.review[0]?.correctAnswer).toEqual([closed.questions[0]!.optionIds[0]]);
  });

  it('an explanation in a locale the attempt was not taken in is not shown', async (context) => {
    if (!dockerAvailable) {
      context.skip();
      return;
    }
    const { db, dbClient, svc } = ready();

    const fixture = await seedGradingFixture(dbClient, {
      suffix: 'submit-explanation-locale',
      passScorePercent: '50.00',
      pointsReward: 4,
      questions: MIXED_PAPER,
    });
    await setReveal(db, fixture.testId, 'after_submit');
    // The attempt's frozen locale is 'uz'; this explanation is Russian.
    await seedQuestionExplanation(dbClient, {
      attemptQuestionId: fixture.questions[0]!.attemptQuestionId,
      locale: 'ru',
      explanation: 'ru-only explanation',
    });

    const result = await svc.submit(fixture.studentId, fixture.attemptId);
    if (result.outcome !== 'graded') {
      throw new Error('unreachable');
    }
    expect(result.body.review[0]?.explanation).toBeUndefined();
    // The gate is open, so the correct answer IS there — this test isolates locale, not
    // the gate.
    expect(result.body.review[0]?.correctAnswer).toBeDefined();
  });

  it('review is ordered by the frozen paper sort order, not by insertion or by id', async (context) => {
    if (!dockerAvailable) {
      context.skip();
      return;
    }
    const { db, dbClient, svc } = ready();

    // Seeded in reverse sort order on purpose: a `findReviewPaper` that lost its ORDER BY
    // would come back in physical order, which is insertion order here.
    const fixture = await seedGradingFixture(dbClient, {
      suffix: 'submit-order',
      passScorePercent: '50.00',
      pointsReward: 4,
      questions: [
        { type: 'single_choice', pointsPossible: 5, options: [true, false], sortOrder: 2 },
        { type: 'single_choice', pointsPossible: 5, options: [true, false], sortOrder: 1 },
        { type: 'single_choice', pointsPossible: 5, options: [true, false], sortOrder: 0 },
      ],
    });
    await setReveal(db, fixture.testId, 'never');

    const result = await svc.submit(fixture.studentId, fixture.attemptId);
    if (result.outcome !== 'graded') {
      throw new Error('unreachable');
    }
    expect(result.body.review.map((item) => item.attemptQuestionId)).toEqual([
      fixture.questions[2]!.attemptQuestionId,
      fixture.questions[1]!.attemptQuestionId,
      fixture.questions[0]!.attemptQuestionId,
    ]);
  });

  it('an attempt whose questions were all left unanswered scores 0 and still lists every question', async (context) => {
    if (!dockerAvailable) {
      context.skip();
      return;
    }
    const { db, dbClient, svc } = ready();

    const fixture = await seedGradingFixture(dbClient, {
      suffix: 'submit-none-answered',
      passScorePercent: '50.00',
      pointsReward: 4,
      questions: [
        { type: 'single_choice', pointsPossible: 5, options: [true, false], sortOrder: 0 },
        { type: 'single_choice', pointsPossible: 5, options: [true, false], sortOrder: 1 },
      ],
    });
    await setReveal(db, fixture.testId, 'never');

    // Decoys for `findAwardedPoints`'s three filters (review round 2, MAJOR 1 and MAJOR 2).
    // This attempt fails and earns NOTHING, so — unlike "row 2: a replay" above — there is
    // no real award row for a decoy to race: under each single-filter mutation below,
    // exactly one of these three matches and the query has nothing else it could
    // unpredictably return instead, which is what makes the pin deterministic rather than
    // dependent on Postgres's unspecified row order.
    const decoyOtherAttemptId = randomUUID();
    const decoyUser = await insertUser(
      dbClient,
      'attempts-submit-none-answered-decoy-user',
      'attempts-submit-none-answered-decoy-user@example.com',
    );
    await db.insert(point_events).values([
      // Same student, a DIFFERENT source — pins the `sourceId` filter.
      {
        userId: fixture.studentId,
        sourceType: 'test_attempt',
        sourceId: decoyOtherAttemptId,
        points: 111,
      },
      // A DIFFERENT student, the SAME source (this attempt) — pins the `userId` filter.
      { userId: decoyUser, sourceType: 'test_attempt', sourceId: fixture.attemptId, points: 222 },
      // Same student, the SAME source, a DIFFERENT source type — pins the `sourceType`
      // filter against the other point-award kinds Phase 6 will start writing.
      { userId: fixture.studentId, sourceType: 'badge', sourceId: fixture.attemptId, points: 333 },
    ]);

    const result = await svc.submit(fixture.studentId, fixture.attemptId);
    if (result.outcome !== 'graded') {
      throw new Error('unreachable');
    }
    expect(result.body).toMatchObject({ scorePercent: 0, pointsAwarded: 0, passed: false });
    expect(result.body.review).toHaveLength(2);
    // A fail awards nothing (docs/04-DATA-MODEL.md § 7) — none of the three decoys above,
    // including the one sharing this attempt's own id, is a `test_attempt` award for this
    // student.
    expect(result.body.pointsEarned).toBe(0);

    const ledger = await db.execute<{ count: string }>(
      sql`SELECT count(*)::text AS count FROM point_events
          WHERE user_id = ${fixture.studentId}
            AND source_type = 'test_attempt'
            AND source_id = ${fixture.attemptId}::uuid`,
    );
    expect(ledger.rows[0]?.count).toBe('0');
  });
});
