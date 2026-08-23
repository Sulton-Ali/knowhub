import path from 'node:path';

import { eq, sql } from 'drizzle-orm';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import type { ConfigService } from '@nestjs/config';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { ErrorCode, type AttemptStatus, type QuestionType } from '@knowhub/contracts';

import type { Env } from '../config/env.schema';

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
  type GradeAttemptOwner,
  type GradeAttemptParams,
  type GradeAttemptResult,
} from './attempts-grading.service';
import { AttemptsMarkingService } from './attempts-marking.service';
import { AttemptsShortAnswerMarkingRepository } from './attempts-short-answer-marking.repository';
import { seedGradingFixture, type GradingFixtureQuestionSpec } from './attempts-test-fixtures';

/**
 * The grace window is the ONE piece of configuration `gradeAttempt` reads, and the timing
 * tests below need it small enough to cross inside a test. This stub answers exactly that
 * key and THROWS on any other, so a service that starts reading a second setting fails
 * here loudly instead of silently receiving `undefined` — the same reasoning that made
 * `owner` required in `gradeParams` above.
 */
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

/** The real default from `infra/.env.example` / `env.schema.ts` — what production runs. */
const DEFAULT_GRACE_SECONDS = 10;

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

/** Sentinel thrown by `RollbackAfterAwardWriteRepository` — never a real failure mode. */
class DeliberateRollbackError extends Error {
  constructor() {
    super('deliberate rollback, after every write of the grading transaction has run');
    this.name = 'DeliberateRollbackError';
  }
}

/**
 * Review round 2, item 1: the "all as ONE transaction" claim in this file's header was
 * pure prose — moving BOTH `markAnswers` and `awardPoints` off `tx` onto
 * `this.dbClient.db` left the whole suite green, because every other test only ever
 * observes the OUTCOME of a grade that succeeds, and a successful grade looks identical
 * whether its writes shared a transaction or not.
 *
 * The only thing that tells them apart is a ROLLBACK. This subclass calls the real
 * `awardPoints` through — so `markAnswers`, `finaliseAttempt` and the award have all
 * genuinely run and written their rows — and only then throws. If every one of them is on
 * `tx`, the rollback erases all three. Any write that was issued on `this.dbClient.db`
 * instead ran outside the transaction, auto-committed, and SURVIVES the rollback — which
 * is precisely what the assertions below look for. This asserts the transaction BOUNDARY,
 * not the grade.
 */
class RollbackAfterAwardWriteRepository extends AttemptsGradingWriteRepository {
  override async awardPoints(
    executor: DbExecutor,
    attemptId: string,
  ): Promise<{ points: number; inserted: boolean }> {
    await super.awardPoints(executor, attemptId);
    throw new DeliberateRollbackError();
  }
}

/**
 * Review round 3, found INDEPENDENTLY BY BOTH REVIEWERS: "every read runs on the SAME
 * executor as the row lock" was asserted by three separate file headers and pinned by
 * nothing. Moving all three reads from `tx` onto `this.dbClient.db` left the four grading
 * test files green (`vitest run src/attempts/attempts-grading`, 29 tests at the time),
 * because a grade that succeeds looks identical either way — the same shape of unproven
 * claim round 2 rejected on the WRITE side, which the rollback subclass above then fixed.
 *
 * The rollback trick does not transfer: reads leave no rows to survive a rollback. So this
 * asks Postgres what "the same executor" actually MEANS — the same backend process. Each
 * repository records `pg_backend_pid()` AS OBSERVED BY THE EXECUTOR IT WAS HANDED, so the
 * recorded pid is the connection the real query would have run on, not one the test chose.
 *
 * The evidence is positive, and the mutation cannot survive it: while the grading
 * transaction holds its connection, a query issued on `this.dbClient.db` MUST be given a
 * different pooled connection (the transaction's is checked out), so its pid differs and
 * the assertion fails. If the pool has nothing spare it blocks instead and the test times
 * out — a failure either way, never a false pass.
 */
function recordBackendPid(record: number[]) {
  return async (executor: DbExecutor): Promise<void> => {
    const result = await executor.execute<{ pid: number }>(sql`SELECT pg_backend_pid() AS pid`);
    const pid = result.rows[0]?.pid;
    if (pid === undefined) {
      throw new Error('recordBackendPid: pg_backend_pid() returned no row');
    }
    record.push(Number(pid));
  };
}

