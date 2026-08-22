import path from 'node:path';

import { eq } from 'drizzle-orm';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { ErrorCode } from '@knowhub/contracts';

import type { DbExecutor } from '../audit/audit.repository';
import { closeDbClient, createDbClient, type DbClient } from '../db/client';
import { seedDatabase } from '../db/seed';
import { attempt_answers, test_attempts } from '../db/schema/attempts.schema';
import { point_events } from '../db/schema/scoring.schema';
import {
  isContainerRuntimeAvailable,
  startInfraTestContainers,
  type StartedInfraTestContainers,
} from '../testing/infra-containers';
import { AttemptsGradingReadRepository } from './attempts-grading-read.repository';
import {
  AttemptsGradingWriteRepository,
  type GradingAttemptLockRow,
} from './attempts-grading-write.repository';
import { AttemptsGradingRepository } from './attempts-grading.repository';
import {
  AttemptsGradingService,
  GradingCorrectOptionsMissingError,
  type GradeAttemptParams,
} from './attempts-grading.service';
import { AttemptsMarkingService } from './attempts-marking.service';
import { AttemptsShortAnswerMarkingRepository } from './attempts-short-answer-marking.repository';
import { seedGradingFixture, type GradingFixtureQuestionSpec } from './attempts-test-fixtures';

/**
 * MAJOR A (review round 1): a genuine two-connection lock-pin. Subclasses the REAL write
 * repository and overrides only `lockAttemptForGrading` to pause, via an externally
 * controlled gate, AFTER the real `FOR UPDATE` query has already resolved — so whichever
 * executor the SERVICE happens to pass through (`tx`, correctly, or `this.dbClient.db`
 * under the MAJOR A mutation) is exactly what gets locked, and the pause genuinely holds
 * the surrounding `db.transaction()` callback open for as long as `tx` is really what was
 * used. This is deliberately NOT a delay inside the test's own code with no repository
 * involved — the whole point is to observe whether the ROW LOCK survives the pause, which
 * only a real Postgres connection can tell us.
 */
class LockHoldingWriteRepository extends AttemptsGradingWriteRepository {
  private lockedFlag = false;
  private releaseGate: () => void = () => {};
  private readonly gate = new Promise<void>((resolve) => {
    this.releaseGate = resolve;
  });

  hasAcquiredLock(): boolean {
    return this.lockedFlag;
  }

  release(): void {
    this.releaseGate();
  }

  override async lockAttemptForGrading(
    executor: DbExecutor,
    attemptId: string,
  ): Promise<GradingAttemptLockRow | undefined> {
    const result = await super.lockAttemptForGrading(executor, attemptId);
    this.lockedFlag = true;
    await this.gate;
    return result;
  }
}

async function waitUntil(
  predicate: () => boolean,
  timeoutMs = 5000,
  intervalMs = 10,
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!predicate()) {
    if (Date.now() > deadline) {
      throw new Error('waitUntil: condition never became true within the timeout');
    }
    await new Promise((resolve) => setTimeout(resolve, intervalMs));
  }
}

/**
 * T6-E2 — `AttemptsGradingService.gradeAttempt` end to end, against real Postgres: the
 * lock, the in_progress re-check, the read of the frozen paper/answers, the per-question
 * marking loop, the `attempt_answers` write, the `test_attempts` totals, and the
 * `point_events` award, all as ONE transaction. The two branches this service cannot
 * reach through real Postgres (`GradingAnswerRowVanishedError`, `GradingFinaliseRaceError`)
 * are pinned separately in `attempts-grading.service.test.ts` (stubbed, unit-level) — see
 * that file's header for why a live test here would only appear to cover them.
 */
