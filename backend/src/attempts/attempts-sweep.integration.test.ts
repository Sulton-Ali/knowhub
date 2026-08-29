import path from 'node:path';

import { Logger } from '@nestjs/common';
import type { ConfigService } from '@nestjs/config';
import { eq, sql } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { Pool } from 'pg';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';

import type { Env } from '../config/env.schema';

import type { DbExecutor } from '../audit/audit.repository';
import { closeDbClient, createDbClient, type DbClient } from '../db/client';
import { seedDatabase } from '../db/seed';
import * as schema from '../db/schema';
import { tests, test_translations } from '../db/schema/assessment.schema';
import { test_attempts } from '../db/schema/attempts.schema';
import { user_badges } from '../db/schema/badges.schema';
import { certificate_templates, certificates } from '../db/schema/certificates.schema';
import { point_events } from '../db/schema/scoring.schema';
import {
  isContainerRuntimeAvailable,
  startInfraTestContainers,
  type StartedInfraTestContainers,
} from '../testing/infra-containers';
import {
  AttemptsGradingWriteRepository,
  type GradingAttemptLockRow,
} from './attempts-grading-write.repository';
import { AttemptsGradingReadRepository } from './attempts-grading-read.repository';
import { AttemptsGradingRepository } from './attempts-grading.repository';
import { AttemptsGradingService } from './attempts-grading.service';
import { AttemptsMarkingService } from './attempts-marking.service';
import { AttemptsReviewReadRepository } from './attempts-review-read.repository';
import { AttemptsShortAnswerMarkingRepository } from './attempts-short-answer-marking.repository';
import { buildRealPostGradingService, seedGradingFixture } from './attempts-test-fixtures';
import { AttemptsSweepRepository } from './attempts-sweep.repository';
import { AttemptsSweepService } from './attempts-sweep.service';

/**
 * T8-A — `AttemptsSweepService.sweepOnce` end to end, against real Postgres. This file
 * proves what a stub cannot: the `attempts_sweep` index is actually usable, the
 * `deadline_at IS NOT NULL` guard genuinely excludes untimed attempts, a real grading
 * transaction produces a real score for an expired attempt, `point_events.idempotent_award`
 * really makes a replayed sweep-trigger grade a no-op, and — the file's centrepiece — a
 * concurrent submit really does win a genuine two-connection race against the sweep,
 * leaving the sweep to observe `already_finalised` rather than double-grade.
 *
 * The orchestration logic itself (batching, outcome counting, the abandoned escape hatch's
 * wiring) is unit-tested with stubs in `attempts-sweep.service.test.ts` — see that file's
 * header for why.
 */

/** Same stub shape as `attempts-grading.service.integration.test.ts` — answers only the
 * one config key `gradeAttempt` reads, throws on any other. */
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
 * Positive evidence a backend is genuinely parked on a heavyweight lock — same reasoning as
 * `attempts-grading.service.integration.test.ts`'s own `waitForBlockedOnLock`: a fixed
 * sleep only proves "slow", never "blocked". Duplicated here rather than imported because
 * the source is a private helper in that file's own `describe` block.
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
 * Holds a genuine `FOR UPDATE` row lock (via the real `lockAttemptForGrading` query) open
 * for as long as an externally controlled gate says to, so a concurrent caller racing the
 * SAME attempt genuinely blocks on Postgres rather than merely running second. Duplicated
 * from `attempts-grading.service.integration.test.ts`'s own `LockHoldingWriteRepository`
 * (private to that file) — see its doc comment for the full argument for why this must be
 * a real row lock, not a delay in test code with no repository involved.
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