class PidRecordingWriteRepository extends AttemptsGradingWriteRepository {
  readonly lockPids: number[] = [];

  override async lockAttemptForGrading(
    executor: DbExecutor,
    attemptId: string,
  ): Promise<GradingAttemptLockRow | undefined> {
    await recordBackendPid(this.lockPids)(executor);
    return super.lockAttemptForGrading(executor, attemptId);
  }
}

class PidRecordingReadRepository extends AttemptsGradingReadRepository {
  readonly readPids: number[] = [];

  override async findGradingPaper(executor: DbExecutor, attemptId: string) {
    await recordBackendPid(this.readPids)(executor);
    return super.findGradingPaper(executor, attemptId);
  }

  override async findRecordedAnswers(executor: DbExecutor, attemptId: string) {
    await recordBackendPid(this.readPids)(executor);
    return super.findRecordedAnswers(executor, attemptId);
  }
}

class PidRecordingGradingRepository extends AttemptsGradingRepository {
  readonly readPids: number[] = [];

  override async findCorrectOptionIds(executor: DbExecutor, attemptQuestionIds: string[]) {
    await recordBackendPid(this.readPids)(executor);
    return super.findCorrectOptionIds(executor, attemptQuestionIds);
  }
}

async function waitUntil(
  predicate: () => boolean | Promise<boolean>,
  timeoutMs = 5000,
  intervalMs = 10,
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!(await predicate())) {
    if (Date.now() > deadline) {
      throw new Error('waitUntil: condition never became true within the timeout');
    }
    await new Promise((resolve) => setTimeout(resolve, intervalMs));
  }
}

/**
 * Review round 2, item 7: the lock test used to prove "blocked" NEGATIVELY — sleep 500 ms,
 * assert the loser has not settled. That reasoning is backwards on a loaded machine: a
 * loser that is not blocked at all can still be slow, so the assertion could pass for the
 * wrong reason and the test would silently stop guarding anything. This asks Postgres
 * directly instead, for POSITIVE evidence: a backend of THIS test's own database that is
 * waiting on a heavyweight lock and has at least one blocker. Under the executor mutation
 * no such backend ever appears and `waitUntil` times out, so the test still fails — but it
 * now fails because the lock wait is absent, not because a stopwatch ran out.
 *
 * The Testcontainers Postgres is started in this file's own `beforeAll`, so no other suite
 * shares it and no unrelated lock wait can satisfy this.
 */