describe('AttemptsGradingService.gradeAttempt (Testcontainers)', () => {
  let infra: StartedInfraTestContainers | undefined;
  let dockerAvailable = false;
  let client: DbClient | undefined;
  let service: AttemptsGradingService | undefined;

  beforeAll(async () => {
    dockerAvailable = await isContainerRuntimeAvailable();
    if (!dockerAvailable) {
      return;
    }

    infra = await startInfraTestContainers();
    client = createDbClient(infra.env.DATABASE_URL);
    await migrate(client.db, { migrationsFolder: path.join(__dirname, '../../drizzle') });
    await seedDatabase(client);

    const shortAnswerRepository = new AttemptsShortAnswerMarkingRepository();
    service = new AttemptsGradingService(
      client,
      new AttemptsGradingWriteRepository(),
      new AttemptsGradingReadRepository(),
      new AttemptsGradingRepository(client),
      new AttemptsMarkingService(shortAnswerRepository),
    );
  }, 180_000);

  afterAll(async () => {
    if (client) {
      await closeDbClient(client);
    }
    await infra?.stop();
  });

  function ready(): { db: DbClient['db']; dbClient: DbClient; svc: AttemptsGradingService } {
    if (!client || !service) {
      throw new Error('fixture not ready — a test ran without checking dockerAvailable first');
    }
    return { db: client.db, dbClient: client, svc: service };
  }

  function gradeParams(
    overrides: Partial<GradeAttemptParams> & { attemptId: string },
  ): GradeAttemptParams {
    return { owner: 'unchecked', status: 'submitted', markSubmitted: true, ...overrides };
  }

  it('happy path: grades a mixed paper, writes both marks, totals a numeric-division score, and ties the pass threshold exactly', async (context) => {
    if (!dockerAvailable) {
      context.skip();
      return;
    }
    const { db, dbClient, svc } = ready();

    // sum=13, possible=23 -> 13*100/23 = 56.521739... -> stored 56.52. Integer division
    // (1300/23 floored) would give 56, not 56.52 — this case tells the two apart. The pass
    // threshold is set to that exact stored value, so this also pins the `>=` tie rule.
    const questions: GradingFixtureQuestionSpec[] = [
      {
        type: 'single_choice',
        pointsPossible: 10,
        options: [true, false],
        answer: { selectedOptionIndexes: [0] }, // correct -> 10 pts
      },
      {
        type: 'true_false',
        pointsPossible: 10,
        options: [true, false],
        answer: { selectedOptionIndexes: [1] }, // wrong -> 0 pts
      },
      {
        type: 'short_answer',
        pointsPossible: 3,
        matchMode: 'exact',
        keyValue: 'parij',
        answer: { textAnswer: 'Parij' }, // normalised match -> 3 pts
      },
    ];

    const fixture = await seedGradingFixture(dbClient, {
      suffix: 'happy-path',
      passScorePercent: '56.52',
      pointsReward: 15,
      questions,
    });

    const result = await svc.gradeAttempt(
      gradeParams({ attemptId: fixture.attemptId, status: 'submitted', markSubmitted: true }),
    );

    expect(result).toEqual({
      outcome: 'graded',
      status: 'submitted',
      pointsAwarded: 13,
      scorePercent: '56.52',
      passed: true,
      pointsEarned: 15,
    });

    const answerRows = await db
      .select({
        attemptQuestionId: attempt_answers.attemptQuestionId,
        isCorrect: attempt_answers.isCorrect,
        pointsAwarded: attempt_answers.pointsAwarded,
      })
      .from(attempt_answers)
      .where(eq(attempt_answers.attemptId, fixture.attemptId));
    const byQuestion = new Map(answerRows.map((row) => [row.attemptQuestionId, row]));
    expect(answerRows).toHaveLength(3);
    expect(byQuestion.get(fixture.questions[0]!.attemptQuestionId)).toMatchObject({
      isCorrect: true,
      pointsAwarded: 10,
    });
    expect(byQuestion.get(fixture.questions[1]!.attemptQuestionId)).toMatchObject({
      isCorrect: false,
      pointsAwarded: 0,
    });
    expect(byQuestion.get(fixture.questions[2]!.attemptQuestionId)).toMatchObject({
      isCorrect: true,
      pointsAwarded: 3,
    });

    const [attemptRow] = await db
      .select({
        status: test_attempts.status,
        scorePercent: test_attempts.scorePercent,
        passed: test_attempts.passed,
        submittedAt: test_attempts.submittedAt,
        gradedAt: test_attempts.gradedAt,
      })
      .from(test_attempts)
      .where(eq(test_attempts.id, fixture.attemptId));
    expect(attemptRow?.status).toBe('submitted');
    expect(attemptRow?.scorePercent).toBe('56.52');
    expect(attemptRow?.passed).toBe(true);
    expect(attemptRow?.submittedAt).toBeInstanceOf(Date);
    expect(attemptRow?.gradedAt).toBeInstanceOf(Date);

    const ledger = await db
      .select({ points: point_events.points, sourceId: point_events.sourceId })
      .from(point_events)
      .where(eq(point_events.sourceId, fixture.attemptId));
    expect(ledger).toEqual([{ points: 15, sourceId: fixture.attemptId }]);
  });

  // MAJOR D (review round 1): multi_choice never went through the grading loop end to
  // end. Its partial-credit seam is `isCorrect: false` WITH `pointsAwarded > 0` — already
  // documented as the case that looks like a bug and is not (docs/04-DATA-MODEL.md § 7) —
  // and it already fooled a T6-E1 test once, whose fixture correlated `isCorrect` with
  // `pointsAwarded > 0` perfectly. Q2 below is chosen so the two do NOT correlate: a
  // `SET is_correct = (points_awarded > 0)`-style mutation must fail this test.
  it('multi_choice: full marks and partial credit both go through the grading loop, with isCorrect and pointsAwarded NOT correlated', async (context) => {
    if (!dockerAvailable) {
      context.skip();
      return;
    }
    const { db, dbClient, svc } = ready();

    const fixture = await seedGradingFixture(dbClient, {
      suffix: 'multi-choice',
      passScorePercent: '50.00',
      questions: [
        {
          // Exact match of the correct set {0,1} — full marks, isCorrect true.
          type: 'multi_choice',
          pointsPossible: 9,
          options: [true, true, false],
          answer: { selectedOptionIndexes: [0, 1] },
        },
        {
          // Every option selected: correctSelected=2, wrongSelected=1, greatestNet=1,
          // totalCorrect=2 -> floor(9*1/2) = 4 points, but NOT an exact-set match, so
          // isCorrect is false. isCorrect=false WITH pointsAwarded=4 (>0) — the
          // non-correlated pair a derive-one-from-the-other mutation cannot survive.
          type: 'multi_choice',
          pointsPossible: 9,
          options: [true, true, false],
          answer: { selectedOptionIndexes: [0, 1, 2] },
        },
      ],
    });

    const result = await svc.gradeAttempt(
      gradeParams({ attemptId: fixture.attemptId, status: 'submitted', markSubmitted: true }),
    );

    expect(result).toMatchObject({
      outcome: 'graded',
      pointsAwarded: 13,
      scorePercent: '72.22',
      passed: true,
    });

    const answerRows = await db
      .select({
        attemptQuestionId: attempt_answers.attemptQuestionId,
        isCorrect: attempt_answers.isCorrect,
        pointsAwarded: attempt_answers.pointsAwarded,
      })
      .from(attempt_answers)
      .where(eq(attempt_answers.attemptId, fixture.attemptId));
    const byQuestion = new Map(answerRows.map((row) => [row.attemptQuestionId, row]));

    expect(byQuestion.get(fixture.questions[0]!.attemptQuestionId)).toMatchObject({
      isCorrect: true,
      pointsAwarded: 9,
    });
    expect(byQuestion.get(fixture.questions[1]!.attemptQuestionId)).toMatchObject({
      isCorrect: false,
      pointsAwarded: 4,
    });
  });

  // Review round 2, item 3: a corrupted frozen snapshot — option ROWS exist for a
  // single_choice question, but NONE is marked correct (a teacher-authoring or
  // snapshot-freeze bug, never a client condition). `?? []` would let a student who
  // cleared their answer (selectedOptionIds: []) score isCorrect: true with FULL marks,
  // because 0 selected === 0 correct. Grading must fail loudly instead.
  it('a single_choice question with frozen options but none marked correct fails loudly instead of awarding full marks to a cleared answer', async (context) => {
    if (!dockerAvailable) {
      context.skip();
      return;
    }
    const { dbClient, svc } = ready();

    const fixture = await seedGradingFixture(dbClient, {
      suffix: 'corrupt-no-correct-option',
      questions: [
        {
          type: 'single_choice',
          pointsPossible: 5,
          // Two frozen options, NEITHER marked correct — the corrupt case.
          options: [false, false],
          // The student cleared their answer — an ordinary write for this type.
          answer: { selectedOptionIndexes: [] },
        },
      ],
    });

    await expect(
      svc.gradeAttempt(
        gradeParams({ attemptId: fixture.attemptId, status: 'submitted', markSubmitted: true }),
      ),
    ).rejects.toBeInstanceOf(GradingCorrectOptionsMissingError);
  });

  it('an attempt no longer in_progress at lock time is reported as already_finalised and nothing is written', async (context) => {
    if (!dockerAvailable) {
      context.skip();
      return;
    }
    const { db, dbClient, svc } = ready();

    const fixture = await seedGradingFixture(dbClient, {
      suffix: 'already-finalised',
      status: 'submitted',
      questions: [
        {
          type: 'single_choice',
          pointsPossible: 5,
          options: [true, false],
          answer: { selectedOptionIndexes: [0] },
        },
      ],
    });

    const result = await svc.gradeAttempt(
      gradeParams({ attemptId: fixture.attemptId, status: 'submitted', markSubmitted: true }),
    );

    expect(result).toEqual({ outcome: 'already_finalised', status: 'submitted' });

    // The seeded stub score survives untouched — nothing re-graded it.
    const [attemptRow] = await db
      .select({ scorePercent: test_attempts.scorePercent, gradedAt: test_attempts.gradedAt })
      .from(test_attempts)
      .where(eq(test_attempts.id, fixture.attemptId));
    expect(attemptRow?.scorePercent).toBe('0.00');
    expect(attemptRow?.gradedAt).toBeNull();

    // The already-recorded answer's marks were never written.
    const [answerRow] = await db
      .select({
        isCorrect: attempt_answers.isCorrect,
        pointsAwarded: attempt_answers.pointsAwarded,
      })
      .from(attempt_answers)
      .where(eq(attempt_answers.attemptId, fixture.attemptId));
    expect(answerRow).toEqual({ isCorrect: null, pointsAwarded: null });

    const ledger = await db
      .select({ id: point_events.id })
      .from(point_events)
      .where(eq(point_events.sourceId, fixture.attemptId));
    expect(ledger).toHaveLength(0);
  });

  // MAJOR A (review round 1): a mutation swapping the lock's executor from `tx` to
  // `this.dbClient.db` passed the whole suite before this test existed, because every
  // existing scenario calls gradeAttempt sequentially — the two calls never actually
  // overlap, so nothing distinguishes "serialised by the lock" from "never raced at all".
  // This test forces genuine, timed overlap across TWO real Postgres connections and
  // proves the second call BLOCKS until the first commits.
  it('MAJOR A: a second gradeAttempt call is genuinely BLOCKED by the row lock until the first commits, then sees already_finalised and awards nothing', async (context) => {
    if (!dockerAvailable) {
      context.skip();
      return;
    }
    const { dbClient, svc } = ready();

    const fixture = await seedGradingFixture(dbClient, {
      suffix: 'lock-pin',
      passScorePercent: '1.00',
      pointsReward: 7,
      questions: [
        {
          type: 'single_choice',
          pointsPossible: 5,
          options: [true, false],
          answer: { selectedOptionIndexes: [0] },
        },
      ],
    });

    const holdingWriteRepository = new LockHoldingWriteRepository();
    const winnerService = new AttemptsGradingService(
      dbClient,
      holdingWriteRepository,
      new AttemptsGradingReadRepository(),
      new AttemptsGradingRepository(dbClient),
      new AttemptsMarkingService(new AttemptsShortAnswerMarkingRepository()),
    );

    const winnerPromise = winnerService.gradeAttempt(
      gradeParams({ attemptId: fixture.attemptId, status: 'submitted', markSubmitted: true }),
    );

    // Wait for the winner's OWN lock query to actually resolve — not a fixed sleep — so
    // the test cannot race ahead of the winner ever reaching the lock at all.
    await waitUntil(() => holdingWriteRepository.hasAcquiredLock());

    let loserSettled = false;
    const loserPromise = svc
      .gradeAttempt(
        gradeParams({ attemptId: fixture.attemptId, status: 'submitted', markSubmitted: true }),
      )
      .then((result) => {
        loserSettled = true;
        return result;
      });

    // The winner is paused indefinitely (until `release()` below), holding whatever lock
    // its `lockAttemptForGrading` call actually took. 500ms is comfortably longer than a
    // one-question grade cycle against local Postgres (a handful of round trips, each
    // low single-digit milliseconds) — if the lock is genuinely held on `tx`, the loser
    // cannot possibly finish within this window. If MAJOR A's mutation is applied, the
    // loser is NOT blocked at all and finishes almost immediately, well inside it.
    await new Promise((resolve) => setTimeout(resolve, 500));
    expect(loserSettled).toBe(false);

    holdingWriteRepository.release();
    const [winnerResult, loserResult] = await Promise.all([winnerPromise, loserPromise]);

    expect(winnerResult).toMatchObject({ outcome: 'graded', pointsAwarded: 5 });
    expect(loserResult).toEqual({ outcome: 'already_finalised', status: 'submitted' });

    // The second grader awarded nothing — exactly one ledger row for this attempt.
    const ledger = await dbClient.db
      .select({ id: point_events.id })
      .from(point_events)
      .where(eq(point_events.sourceId, fixture.attemptId));
    expect(ledger).toHaveLength(1);
  });

  it('a fail awards no points at all', async (context) => {
    if (!dockerAvailable) {
      context.skip();
      return;
    }
    const { dbClient, svc } = ready();

    const fixture = await seedGradingFixture(dbClient, {
      suffix: 'fail',
      passScorePercent: '60.00',
      pointsReward: 20,
      questions: [
        {
          type: 'single_choice',
          pointsPossible: 10,
          options: [true, false],
          answer: { selectedOptionIndexes: [1] }, // wrong
        },
      ],
    });

    const result = await svc.gradeAttempt(
      gradeParams({ attemptId: fixture.attemptId, status: 'submitted', markSubmitted: true }),
    );

    expect(result).toEqual({
      outcome: 'graded',
      status: 'submitted',
      pointsAwarded: 0,
      scorePercent: '0.00',
      passed: false,
      pointsEarned: 0,
    });

    const ledger = await dbClient.db
      .select({ id: point_events.id })
      .from(point_events)
      .where(eq(point_events.sourceId, fixture.attemptId));
    expect(ledger).toHaveLength(0);
  });

  it('a replayed grade call awards nothing more — the second call sees already_finalised and point_events keeps exactly one row', async (context) => {
    if (!dockerAvailable) {
      context.skip();
      return;
    }
    const { dbClient, svc } = ready();

    const fixture = await seedGradingFixture(dbClient, {
      suffix: 'replay',
      passScorePercent: '50.00',
      pointsReward: 8,
      questions: [
        {
          type: 'single_choice',
          pointsPossible: 4,
          options: [true, false],
          answer: { selectedOptionIndexes: [0] },
        },
      ],
    });

    const params = gradeParams({
      attemptId: fixture.attemptId,
      status: 'submitted',
      markSubmitted: true,
    });
    const first = await svc.gradeAttempt(params);
    const second = await svc.gradeAttempt(params);

    expect(first).toMatchObject({ outcome: 'graded', passed: true, pointsEarned: 8 });
    expect(second).toEqual({ outcome: 'already_finalised', status: 'submitted' });

    const ledger = await dbClient.db
      .select({ id: point_events.id })
      .from(point_events)
      .where(eq(point_events.sourceId, fixture.attemptId));
    expect(ledger).toHaveLength(1);
  });

  it('an unanswered question gets no attempt_answers row and contributes 0 to the score', async (context) => {
    if (!dockerAvailable) {
      context.skip();
      return;
    }
    const { db, dbClient, svc } = ready();

    const fixture = await seedGradingFixture(dbClient, {
      suffix: 'unanswered',
      passScorePercent: '10.00',
      questions: [
        {
          type: 'single_choice',
          pointsPossible: 6,
          options: [true, false],
          answer: { selectedOptionIndexes: [0] }, // correct -> 6 pts
        },
        {
          type: 'short_answer',
          pointsPossible: 4,
          matchMode: 'exact',
          keyValue: 'parij',
          // no `answer` block — never reached
        },
      ],
    });

    const result = await svc.gradeAttempt(
      gradeParams({ attemptId: fixture.attemptId, status: 'submitted', markSubmitted: true }),
    );

    // 6 / 10 possible = 60.00 — the unreached question's 4 points count toward the
    // denominator (points_possible) but score 0, never toward the numerator.
    expect(result).toMatchObject({ outcome: 'graded', pointsAwarded: 6, scorePercent: '60.00' });

    const answerRows = await db
      .select({ attemptQuestionId: attempt_answers.attemptQuestionId })
      .from(attempt_answers)
      .where(eq(attempt_answers.attemptId, fixture.attemptId));
    expect(answerRows).toEqual([{ attemptQuestionId: fixture.questions[0]!.attemptQuestionId }]);
  });

  it('a whitespace-only short answer scores 0 without reaching the match operator, even against a key that matches the empty string', async (context) => {
    if (!dockerAvailable) {
      context.skip();
      return;
    }
    const { db, dbClient, svc } = ready();

    const fixture = await seedGradingFixture(dbClient, {
      suffix: 'whitespace',
      passScorePercent: '100.00',
      questions: [
        {
          type: 'short_answer',
          pointsPossible: 5,
          // A regex that WOULD match the empty string produced by trimming "   " — the
          // exact adversarial case docs/04-DATA-MODEL.md § 7 names. If the short-circuit
          // ran after trimming instead of before matching, this would wrongly score 5.
          matchMode: 'regex',
          keyValue: '^[0-9]*$',
          answer: { textAnswer: '   ' },
        },
      ],
    });

    const result = await svc.gradeAttempt(
      gradeParams({ attemptId: fixture.attemptId, status: 'submitted', markSubmitted: true }),
    );

    expect(result).toMatchObject({
      outcome: 'graded',
      pointsAwarded: 0,
      scorePercent: '0.00',
      passed: false,
    });

    const [answerRow] = await db
      .select({
        isCorrect: attempt_answers.isCorrect,
        pointsAwarded: attempt_answers.pointsAwarded,
      })
      .from(attempt_answers)
      .where(eq(attempt_answers.attemptId, fixture.attemptId));
    expect(answerRow).toEqual({ isCorrect: false, pointsAwarded: 0 });
  });

  it('rejects an ownership mismatch as NOT_FOUND and writes nothing', async (context) => {
    if (!dockerAvailable) {
      context.skip();
      return;
    }
    const { db, dbClient, svc } = ready();

    const fixture = await seedGradingFixture(dbClient, {
      suffix: 'ownership',
      questions: [{ type: 'single_choice', pointsPossible: 1, options: [true, false] }],
    });

    await expect(
      svc.gradeAttempt(
        gradeParams({
          attemptId: fixture.attemptId,
          owner: { userId: 'someone-else' },
          status: 'submitted',
          markSubmitted: true,
        }),
      ),
    ).rejects.toMatchObject({ code: ErrorCode.NOT_FOUND });

    const [attemptRow] = await db
      .select({ status: test_attempts.status })
      .from(test_attempts)
      .where(eq(test_attempts.id, fixture.attemptId));
    expect(attemptRow?.status).toBe('in_progress');
  });

  // MAJOR B (review round 1): the ownership check's SUCCESS path — a real, matching,
  // non-null owner — was never exercised. Every other `graded`-outcome test uses
  // `gradeParams()`'s default `owner: 'unchecked'`, which skips the comparison entirely;
  // the mismatch test above only proves the REJECT branch. A guard mutated to reject
  // every owned caller regardless of match (`params.owner !== 'unchecked'`) passed the
  // whole suite before this test existed.
  it("grades successfully when owner.userId matches the attempt's own student", async (context) => {
    if (!dockerAvailable) {
      context.skip();
      return;
    }
    const { dbClient, svc } = ready();

    const fixture = await seedGradingFixture(dbClient, {
      suffix: 'ownership-match',
      passScorePercent: '100.00',
      questions: [
        {
          type: 'single_choice',
          pointsPossible: 4,
          options: [true, false],
          answer: { selectedOptionIndexes: [0] },
        },
      ],
    });

    const result = await svc.gradeAttempt(
      gradeParams({
        attemptId: fixture.attemptId,
        owner: { userId: fixture.studentId },
        status: 'submitted',
        markSubmitted: true,
      }),
    );

    expect(result).toMatchObject({ outcome: 'graded', pointsAwarded: 4, passed: true });
  });

  it('rejects an attempt id that does not exist as NOT_FOUND', async (context) => {
    if (!dockerAvailable) {
      context.skip();
      return;
    }
    const { svc } = ready();

    await expect(
      svc.gradeAttempt(
        gradeParams({
          attemptId: '00000000-0000-0000-0000-000000000000',
          status: 'submitted',
          markSubmitted: true,
        }),
      ),
    ).rejects.toMatchObject({ code: ErrorCode.NOT_FOUND });
  });

  it("owner: 'unchecked' (the sweep-style call) skips the ownership check entirely and still grades into expired, leaving submitted_at NULL", async (context) => {
    if (!dockerAvailable) {
      context.skip();
      return;
    }
    const { db, dbClient, svc } = ready();

    const fixture = await seedGradingFixture(dbClient, {
      suffix: 'sweep-style',
      passScorePercent: '100.00',
      questions: [
        {
          type: 'single_choice',
          pointsPossible: 1,
          options: [true, false],
          answer: { selectedOptionIndexes: [1] },
        },
      ],
    });

    // Explicit, not the gradeParams() default — this is the ONE call site
    // `attempts.sweep` (not built by this task) will use, and it deserves its own
    // visible coverage rather than riding on every other test's default.
    const result = await svc.gradeAttempt(
      gradeParams({
        attemptId: fixture.attemptId,
        owner: 'unchecked',
        status: 'expired',
        markSubmitted: false,
      }),
    );

    expect(result).toMatchObject({ outcome: 'graded', status: 'expired' });

    const [attemptRow] = await db
      .select({ submittedAt: test_attempts.submittedAt, gradedAt: test_attempts.gradedAt })
      .from(test_attempts)
      .where(eq(test_attempts.id, fixture.attemptId));
    expect(attemptRow?.submittedAt).toBeNull();
    expect(attemptRow?.gradedAt).toBeInstanceOf(Date);
  });
});