describe('AttemptsSweepService.sweepOnce (Testcontainers)', () => {
  let infra: StartedInfraTestContainers | undefined;
  let dockerAvailable = false;
  let client: DbClient | undefined;
  let gradingService: AttemptsGradingService | undefined;
  let sweepService: AttemptsSweepService | undefined;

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
    gradingService = new AttemptsGradingService(
      client,
      new AttemptsGradingWriteRepository(),
      new AttemptsGradingReadRepository(),
      new AttemptsGradingRepository(client),
      new AttemptsMarkingService(shortAnswerRepository),
      graceConfig(DEFAULT_GRACE_SECONDS),
    );
    sweepService = new AttemptsSweepService(
      client,
      new AttemptsSweepRepository(client),
      gradingService,
      new AttemptsReviewReadRepository(client),
      buildRealPostGradingService(client),
    );
  }, 180_000);

  afterAll(async () => {
    if (client) {
      await closeDbClient(client);
    }
    await infra?.stop();
  });

  afterEach(() => {
    vi.restoreAllMocks();
  });

  function ready(): {
    db: DbClient['db'];
    dbClient: DbClient;
    grading: AttemptsGradingService;
    sweep: AttemptsSweepService;
    databaseUrl: string;
  } {
    if (!client || !gradingService || !sweepService || !infra) {
      throw new Error('fixture not ready — a test ran without checking dockerAvailable first');
    }
    return {
      db: client.db,
      dbClient: client,
      grading: gradingService,
      sweep: sweepService,
      databaseUrl: infra.env.DATABASE_URL,
    };
  }

  /** Same helper as `attempts-grading.service.integration.test.ts`'s own `setDeadline` —
   * moves `started_at` back with the deadline so `deadline_after_start` still holds. */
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

  /** T7: same helper as `attempts-submit.service.integration.test.ts`'s own
   * `grantCertificate` — duplicated rather than imported across sibling test files, same
   * precedent this file already follows for `waitForBlockedOnLock`/`LockHoldingWriteRepository`
   * (see their own doc comments). */
  async function grantCertificate(
    db: DbClient['db'],
    testId: string,
    suffix: string,
  ): Promise<void> {
    const [template] = await db
      .insert(certificate_templates)
      .values({ name: `T7 sweep fixture template ${suffix}`, layout: {}, isSystem: false })
      .returning({ id: certificate_templates.id });
    if (!template) {
      throw new Error('certificate_templates insert returned no row');
    }
    await db
      .update(tests)
      .set({ grantsCertificate: true, certificateTemplateId: template.id })
      .where(eq(tests.id, testId));
    await db.insert(test_translations).values({
      testId,
      locale: 'uz',
      title: `T7 sweep certificate fixture title ${suffix}`,
      slug: `t7-sweep-certificate-fixture-${suffix}`,
    });
  }

  it('an untimed attempt (deadline_at IS NULL) is never swept', async (context) => {
    if (!dockerAvailable) {
      context.skip();
      return;
    }
    const { db, dbClient, sweep } = ready();

    const fixture = await seedGradingFixture(dbClient, {
      suffix: 'untimed-never-swept',
      questions: [
        {
          type: 'single_choice',
          pointsPossible: 5,
          options: [true, false],
          answer: { selectedOptionIndexes: [0] },
        },
      ],
    });
    // seedGradingFixture never sets deadline_at, so it is already NULL — asserted so a
    // future change to the fixture's default cannot silently invalidate this test.
    const [before] = await db
      .select({ deadlineAt: test_attempts.deadlineAt, status: test_attempts.status })
      .from(test_attempts)
      .where(eq(test_attempts.id, fixture.attemptId));
    expect(before?.deadlineAt).toBeNull();
    expect(before?.status).toBe('in_progress');

    const result = await sweep.sweepOnce();

    expect(result).toEqual({ due: 0, expired: 0, alreadyFinalised: 0, abandoned: 0, failed: 0 });

    const [after] = await db
      .select({ status: test_attempts.status, scorePercent: test_attempts.scorePercent })
      .from(test_attempts)
      .where(eq(test_attempts.id, fixture.attemptId));
    expect(after?.status).toBe('in_progress');
    expect(after?.scorePercent).toBeNull();
  });

  it('an in_progress attempt past its deadline is swept into expired with a real score: answered questions keep credit, the unreached question scores 0', async (context) => {
    if (!dockerAvailable) {
      context.skip();
      return;
    }
    const { db, dbClient, sweep } = ready();

    const fixture = await seedGradingFixture(dbClient, {
      suffix: 'expire-with-credit',
      passScorePercent: '10.00',
      questions: [
        {
          type: 'single_choice',
          pointsPossible: 6,
          options: [true, false],
          answer: { selectedOptionIndexes: [0] }, // answered before the deadline, correct
        },
        {
          type: 'short_answer',
          pointsPossible: 4,
          matchMode: 'exact',
          keyValue: 'parij',
          // no `answer` block — never reached before the deadline
        },
      ],
    });
    await setDeadline(db, fixture.attemptId, new Date(Date.now() - 30_000));

    const result = await sweep.sweepOnce();

    expect(result).toEqual({ due: 1, expired: 1, alreadyFinalised: 0, abandoned: 0, failed: 0 });

    // 6 / 10 possible = 60.00 — the unreached question's 4 points count toward the
    // denominator but score 0, never toward the numerator (graded, not zeroed).
    const [attemptRow] = await db
      .select({
        status: test_attempts.status,
        scorePercent: test_attempts.scorePercent,
        pointsAwarded: test_attempts.pointsAwarded,
        submittedAt: test_attempts.submittedAt,
        gradedAt: test_attempts.gradedAt,
      })
      .from(test_attempts)
      .where(eq(test_attempts.id, fixture.attemptId));
    expect(attemptRow?.status).toBe('expired');
    expect(attemptRow?.scorePercent).toBe('60.00');
    expect(attemptRow?.pointsAwarded).toBe(6);
    // Nobody pressed submit — this is the sweep.
    expect(attemptRow?.submittedAt).toBeNull();
    expect(attemptRow?.gradedAt).not.toBeNull();
  });

  it('an attempt still before its deadline is not swept', async (context) => {
    if (!dockerAvailable) {
      context.skip();
      return;
    }
    const { db, dbClient, sweep } = ready();

    const fixture = await seedGradingFixture(dbClient, {
      suffix: 'not-yet-due',
      questions: [{ type: 'single_choice', pointsPossible: 5, options: [true, false] }],
    });
    await setDeadline(db, fixture.attemptId, new Date(Date.now() + 60_000));

    const result = await sweep.sweepOnce();

    expect(result).toEqual({ due: 0, expired: 0, alreadyFinalised: 0, abandoned: 0, failed: 0 });

    const [attemptRow] = await db
      .select({ status: test_attempts.status })
      .from(test_attempts)
      .where(eq(test_attempts.id, fixture.attemptId));
    expect(attemptRow?.status).toBe('in_progress');
  });

  it('findDueAttemptIds orders by deadline_at (oldest first) and respects the batch size limit', async (context) => {
    if (!dockerAvailable) {
      context.skip();
      return;
    }
    const { db, dbClient, databaseUrl } = ready();
    const repository = new AttemptsSweepRepository(dbClient);

    // Created (and, below, given a deadline) in the REVERSE of the order the assertions
    // expect back: the row that must sort LAST (`newest`, the least-overdue deadline) is
    // both inserted and written first, and the row that must sort FIRST (`oldest`, the
    // most-overdue deadline) is inserted and written last. A prior version of this test
    // seeded in the SAME order as the expected result, so a missing `ORDER BY` could
    // still pass by coincidence — insertion/heap order and deadline order agreed by
    // accident. Reversing them means a removed `ORDER BY` has no order left to
    // accidentally agree with.
    const newest = await seedGradingFixture(dbClient, {
      suffix: 'order-newest',
      questions: [{ type: 'single_choice', pointsPossible: 1, options: [true, false] }],
    });
    const middle = await seedGradingFixture(dbClient, {
      suffix: 'order-middle',
      questions: [{ type: 'single_choice', pointsPossible: 1, options: [true, false] }],
    });
    const oldest = await seedGradingFixture(dbClient, {
      suffix: 'order-oldest',
      questions: [{ type: 'single_choice', pointsPossible: 1, options: [true, false] }],
    });
    await setDeadline(db, newest.attemptId, new Date(Date.now() - 10_000));
    await setDeadline(db, middle.attemptId, new Date(Date.now() - 20_000));
    await setDeadline(db, oldest.attemptId, new Date(Date.now() - 30_000));

    const fullBatch = await repository.findDueAttemptIds(10);
    expect(fullBatch).toEqual([oldest.attemptId, middle.attemptId, newest.attemptId]);

    const limitedBatch = await repository.findDueAttemptIds(2);
    expect(limitedBatch).toEqual([oldest.attemptId, middle.attemptId]);

    // The two assertions above alone do not pin `.orderBy(test_attempts.deadlineAt)`:
    // checked by hand against this same real Postgres, the planner chooses an Index
    // Scan on the `attempts_sweep` partial index for this WHERE + LIMIT shape, which
    // walks the index in `deadline_at` order even with NO explicit `ORDER BY` — so
    // deleting the `.orderBy()` call would still pass here by a genuine plan-level
    // coincidence, independent of the reversed insertion order above. To defeat that
    // and pin the `ORDER BY` itself, this repeats the same call over a SEPARATE
    // connection with `enable_indexscan`/`enable_bitmapscan` turned off for its
    // session — forcing a real Seq Scan, whose row order is physical heap order, not
    // `deadline_at` order. Combined with the reversed insertion order above, heap
    // order and due order now disagree, so a missing `ORDER BY` has nothing left to
    // coincide with.
    const forcedSeqScanPool = new Pool({
      connectionString: databaseUrl,
      options: '-c enable_indexscan=off -c enable_bitmapscan=off',
    });
    try {
      const forcedSeqScanClient: DbClient = {
        db: drizzle(forcedSeqScanPool, { schema }),
        pool: forcedSeqScanPool,
      };
      const forcedSeqScanRepository = new AttemptsSweepRepository(forcedSeqScanClient);

      const forcedBatch = await forcedSeqScanRepository.findDueAttemptIds(10);
      expect(forcedBatch).toEqual([oldest.attemptId, middle.attemptId, newest.attemptId]);
    } finally {
      await forcedSeqScanPool.end();
    }

    // This test only READS — clear the three attempts back out of "due" so a later
    // test's own `due` count is not inflated by these leftover in_progress rows sharing
    // the same database.
    await setDeadline(db, oldest.attemptId, null);
    await setDeadline(db, middle.attemptId, null);
    await setDeadline(db, newest.attemptId, null);
  });

  /**
   * MAJOR review finding: `finaliseAbandoned`'s `WHERE status = 'in_progress'` had no
   * direct-call test of its own — every other test in this file calls it (through
   * `sweep.sweepOnce()`) on a row that is genuinely still `in_progress`, so a deleted
   * `AND status = 'in_progress'` left every test in this file passing anyway. Same
   * parity as `attempts-grading-write.integration.test.ts`'s own
   * "finaliseAttempt: returns undefined and changes nothing when the attempt is no
   * longer in_progress" — a genuine single-connection test, not a two-connection race
   * (that precedent already has no race test either, and the task instructions say one
   * is not required here).
   */
  it('finaliseAbandoned: returns undefined and changes nothing when the attempt is no longer in_progress', async (context) => {
    if (!dockerAvailable) {
      context.skip();
      return;
    }
    const { db, dbClient } = ready();
    const repository = new AttemptsSweepRepository(dbClient);

    const fixture = await seedGradingFixture(dbClient, {
      suffix: 'finalise-abandoned-not-in-progress',
      status: 'submitted',
      questions: [{ type: 'single_choice', pointsPossible: 5, options: [true, false] }],
    });

    const finalised = await db.transaction((tx) =>
      repository.finaliseAbandoned(tx, fixture.attemptId),
    );

    expect(finalised).toBeUndefined();

    const [stored] = await db
      .select({ status: test_attempts.status, gradedAt: test_attempts.gradedAt })
      .from(test_attempts)
      .where(eq(test_attempts.id, fixture.attemptId));
    expect(stored?.status).toBe('submitted');
    expect(stored?.gradedAt).toBeNull();
  });

  it('a passing expired attempt awards points via the sweep; grading the same attempt again with trigger sweep awards nothing more', async (context) => {
    if (!dockerAvailable) {
      context.skip();
      return;
    }
    const { db, dbClient, grading, sweep } = ready();

    const fixture = await seedGradingFixture(dbClient, {
      suffix: 'sweep-award-idempotent',
      passScorePercent: '50.00',
      pointsReward: 9,
      questions: [
        {
          type: 'single_choice',
          pointsPossible: 5,
          options: [true, false],
          answer: { selectedOptionIndexes: [0] },
        },
      ],
    });
    await setDeadline(db, fixture.attemptId, new Date(Date.now() - 10_000));

    const result = await sweep.sweepOnce();
    expect(result).toEqual({ due: 1, expired: 1, alreadyFinalised: 0, abandoned: 0, failed: 0 });

    const ledgerAfterFirst = await db
      .select({ points: point_events.points, sourceId: point_events.sourceId })
      .from(point_events)
      .where(eq(point_events.sourceId, fixture.attemptId));
    expect(ledgerAfterFirst).toEqual([{ points: 9, sourceId: fixture.attemptId }]);

    // A replay of the exact call shape the sweep uses (`owner: 'unchecked'`,
    // `trigger: 'sweep'`) on the SAME already-expired attempt — the case a second sweep
    // pass, or a retried job, would produce. `idempotent_award` must make it a no-op.
    const replay = await grading.gradeAttempt({
      attemptId: fixture.attemptId,
      owner: 'unchecked',
      trigger: 'sweep',
    });
    expect(replay).toEqual({ outcome: 'already_finalised', status: 'expired' });

    const ledgerAfterReplay = await db
      .select({ id: point_events.id })
      .from(point_events)
      .where(eq(point_events.sourceId, fixture.attemptId));
    expect(ledgerAfterReplay).toHaveLength(1);
  });

  /**
   * T7 acceptance 5 — PATH PARITY: "an expired pass awards identically" (this task's own
   * instructions). A student who never pressed submit and got swept into `expired` still
   * passing must land the exact same badge + certificate + ledger rows a passing SUBMIT
   * produces (`attempts-submit.service.integration.test.ts`'s own "T7 acceptance 1+4"
   * test) — nobody reads a sweep's return value, but `user_badges`/`point_events`/
   * `certificates` must not care which caller triggered the grading write.
   */
  it('T7 acceptance 5: an expired PASSING attempt on a certificate-granting test lands the same badge + certificate + ledger rows a passing submit would', async (context) => {
    if (!dockerAvailable) {
      context.skip();
      return;
    }
    const { db, dbClient, sweep } = ready();

    const fixture = await seedGradingFixture(dbClient, {
      suffix: 'sweep-cert-badge',
      passScorePercent: '50.00',
      pointsReward: 8,
      questions: [
        {
          type: 'single_choice',
          pointsPossible: 5,
          options: [true, false],
          answer: { selectedOptionIndexes: [0] }, // answered before the deadline, correct
        },
        {
          type: 'single_choice',
          pointsPossible: 5,
          options: [true, false],
          // never reached before the deadline — scores 0, keeps this off 100% so only
          // `first-pass` fires, not `perfect-score` too (same reasoning as the submit
          // suite's own cert+badge test).
        },
      ],
    });
    await grantCertificate(db, fixture.testId, 'sweep-cert-badge');
    await setDeadline(db, fixture.attemptId, new Date(Date.now() - 10_000));

    const result = await sweep.sweepOnce();
    expect(result).toEqual({ due: 1, expired: 1, alreadyFinalised: 0, abandoned: 0, failed: 0 });

    const [attemptRow] = await db
      .select({ status: test_attempts.status, scorePercent: test_attempts.scorePercent })
      .from(test_attempts)
      .where(eq(test_attempts.id, fixture.attemptId));
    expect(attemptRow).toMatchObject({ status: 'expired', scorePercent: '50.00' });

    const ledgerRows = await db
      .select({ sourceType: point_events.sourceType, points: point_events.points })
      .from(point_events)
      .where(eq(point_events.userId, fixture.studentId));
    expect(ledgerRows).toHaveLength(2);
    expect(ledgerRows).toEqual(
      expect.arrayContaining([
        { sourceType: 'test_attempt', points: 8 },
        { sourceType: 'badge', points: 10 }, // first-pass's seeded pointsReward
      ]),
    );

    const badgeRows = await db
      .select({ id: user_badges.id })
      .from(user_badges)
      .where(eq(user_badges.userId, fixture.studentId));
    expect(badgeRows).toHaveLength(1);

    const certificateRows = await db
      .select({ id: certificates.id, attemptId: certificates.attemptId })
      .from(certificates)
      .where(eq(certificates.attemptId, fixture.attemptId));
    expect(certificateRows).toHaveLength(1);
  });

  it('a concurrent submit that wins the row lock finalises the attempt into submitted; the sweep then observes already_finalised and does not double-grade', async (context) => {
    if (!dockerAvailable) {
      context.skip();
      return;
    }
    const { db, dbClient } = ready();

    // Deadline just past — due for the sweep's select — but still inside the default
    // grace window, so a submit arriving now is genuinely "on time" and grades into
    // `submitted`. This is the real production race the task describes: both fire near
    // the same deadline.
    const fixture = await seedGradingFixture(dbClient, {
      suffix: 'submit-wins-race',
      passScorePercent: '1.00',
      pointsReward: 4,
      questions: [
        {
          type: 'single_choice',
          pointsPossible: 5,
          options: [true, false],
          answer: { selectedOptionIndexes: [0] },
        },
      ],
    });
    await setDeadline(db, fixture.attemptId, new Date(Date.now() - 2_000));

    const holdingWriteRepository = new LockHoldingWriteRepository();
    const submitService = new AttemptsGradingService(
      dbClient,
      holdingWriteRepository,
      new AttemptsGradingReadRepository(),
      new AttemptsGradingRepository(dbClient),
      new AttemptsMarkingService(new AttemptsShortAnswerMarkingRepository()),
      graceConfig(DEFAULT_GRACE_SECONDS),
    );
    // The sweep side uses the NORMAL (unblocked) write repository — it must genuinely
    // queue behind the submit's row lock, not behind an artificial pause of its own.
    // The submit wins this race (asserted below), so `gradeAttempt` returns
    // `already_finalised` for the sweep and `runPostGrading` is never reached — a real
    // `AttemptsPostGradingService` is unneeded here, but the constructor still needs one.
    const raceSweepService = new AttemptsSweepService(
      dbClient,
      new AttemptsSweepRepository(dbClient),
      new AttemptsGradingService(
        dbClient,
        new AttemptsGradingWriteRepository(),
        new AttemptsGradingReadRepository(),
        new AttemptsGradingRepository(dbClient),
        new AttemptsMarkingService(new AttemptsShortAnswerMarkingRepository()),
        graceConfig(DEFAULT_GRACE_SECONDS),
      ),
      new AttemptsReviewReadRepository(dbClient),
      buildRealPostGradingService(dbClient),
    );

    const submitPromise = submitService.gradeAttempt({
      attemptId: fixture.attemptId,
      owner: 'unchecked',
      trigger: 'submit',
    });

    let sweepSettled = false;
    let sweepPromise: ReturnType<typeof raceSweepService.sweepOnce> | undefined;

    try {
      await waitUntil(() => holdingWriteRepository.hasAcquiredLock());

      sweepPromise = raceSweepService.sweepOnce().then((result) => {
        sweepSettled = true;
        return result;
      });

      await waitForBlockedOnLock(dbClient.db);
      expect(sweepSettled).toBe(false);
    } finally {
      holdingWriteRepository.release();
    }

    const [submitResult, sweepResult] = await Promise.all([submitPromise, sweepPromise!]);

    expect(submitResult).toMatchObject({ outcome: 'graded', status: 'submitted' });
    expect(sweepResult).toEqual({
      due: 1,
      expired: 0,
      alreadyFinalised: 1,
      abandoned: 0,
      failed: 0,
    });

    const [attemptRow] = await db
      .select({ status: test_attempts.status, submittedAt: test_attempts.submittedAt })
      .from(test_attempts)
      .where(eq(test_attempts.id, fixture.attemptId));
    expect(attemptRow?.status).toBe('submitted');
    expect(attemptRow?.submittedAt).not.toBeNull();

    // Exactly one award — the sweep's already_finalised branch awarded nothing.
    const ledger = await db
      .select({ id: point_events.id })
      .from(point_events)
      .where(eq(point_events.sourceId, fixture.attemptId));
    expect(ledger).toHaveLength(1);
  });

  it('an ungradeable attempt (a corrupted frozen snapshot) becomes abandoned with a NULL score, and the failure is logged', async (context) => {
    if (!dockerAvailable) {
      context.skip();
      return;
    }
    const { db, dbClient, sweep } = ready();

    const errorSpy = vi.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);

    const fixture = await seedGradingFixture(dbClient, {
      suffix: 'abandon-ungradeable',
      questions: [
        {
          type: 'single_choice',
          pointsPossible: 5,
          // Corrupted snapshot: frozen options exist but NONE is marked correct —
          // `gradeAttempt` refuses to grade this loudly (GradingCorrectOptionsMissingError)
          // rather than award full marks to a cleared answer.
          options: [false, false],
          answer: { selectedOptionIndexes: [] },
        },
      ],
    });
    await setDeadline(db, fixture.attemptId, new Date(Date.now() - 5_000));

    const result = await sweep.sweepOnce();

    expect(result).toEqual({ due: 1, expired: 0, alreadyFinalised: 0, abandoned: 1, failed: 0 });
    expect(errorSpy).toHaveBeenCalledTimes(1);
    expect(errorSpy.mock.calls[0]?.[0]).toContain(fixture.attemptId);

    const [attemptRow] = await db
      .select({
        status: test_attempts.status,
        scorePercent: test_attempts.scorePercent,
        pointsAwarded: test_attempts.pointsAwarded,
        passed: test_attempts.passed,
        submittedAt: test_attempts.submittedAt,
        gradedAt: test_attempts.gradedAt,
      })
      .from(test_attempts)
      .where(eq(test_attempts.id, fixture.attemptId));
    expect(attemptRow?.status).toBe('abandoned');
    expect(attemptRow?.scorePercent).toBeNull();
    expect(attemptRow?.pointsAwarded).toBeNull();
    expect(attemptRow?.passed).toBeNull();
    expect(attemptRow?.submittedAt).toBeNull();
    expect(attemptRow?.gradedAt).not.toBeNull();

    const ledger = await db
      .select({ id: point_events.id })
      .from(point_events)
      .where(eq(point_events.sourceId, fixture.attemptId));
    expect(ledger).toHaveLength(0);
  });
});