async function waitForBlockedOnLock(db: DbClient['db']): Promise<void> {
  await waitUntil(async () => {
    const blocked = await db.execute<{ pid: number }>(sql`
      SELECT pid
      FROM pg_stat_activity
      WHERE datname = current_database()
        AND wait_event_type = 'Lock'
        AND cardinality(pg_blocking_pids(pid)) > 0
    `);
    return blocked.rows.length > 0;
  });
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
      graceConfig(DEFAULT_GRACE_SECONDS),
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

  /**
   * Review round 2, item 5: `owner` is REQUIRED here on purpose. It used to default to
   * `'unchecked'`, which is exactly the silent default the service itself was changed to
   * refuse — so almost every test skipped the ownership comparison without saying so, and
   * a guard mutation survived the suite. Every call now states which of the two it means.
   * `trigger` keeps a default: it selects a POLICY (which terminal status, and whether
   * `submitted_at` is stamped), and the timing tests that care state it explicitly.
   */
  function gradeParams(
    overrides: Partial<GradeAttemptParams> & { attemptId: string; owner: GradeAttemptOwner },
  ): GradeAttemptParams {
    return { trigger: 'submit', ...overrides };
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
      gradeParams({
        attemptId: fixture.attemptId,
        owner: 'unchecked',
        trigger: 'submit',
      }),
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
      gradeParams({
        attemptId: fixture.attemptId,
        owner: 'unchecked',
        trigger: 'submit',
      }),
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

  // Review round 2, item 3, extended to ALL THREE option-based types by the owner's
  // 2026-08-22 ruling (docs/04-DATA-MODEL.md § 7): a corrupted frozen snapshot — option
  // ROWS exist for the question, but NONE is marked correct (a teacher-authoring or
  // snapshot-freeze bug, never a client condition). `?? []` would let a student who
  // cleared their answer (selectedOptionIds: []) score isCorrect: true with FULL marks,
  // because 0 selected === 0 correct. Grading must fail loudly instead.
  //
  // Round 3, found INDEPENDENTLY BY BOTH REVIEWERS: this was pinned for `single_choice`
  // alone, so narrowing the service's check to `=== 'single_choice'` left the whole
  // attempts suite green (`vitest run src/attempts/`, 208 tests at the time) — nothing bit. `true_false` is the type that needs it
  // most: `multi_choice` would still trip `MultiChoiceNoCorrectOptionsError` inside the
  // marking formula, so `true_false` is the only one with no backstop at all behind this
  // check. Each type gets its own case, and each asserts
  // `GradingCorrectOptionsMissingError` SPECIFICALLY rather than merely "throws", so
  // `multi_choice` cannot pass on the marking formula's different error instead.
  async function expectCorruptOptionSnapshotRefused(questionType: QuestionType): Promise<void> {
    const { dbClient, svc } = ready();

    const fixture = await seedGradingFixture(dbClient, {
      suffix: `corrupt-no-correct-option-${questionType}`,
      questions: [
        {
          type: questionType,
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
        gradeParams({
          attemptId: fixture.attemptId,
          owner: 'unchecked',
          trigger: 'submit',
        }),
      ),
    ).rejects.toBeInstanceOf(GradingCorrectOptionsMissingError);
  }

  it('a single_choice question with frozen options but none marked correct fails loudly instead of awarding full marks to a cleared answer', async (context) => {
    if (!dockerAvailable) {
      context.skip();
      return;
    }
    await expectCorruptOptionSnapshotRefused('single_choice');
  });

  it('a true_false question with frozen options but none marked correct fails loudly instead of awarding full marks to a cleared answer', async (context) => {
    if (!dockerAvailable) {
      context.skip();
      return;
    }
    await expectCorruptOptionSnapshotRefused('true_false');
  });

  it('a multi_choice question with frozen options but none marked correct fails loudly in the service, before the marking formula is reached', async (context) => {
    if (!dockerAvailable) {
      context.skip();
      return;
    }
    await expectCorruptOptionSnapshotRefused('multi_choice');
  });

  // Review round 2, item 2: `already_finalised` must report the status the attempt is
  // ALREADY in (`locked.status`), never the status this call was asking to move it to
  // (`params.status`). The suite only ever seeded `submitted` and only ever passed
  // `status: 'submitted'`, so the two were indistinguishable and a
  // `status: locked.status` -> `status: params.status` mutation survived it. `expired`
  // and `abandoned` differ from the requested `submitted`, so they tell them apart.
  async function expectAlreadyFinalisedReportsSeededStatus(seeded: AttemptStatus): Promise<void> {
    {
      const { db, dbClient, svc } = ready();

      const fixture = await seedGradingFixture(dbClient, {
        suffix: `already-finalised-${seeded}`,
        status: seeded,
        questions: [
          {
            type: 'single_choice',
            pointsPossible: 5,
            options: [true, false],
            answer: { selectedOptionIndexes: [0] },
          },
        ],
      });

      // The REQUESTED status is always `submitted`; for the `expired`/`abandoned` cases
      // it therefore differs from what the row already holds.
      const result = await svc.gradeAttempt(
        gradeParams({
          attemptId: fixture.attemptId,
          owner: 'unchecked',
          trigger: 'submit',
        }),
      );

      expect(result).toEqual({ outcome: 'already_finalised', status: seeded });

      // The row is untouched: the status it already had, the seeded stub score, no
      // `graded_at` — nothing re-graded it and nothing rewrote its status either.
      const [attemptRow] = await db
        .select({
          status: test_attempts.status,
          scorePercent: test_attempts.scorePercent,
          gradedAt: test_attempts.gradedAt,
        })
        .from(test_attempts)
        .where(eq(test_attempts.id, fixture.attemptId));
      expect(attemptRow?.status).toBe(seeded);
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
    }
  }

  for (const seeded of ['submitted', 'expired', 'abandoned'] as const) {
    it(`an attempt already ${seeded} at lock time is reported as already_finalised WITH THAT status, not the requested one, and nothing is written`, async (context) => {
      if (!dockerAvailable) {
        context.skip();
        return;
      }
      await expectAlreadyFinalisedReportsSeededStatus(seeded);
    });
  }

  // MAJOR A (review round 1): a mutation swapping the lock's executor from `tx` to
  // `this.dbClient.db` passed the whole suite before this test existed, because every
  // existing scenario calls gradeAttempt sequentially — the two calls never actually
  // overlap, so nothing distinguishes "serialised by the lock" from "never raced at all".
  // This test forces genuine, timed overlap across TWO real Postgres connections and
  // proves the second call BLOCKS until the first commits.
  it('a second gradeAttempt call is genuinely BLOCKED by the row lock until the first commits, then sees already_finalised and awards nothing', async (context) => {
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
      graceConfig(DEFAULT_GRACE_SECONDS),
    );

    const winnerPromise = winnerService.gradeAttempt(
      gradeParams({
        attemptId: fixture.attemptId,
        owner: 'unchecked',
        trigger: 'submit',
      }),
    );

    let loserSettled = false;
    let loserPromise: Promise<GradeAttemptResult> | undefined;

    // Review round 2, item 6: `release()` MUST run even if an assertion below throws.
    // Without this, a failing assertion left the winner's transaction paused forever, the
    // `afterAll` teardown hung on the open connection, and the suite died with a hook
    // timeout that hid the real failure completely.
    try {
      // Wait for the winner's OWN lock query to actually resolve — not a fixed sleep — so
      // the test cannot race ahead of the winner ever reaching the lock at all.
      await waitUntil(() => holdingWriteRepository.hasAcquiredLock());

      loserPromise = svc
        .gradeAttempt(
          gradeParams({
            attemptId: fixture.attemptId,
            owner: 'unchecked',
            trigger: 'submit',
          }),
        )
        .then((result) => {
          loserSettled = true;
          return result;
        });

      // The winner is paused indefinitely (until `release()` below), holding whatever lock
      // its `lockAttemptForGrading` call actually took. Ask Postgres to confirm the loser
      // really is parked on a lock — see `waitForBlockedOnLock` for why this replaced a
      // 500 ms stopwatch. Under the executor mutation the loser is not blocked at all, no
      // lock wait ever appears, and this times out.
      await waitForBlockedOnLock(dbClient.db);
      expect(loserSettled).toBe(false);
    } finally {
      holdingWriteRepository.release();
    }

    const [winnerResult, loserResult] = await Promise.all([winnerPromise, loserPromise!]);

    expect(winnerResult).toMatchObject({ outcome: 'graded', pointsAwarded: 5 });
    expect(loserResult).toEqual({ outcome: 'already_finalised', status: 'submitted' });

    // The second grader awarded nothing — exactly one ledger row for this attempt.
    const ledger = await dbClient.db
      .select({ id: point_events.id })
      .from(point_events)
      .where(eq(point_events.sourceId, fixture.attemptId));
    expect(ledger).toHaveLength(1);
  });

  // Review round 2, item 1 — see `RollbackAfterAwardWriteRepository` for the full
  // argument. In short: a grade that succeeds cannot distinguish "one transaction" from
  // "three autocommits", so this one is made to fail after every write has run, and then
  // checks that Postgres took all three back.
  it('every write of a grade shares ONE transaction: a failure after the award rolls back the marks, the totals AND the ledger together', async (context) => {
    if (!dockerAvailable) {
      context.skip();
      return;
    }
    const { db, dbClient } = ready();

    const fixture = await seedGradingFixture(dbClient, {
      // A PASSING attempt, so `awardPoints` is actually reached — on a fail the service
      // skips it and this test would prove nothing about the ledger.
      suffix: 'one-transaction',
      passScorePercent: '50.00',
      pointsReward: 11,
      questions: [
        {
          type: 'single_choice',
          pointsPossible: 6,
          options: [true, false],
          answer: { selectedOptionIndexes: [0] },
        },
      ],
    });

    const rollingBackService = new AttemptsGradingService(
      dbClient,
      new RollbackAfterAwardWriteRepository(),
      new AttemptsGradingReadRepository(),
      new AttemptsGradingRepository(dbClient),
      new AttemptsMarkingService(new AttemptsShortAnswerMarkingRepository()),
      graceConfig(DEFAULT_GRACE_SECONDS),
    );

    await expect(
      rollingBackService.gradeAttempt(
        gradeParams({
          attemptId: fixture.attemptId,
          owner: 'unchecked',
          trigger: 'submit',
        }),
      ),
    ).rejects.toBeInstanceOf(DeliberateRollbackError);

    // 1. `markAnswers` — the mark it wrote is gone.
    const [answerRow] = await db
      .select({
        isCorrect: attempt_answers.isCorrect,
        pointsAwarded: attempt_answers.pointsAwarded,
      })
      .from(attempt_answers)
      .where(eq(attempt_answers.attemptId, fixture.attemptId));
    expect(answerRow).toEqual({ isCorrect: null, pointsAwarded: null });

    // 2. `finaliseAttempt` — the status, score and graded_at it wrote are gone.
    const [attemptRow] = await db
      .select({
        status: test_attempts.status,
        pointsAwarded: test_attempts.pointsAwarded,
        gradedAt: test_attempts.gradedAt,
        submittedAt: test_attempts.submittedAt,
      })
      .from(test_attempts)
      .where(eq(test_attempts.id, fixture.attemptId));
    expect(attemptRow?.status).toBe('in_progress');
    // NULL, not 0 — the seeded in_progress row has never been totalled, so this pins that
    // `finaliseAttempt`'s write was taken back rather than merely re-zeroed.
    expect(attemptRow?.pointsAwarded).toBeNull();
    expect(attemptRow?.gradedAt).toBeNull();
    expect(attemptRow?.submittedAt).toBeNull();

    // 3. `awardPoints` — the ledger row it really did insert is gone. Points are an
    // append-only ledger (AGENTS.md hard rule 6): a row that survives here is a permanent
    // award for a grade that never happened.
    const ledger = await db
      .select({ id: point_events.id })
      .from(point_events)
      .where(eq(point_events.sourceId, fixture.attemptId));
    expect(ledger).toHaveLength(0);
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
      gradeParams({
        attemptId: fixture.attemptId,
        owner: 'unchecked',
        trigger: 'submit',
      }),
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
      owner: 'unchecked',
      trigger: 'submit',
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
      gradeParams({
        attemptId: fixture.attemptId,
        owner: 'unchecked',
        trigger: 'submit',
      }),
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
      gradeParams({
        attemptId: fixture.attemptId,
        owner: 'unchecked',
        trigger: 'submit',
      }),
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
          trigger: 'submit',
        }),
      ),
    ).rejects.toMatchObject({ code: ErrorCode.NOT_FOUND });

    const [attemptRow] = await db
      .select({ status: test_attempts.status })
      .from(test_attempts)
      .where(eq(test_attempts.id, fixture.attemptId));
    expect(attemptRow?.status).toBe('in_progress');
  });

  // Review round 3, both reviewers: see `PidRecordingReadRepository`'s own doc comment
  // above for why a rollback cannot pin a READ, and why the backend pid is the honest
  // discriminator. Reads AND the lock must all report the same Postgres backend, because
  // a read on a different pooled connection is not protected by the `FOR UPDATE` this
  // transaction took.
  it('runs the frozen-paper, recorded-answer and correct-option reads on the same Postgres backend as the row lock', async (context) => {
    if (!dockerAvailable) {
      context.skip();
      return;
    }
    const { dbClient } = ready();

    const fixture = await seedGradingFixture(dbClient, {
      suffix: 'read-executor-pid',
      questions: [
        {
          type: 'single_choice',
          pointsPossible: 3,
          options: [true, false],
          answer: { selectedOptionIndexes: [0] },
        },
      ],
    });

    const writeRepository = new PidRecordingWriteRepository();
    const readRepository = new PidRecordingReadRepository();
    const gradingRepository = new PidRecordingGradingRepository(dbClient);
    const pidRecordingService = new AttemptsGradingService(
      dbClient,
      writeRepository,
      readRepository,
      gradingRepository,
      new AttemptsMarkingService(new AttemptsShortAnswerMarkingRepository()),
      graceConfig(DEFAULT_GRACE_SECONDS),
    );

    const result = await pidRecordingService.gradeAttempt(
      gradeParams({
        attemptId: fixture.attemptId,
        owner: 'unchecked',
        trigger: 'submit',
      }),
    );
    expect(result).toMatchObject({ outcome: 'graded' });

    // Guard the guard: if a call stopped happening, the equality below would hold
    // vacuously over an empty list and this test would pass while proving nothing.
    expect(writeRepository.lockPids).toHaveLength(1);
    expect(readRepository.readPids).toHaveLength(2);
    expect(gradingRepository.readPids).toHaveLength(1);

    const lockPid = writeRepository.lockPids[0];
    expect(lockPid).toBeTypeOf('number');
    expect([...readRepository.readPids, ...gradingRepository.readPids]).toEqual([
      lockPid,
      lockPid,
      lockPid,
    ]);
  });

  // Review round 3, reviewer 1: the ownership check must run BEFORE the
  // `already_finalised` return, and no test held the two in the same fixture. Every
  // ownership test above seeds `in_progress`; every `already_finalised` test uses
  // `owner: 'unchecked'`. So hoisting the status check above the owner comparison left
  // 20 tests green — and handed a caller who is not the owner
  // `{ outcome: 'already_finalised', status: 'submitted' }` for someone else's attempt,
  // which is precisely the existence leak docs/05-API.md § Errors forbids (its
  // submit-precedence table puts "not the caller's attempt -> 404 NOT_FOUND" ABOVE the
  // terminal-status rows for this reason). This case sits at the intersection: a
  // FINALISED attempt AND a mismatched owner, which must still be NOT_FOUND.
  it('rejects an ownership mismatch as NOT_FOUND even when the attempt is already finalised', async (context) => {
    if (!dockerAvailable) {
      context.skip();
      return;
    }
    const { dbClient, svc } = ready();

    const fixture = await seedGradingFixture(dbClient, {
      suffix: 'ownership-mismatch-finalised',
      status: 'submitted',
      questions: [{ type: 'single_choice', pointsPossible: 1, options: [true, false] }],
    });

    await expect(
      svc.gradeAttempt(
        gradeParams({
          attemptId: fixture.attemptId,
          owner: { userId: 'someone-else' },
          trigger: 'submit',
        }),
      ),
    ).rejects.toMatchObject({ code: ErrorCode.NOT_FOUND });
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
        trigger: 'submit',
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
          owner: 'unchecked',
          trigger: 'submit',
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
        trigger: 'sweep',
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

  /**
   * Holds a genuine `FOR UPDATE` row lock on one attempt from a SEPARATE connection, then
   * rolls back — so the attempt is still `in_progress` and untouched when the lock frees.
   * That distinction is the whole point: `LockHoldingWriteRepository` above holds the lock
   * of a grader that goes on to GRADE, so whoever was blocked behind it wakes to
   * `already_finalised` and never reaches the deadline decision at all. This one blocks a
   * grader and then lets it proceed for real.
   */
  async function holdRowLock(
    client: DbClient,
    attemptId: string,
  ): Promise<{ release: () => void; settled: Promise<void> }> {
    let release: () => void = () => {};
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    let acquired = false;

    const settled = client.db
      .transaction(async (tx) => {
        await tx.execute(sql`SELECT id FROM test_attempts WHERE id = ${attemptId} FOR UPDATE`);
        acquired = true;
        await gate;
        // Roll back: this holder exists only to occupy the lock, never to change the row.
        throw new DeliberateRollbackError();
      })
      .then(
        () => {
          throw new Error('holdRowLock: transaction resolved, expected a deliberate rollback');
        },
        (error: unknown) => {
          if (!(error instanceof DeliberateRollbackError)) {
            throw error;
          }
        },
      );

    await waitUntil(() => acquired);
    return { release, settled };
  }

  /**
   * Sets `deadline_at` directly. Deliberately NOT a `seedGradingFixture` option: only the
   * handful of timing tests below care, and the fixture already refuses contradictory
   * specs precisely because shared surface is where a wrong spec hides.
   *
   * `started_at` moves with it because `test_attempts` carries a `deadline_after_start`
   * CHECK constraint, and the fixture starts every attempt at `now()` — so a deadline in
   * the PAST is rejected outright unless the start moves further back. That constraint is
   * real and worth respecting rather than routing around: an attempt whose deadline
   * precedes its own start is not a state production can reach, so a test built on one
   * would be pinning a fiction.
   */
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

  async function seedOneQuestionAttempt(
    client: DbClient,
    suffix: string,
  ): ReturnType<typeof seedGradingFixture> {
    return seedGradingFixture(client, {
      suffix,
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
  }

  /**
   * THE POINT OF THIS TASK. Round 3 (reviewer 1) found that `gradeAttempt` read
   * `locked.deadlineAt` under the `FOR UPDATE` and threw it away, while the terminal
   * `status` arrived as a caller-supplied parameter. A submit that was genuinely on time
   * when it started, but sat blocked on the row lock until after `deadline_at + grace`,
   * would then be graded `submitted` — AGENTS.md hard rule 4 says the deadline is
   * re-checked AT the write, and it was not.
   *
   * The attempt below is on time when `gradeAttempt` is called and late by the time its
   * lock resolves, which is a state ONLY a real lock wait can produce. With the decision
   * made under the lock the attempt grades into `expired`; with it made by the caller
   * beforehand — the shipped behaviour before this change — it grades into `submitted`.
   */
  it('a submit that is on time when it starts but late when its lock resolves grades into expired, not submitted', async (context) => {
    if (!dockerAvailable) {
      context.skip();
      return;
    }
    const { db, dbClient } = ready();

    const fixture = await seedOneQuestionAttempt(dbClient, 'late-by-lock-wait');

    // Grace 0 so the window is crossable inside a test; the boundary tests below pin that
    // a non-zero grace is actually applied, so shortening it here hides nothing.
    const svc = new AttemptsGradingService(
      dbClient,
      new AttemptsGradingWriteRepository(),
      new AttemptsGradingReadRepository(),
      new AttemptsGradingRepository(dbClient),
      new AttemptsMarkingService(new AttemptsShortAnswerMarkingRepository()),
      graceConfig(0),
    );

    // Comfortably in the future when the call below is made...
    const deadlineAt = new Date(Date.now() + 400);
    await setDeadline(db, fixture.attemptId, deadlineAt);

    const holder = await holdRowLock(dbClient, fixture.attemptId);

    let gradePromise: Promise<GradeAttemptResult>;
    try {
      gradePromise = svc.gradeAttempt(
        gradeParams({ attemptId: fixture.attemptId, owner: 'unchecked', trigger: 'submit' }),
      );
      // Positive evidence that the grader really is parked on the lock, not merely slow —
      // same reasoning as `waitForBlockedOnLock`'s own doc comment.
      await waitForBlockedOnLock(db);
      // ...and past by the time the lock is handed over.
      await waitUntil(() => Date.now() > deadlineAt.getTime());
    } finally {
      holder.release();
    }
    await holder.settled;

    const result = await gradePromise;
    expect(result).toMatchObject({ outcome: 'graded', status: 'expired' });

    const [attemptRow] = await db
      .select({
        status: test_attempts.status,
        submittedAt: test_attempts.submittedAt,
        gradedAt: test_attempts.gradedAt,
      })
      .from(test_attempts)
      .where(eq(test_attempts.id, fixture.attemptId));
    expect(attemptRow?.status).toBe('expired');
    // A late submit is STILL a submit (docs/04-DATA-MODEL.md § 7, owner ruling
    // 2026-08-21) — `expired` here describes when it arrived, not that nobody sent it.
    expect(attemptRow?.submittedAt).toBeInstanceOf(Date);
    expect(attemptRow?.gradedAt).toBeInstanceOf(Date);
  });

  /**
   * The control for the test above: same lock wait, same grace, deadline far enough out
   * that it does NOT pass while blocked. Without this, a mutation hard-coding `'expired'`
   * for every submit would satisfy the race test and nothing would notice.
   */
  it('a submit blocked on the lock but still inside its deadline grades into submitted', async (context) => {
    if (!dockerAvailable) {
      context.skip();
      return;
    }
    const { db, dbClient } = ready();

    const fixture = await seedOneQuestionAttempt(dbClient, 'on-time-after-lock-wait');

    const svc = new AttemptsGradingService(
      dbClient,
      new AttemptsGradingWriteRepository(),
      new AttemptsGradingReadRepository(),
      new AttemptsGradingRepository(dbClient),
      new AttemptsMarkingService(new AttemptsShortAnswerMarkingRepository()),
      graceConfig(0),
    );

    await setDeadline(db, fixture.attemptId, new Date(Date.now() + 60_000));

    const holder = await holdRowLock(dbClient, fixture.attemptId);
    let gradePromise: Promise<GradeAttemptResult>;
    try {
      gradePromise = svc.gradeAttempt(
        gradeParams({ attemptId: fixture.attemptId, owner: 'unchecked', trigger: 'submit' }),
      );
      await waitForBlockedOnLock(db);
    } finally {
      holder.release();
    }
    await holder.settled;

    expect(await gradePromise).toMatchObject({ outcome: 'graded', status: 'submitted' });
  });

  /**
   * The grace window is applied at all. Two attempts either side of `now - grace`: dropping
   * `+ graceMs` from the comparison expires the first one too, so this kills that mutation.
   *
   * It does NOT pin `>` versus `>=` at the exact boundary, and no wall-clock test can — the
   * two differ only when `now` equals `deadline + grace` to the millisecond. Saying so here
   * rather than implying coverage this does not have.
   */
  it('an attempt past its deadline but inside the grace window still grades into submitted; past the grace it expires', async (context) => {
    if (!dockerAvailable) {
      context.skip();
      return;
    }
    const { db, dbClient } = ready();

    const svc = new AttemptsGradingService(
      dbClient,
      new AttemptsGradingWriteRepository(),
      new AttemptsGradingReadRepository(),
      new AttemptsGradingRepository(dbClient),
      new AttemptsMarkingService(new AttemptsShortAnswerMarkingRepository()),
      graceConfig(DEFAULT_GRACE_SECONDS),
    );

    const insideGrace = await seedOneQuestionAttempt(dbClient, 'inside-grace');
    // 4s past the deadline, with a 10s grace — late, but forgiven.
    await setDeadline(db, insideGrace.attemptId, new Date(Date.now() - 4_000));

    const pastGrace = await seedOneQuestionAttempt(dbClient, 'past-grace');
    // 30s past the deadline — beyond any grace.
    await setDeadline(db, pastGrace.attemptId, new Date(Date.now() - 30_000));

    expect(
      await svc.gradeAttempt(
        gradeParams({ attemptId: insideGrace.attemptId, owner: 'unchecked', trigger: 'submit' }),
      ),
    ).toMatchObject({ outcome: 'graded', status: 'submitted' });

    expect(
      await svc.gradeAttempt(
        gradeParams({ attemptId: pastGrace.attemptId, owner: 'unchecked', trigger: 'submit' }),
      ),
    ).toMatchObject({ outcome: 'graded', status: 'expired' });
  });

  /**
   * `deadline_at IS NULL` is an UNTIMED test, never "deadline at the epoch". In JavaScript
   * `now > null` coerces `null` to `0` and is always true, so an unguarded comparison
   * expires every untimed attempt (docs/05-API.md, submit-precedence row 4: "an explicit
   * `deadlineAt !== null` guard is REQUIRED"). Every OTHER test in this file happens to
   * seed a NULL deadline, so removing the guard fails most of the suite — but it fails it
   * for a reason no failure message would name. This one names it.
   */
  it('an untimed attempt (deadline_at IS NULL) grades into submitted and is never treated as past its deadline', async (context) => {
    if (!dockerAvailable) {
      context.skip();
      return;
    }
    const { db, dbClient, svc } = ready();

    const fixture = await seedOneQuestionAttempt(dbClient, 'untimed-submit');
    await setDeadline(db, fixture.attemptId, null);

    expect(
      await svc.gradeAttempt(
        gradeParams({ attemptId: fixture.attemptId, owner: 'unchecked', trigger: 'submit' }),
      ),
    ).toMatchObject({ outcome: 'graded', status: 'submitted' });
  });

  /**
   * The sweep's half of the trigger: it expires an attempt whose deadline has NOT passed at
   * all, and never stamps `submitted_at`. Seeding a deadline comfortably in the FUTURE is
   * the load-bearing part — it proves `'sweep'` decides the status by trigger and not by
   * the same deadline comparison a submit uses, so a mutation collapsing the two into one
   * branch fails here.
   */
  it('a sweep grades an attempt whose deadline has not passed into expired, and leaves submitted_at NULL', async (context) => {
    if (!dockerAvailable) {
      context.skip();
      return;
    }
    const { db, dbClient, svc } = ready();

    const fixture = await seedOneQuestionAttempt(dbClient, 'sweep-before-deadline');
    await setDeadline(db, fixture.attemptId, new Date(Date.now() + 60_000));

    expect(
      await svc.gradeAttempt(
        gradeParams({ attemptId: fixture.attemptId, owner: 'unchecked', trigger: 'sweep' }),
      ),
    ).toMatchObject({ outcome: 'graded', status: 'expired' });

    const [attemptRow] = await db
      .select({ submittedAt: test_attempts.submittedAt, gradedAt: test_attempts.gradedAt })
      .from(test_attempts)
      .where(eq(test_attempts.id, fixture.attemptId));
    expect(attemptRow?.submittedAt).toBeNull();
    expect(attemptRow?.gradedAt).toBeInstanceOf(Date);
  });
});
