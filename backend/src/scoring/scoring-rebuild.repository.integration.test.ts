import path from 'node:path';

import { eq } from 'drizzle-orm';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { closeDbClient, createDbClient, type DbClient } from '../db/client';
import { seedDatabase } from '../db/seed';
import { certificates } from '../db/schema/certificates.schema';
import { user_stats } from '../db/schema/scoring.schema';
import {
  isContainerRuntimeAvailable,
  startInfraTestContainers,
  type StartedInfraTestContainers,
} from '../testing/infra-containers';
import {
  insertAttempt,
  insertCertificate,
  insertCertificateTemplate,
  insertPointEvent,
  insertTest,
  insertUser,
} from './scoring-test-fixtures';
import { ScoringRebuildRepository } from './scoring-rebuild.repository';

/**
 * `ScoringRebuildRepository` against real Postgres — the roadmap's Phase 6 Done-when
 * clause: "`scoring.rebuild` reproduces every user's total exactly." Every assertion here
 * compares against a value computed BY HAND from the seeded rows, not against whatever the
 * repository happens to produce, so a wrong SQL statement genuinely fails a NAMED
 * assertion rather than passing by agreeing with itself.
 */
describe('ScoringRebuildRepository (Testcontainers)', () => {
  let infra: StartedInfraTestContainers | undefined;
  let dockerAvailable = false;
  let client: DbClient | undefined;
  let repository: ScoringRebuildRepository | undefined;

  beforeAll(async () => {
    dockerAvailable = await isContainerRuntimeAvailable();
    if (!dockerAvailable) {
      return;
    }

    infra = await startInfraTestContainers();
    client = createDbClient(infra.env.DATABASE_URL);
    await migrate(client.db, { migrationsFolder: path.join(__dirname, '../../drizzle') });
    await seedDatabase(client);
    repository = new ScoringRebuildRepository(client);
  }, 180_000);

  afterAll(async () => {
    if (client) {
      await closeDbClient(client);
    }
    await infra?.stop();
  });

  function ready(): { db: DbClient['db']; dbClient: DbClient; repo: ScoringRebuildRepository } {
    if (!client || !repository) {
      throw new Error('fixture not ready — a test ran without checking dockerAvailable first');
    }
    return { db: client.db, dbClient: client, repo: repository };
  }

  async function readStats(db: DbClient['db'], userId: string) {
    const [row] = await db.select().from(user_stats).where(eq(user_stats.userId, userId));
    return row;
  }

  async function corruptStats(
    db: DbClient['db'],
    userId: string,
    values: {
      totalPoints: number;
      testsAttempted: number;
      testsPassed: number;
      certificatesCount: number;
      currentStreakDays?: number;
      longestStreakDays?: number;
      lastActiveDate?: string | null;
    },
  ): Promise<void> {
    await db
      .insert(user_stats)
      .values({
        userId,
        totalPoints: values.totalPoints,
        testsAttempted: values.testsAttempted,
        testsPassed: values.testsPassed,
        certificatesCount: values.certificatesCount,
        currentStreakDays: values.currentStreakDays ?? 0,
        longestStreakDays: values.longestStreakDays ?? 0,
        lastActiveDate: values.lastActiveDate ?? null,
      })
      .onConflictDoUpdate({
        target: user_stats.userId,
        set: {
          totalPoints: values.totalPoints,
          testsAttempted: values.testsAttempted,
          testsPassed: values.testsPassed,
          certificatesCount: values.certificatesCount,
        },
      });
  }

  it('rebuildAll reproduces exact totals: a retake (1 fail + 2 passes on ONE test) counts the test once but awards points twice, a revoked certificate is excluded, and an unrelated user is unaffected', async (context) => {
    if (!dockerAvailable) {
      context.skip();
      return;
    }
    const { db, dbClient, repo } = ready();

    // --- User A: the retake + certificates fixture -------------------------------------
    const teacherA = await insertUser(dbClient, 'rebuild-teacher-a');
    const studentA = await insertUser(dbClient, 'rebuild-student-a');
    const testA = await insertTest(dbClient, {
      suffix: 'retake',
      authorId: teacherA,
      pointsReward: 10,
    });
    // Attempt 1: fails. No point_events row (grading only awards on a pass).
    await insertAttempt(dbClient, {
      testId: testA,
      userId: studentA,
      attemptNo: 1,
      status: 'submitted',
      passed: false,
    });
    // Attempt 2: passes (submitted).
    const attemptA2 = await insertAttempt(dbClient, {
      testId: testA,
      userId: studentA,
      attemptNo: 2,
      status: 'submitted',
      passed: true,
    });
    await insertPointEvent(dbClient, {
      userId: studentA,
      sourceType: 'test_attempt',
      sourceId: attemptA2,
      points: 10,
    });
    // Attempt 3: passes too, but via the SWEEP (expired, not submitted) — same test,
    // same source_id rule (the attempt id), so it awards its OWN 10 points.
    const attemptA3 = await insertAttempt(dbClient, {
      testId: testA,
      userId: studentA,
      attemptNo: 3,
      status: 'expired',
      passed: true,
    });
    await insertPointEvent(dbClient, {
      userId: studentA,
      sourceType: 'test_attempt',
      sourceId: attemptA3,
      points: 10,
    });
    // A non-test award, to prove total_points sums ACROSS source types, not just
    // test_attempt rows.
    await insertPointEvent(dbClient, {
      userId: studentA,
      sourceType: 'badge',
      sourceId: null,
      points: 5,
    });
    // An in_progress attempt on a SECOND test — ungraded, must not count toward either
    // counter.
    const testAUngraded = await insertTest(dbClient, {
      suffix: 'retake-ungraded',
      authorId: teacherA,
    });
    await insertAttempt(dbClient, {
      testId: testAUngraded,
      userId: studentA,
      attemptNo: 1,
      status: 'in_progress',
    });
    // Two certificates: one revoked (excluded), one live.
    const templateA = await insertCertificateTemplate(dbClient, { ownerId: teacherA });
    await insertCertificate(dbClient, {
      userId: studentA,
      issuedBy: teacherA,
      templateId: templateA,
      revoked: true,
    });
    await insertCertificate(dbClient, {
      userId: studentA,
      issuedBy: teacherA,
      templateId: templateA,
    });

    // --- User B: unrelated — proves the aggregation does not cross users ---------------
    const teacherB = await insertUser(dbClient, 'rebuild-teacher-b');
    const studentB = await insertUser(dbClient, 'rebuild-student-b');
    const testB = await insertTest(dbClient, {
      suffix: 'unrelated',
      authorId: teacherB,
      pointsReward: 7,
    });
    const attemptB1 = await insertAttempt(dbClient, {
      testId: testB,
      userId: studentB,
      attemptNo: 1,
      status: 'submitted',
      passed: true,
    });
    await insertPointEvent(dbClient, {
      userId: studentB,
      sourceType: 'test_attempt',
      sourceId: attemptB1,
      points: 7,
    });

    // Corrupt BOTH users' user_stats with values that agree with NEITHER the ledger NOR
    // each other, so a rebuild that silently no-ops or swaps rows is visible.
    await corruptStats(db, studentA, {
      totalPoints: 999,
      testsAttempted: 999,
      testsPassed: 999,
      certificatesCount: 999,
    });
    await corruptStats(db, studentB, {
      totalPoints: 111,
      testsAttempted: 111,
      testsPassed: 111,
      certificatesCount: 111,
    });

    const result = await repo.rebuildAll();
    expect(result.usersUpdated).toBeGreaterThanOrEqual(2);

    const statsA = await readStats(db, studentA);
    expect(statsA).toMatchObject({
      totalPoints: 25, // 10 + 10 + 5
      testsAttempted: 1, // testA only — testAUngraded is still in_progress
      testsPassed: 1, // testA counted ONCE despite 2 passing attempts
      certificatesCount: 1, // the revoked one excluded
    });

    const statsB = await readStats(db, studentB);
    expect(statsB).toMatchObject({
      totalPoints: 7,
      testsAttempted: 1,
      testsPassed: 1,
      certificatesCount: 0,
    });
  });

  it('an expired-but-passed attempt counts identically to a submitted one, in both counters and the award', async (context) => {
    if (!dockerAvailable) {
      context.skip();
      return;
    }
    const { db, dbClient, repo } = ready();

    const teacher = await insertUser(dbClient, 'rebuild-teacher-parity');
    const submittedStudent = await insertUser(dbClient, 'rebuild-student-submitted');
    const expiredStudent = await insertUser(dbClient, 'rebuild-student-expired');

    const submittedTest = await insertTest(dbClient, {
      suffix: 'parity-submitted',
      authorId: teacher,
      pointsReward: 8,
    });
    const submittedAttempt = await insertAttempt(dbClient, {
      testId: submittedTest,
      userId: submittedStudent,
      attemptNo: 1,
      status: 'submitted',
      passed: true,
    });
    await insertPointEvent(dbClient, {
      userId: submittedStudent,
      sourceType: 'test_attempt',
      sourceId: submittedAttempt,
      points: 8,
    });

    const expiredTest = await insertTest(dbClient, {
      suffix: 'parity-expired',
      authorId: teacher,
      pointsReward: 8,
    });
    const expiredAttempt = await insertAttempt(dbClient, {
      testId: expiredTest,
      userId: expiredStudent,
      attemptNo: 1,
      status: 'expired',
      passed: true,
    });
    await insertPointEvent(dbClient, {
      userId: expiredStudent,
      sourceType: 'test_attempt',
      sourceId: expiredAttempt,
      points: 8,
    });

    await repo.rebuildAll();

    const submittedStats = await readStats(db, submittedStudent);
    const expiredStats = await readStats(db, expiredStudent);
    expect(expiredStats).toMatchObject({
      totalPoints: submittedStats?.totalPoints,
      testsAttempted: submittedStats?.testsAttempted,
      testsPassed: submittedStats?.testsPassed,
    });
    expect(expiredStats).toMatchObject({ totalPoints: 8, testsAttempted: 1, testsPassed: 1 });
  });

  it('rebuildForUser rebuilds exactly the given user, resets a user with NO activity to genuine zeros, and leaves other users untouched', async (context) => {
    if (!dockerAvailable) {
      context.skip();
      return;
    }
    const { db, dbClient, repo } = ready();

    const teacher = await insertUser(dbClient, 'rebuild-per-user-teacher');
    const activeStudent = await insertUser(dbClient, 'rebuild-per-user-active');
    const idleStudent = await insertUser(dbClient, 'rebuild-per-user-idle');
    const bystander = await insertUser(dbClient, 'rebuild-per-user-bystander');

    const test = await insertTest(dbClient, {
      suffix: 'per-user',
      authorId: teacher,
      pointsReward: 12,
    });
    const attempt = await insertAttempt(dbClient, {
      testId: test,
      userId: activeStudent,
      attemptNo: 1,
      status: 'submitted',
      passed: true,
    });
    await insertPointEvent(dbClient, {
      userId: activeStudent,
      sourceType: 'test_attempt',
      sourceId: attempt,
      points: 12,
    });

    // `idleStudent` has NO point_events/test_attempts/certificates rows at all, but a
    // stale `user_stats` row claiming otherwise.
    await corruptStats(db, idleStudent, {
      totalPoints: 50,
      testsAttempted: 3,
      testsPassed: 2,
      certificatesCount: 1,
    });
    // `bystander` is corrupted too, to prove a per-user rebuild does not touch them.
    await corruptStats(db, bystander, {
      totalPoints: 42,
      testsAttempted: 4,
      testsPassed: 4,
      certificatesCount: 4,
    });
    await corruptStats(db, activeStudent, {
      totalPoints: 0,
      testsAttempted: 0,
      testsPassed: 0,
      certificatesCount: 0,
    });

    await repo.rebuildForUser(activeStudent);
    await repo.rebuildForUser(idleStudent);

    expect(await readStats(db, activeStudent)).toMatchObject({
      totalPoints: 12,
      testsAttempted: 1,
      testsPassed: 1,
      certificatesCount: 0,
    });
    // Unlike rebuildAll (which leaves a no-activity user's row untouched — see the next
    // test), rebuildForUser ALWAYS resets the one user it is asked for.
    expect(await readStats(db, idleStudent)).toMatchObject({
      totalPoints: 0,
      testsAttempted: 0,
      testsPassed: 0,
      certificatesCount: 0,
    });
    // Untouched — still carrying the corrupted values, proving rebuildForUser scoped its
    // write to the one userId it was given.
    expect(await readStats(db, bystander)).toMatchObject({
      totalPoints: 42,
      testsAttempted: 4,
      testsPassed: 4,
      certificatesCount: 4,
    });
  });

  it('rebuildForUser resets the 4 recomputed columns without touching the streak columns (out of Phase 6)', async (context) => {
    if (!dockerAvailable) {
      context.skip();
      return;
    }
    const { db, dbClient, repo } = ready();

    const teacher = await insertUser(dbClient, 'rebuild-streak-teacher');
    const student = await insertUser(dbClient, 'rebuild-streak-student');
    const test = await insertTest(dbClient, {
      suffix: 'streak',
      authorId: teacher,
      pointsReward: 3,
    });
    const attempt = await insertAttempt(dbClient, {
      testId: test,
      userId: student,
      attemptNo: 1,
      status: 'submitted',
      passed: true,
    });
    await insertPointEvent(dbClient, {
      userId: student,
      sourceType: 'test_attempt',
      sourceId: attempt,
      points: 3,
    });

    await corruptStats(db, student, {
      totalPoints: 0,
      testsAttempted: 0,
      testsPassed: 0,
      certificatesCount: 0,
      currentStreakDays: 7,
      longestStreakDays: 14,
      lastActiveDate: '2026-01-15',
    });

    await repo.rebuildForUser(student);

    const stats = await readStats(db, student);
    expect(stats).toMatchObject({ totalPoints: 3, testsAttempted: 1, testsPassed: 1 });
    // A rebuild recomputes only what docs/04-DATA-MODEL.md § 8 says it does; streaks are a
    // later phase's job and must survive a rebuild unchanged.
    expect(stats?.currentStreakDays).toBe(7);
    expect(stats?.longestStreakDays).toBe(14);
    expect(stats?.lastActiveDate).toBe('2026-01-15');
  });

  it('rebuildAll refreshes a SHRINKING user: revoking their only certificate zeroes an already-written row instead of leaving it stale', async (context) => {
    if (!dockerAvailable) {
      context.skip();
      return;
    }
    const { db, dbClient, repo } = ready();

    const teacher = await insertUser(dbClient, 'rebuild-shrink-teacher');
    const student = await insertUser(dbClient, 'rebuild-shrink-student');
    const template = await insertCertificateTemplate(dbClient, { ownerId: teacher });
    const certId = await insertCertificate(dbClient, {
      userId: student,
      issuedBy: teacher,
      templateId: template,
    });

    // First rebuild: the student has ONLY the certificate — no point_events, no
    // test_attempts — so this pins that `certs` alone is enough to reach `target_users`.
    await repo.rebuildAll();
    expect(await readStats(db, student)).toMatchObject({
      totalPoints: 0,
      testsAttempted: 0,
      testsPassed: 0,
      certificatesCount: 1,
    });

    // Revoke the student's only certificate. Now NONE of `points`/`attempts`/`certs`
    // produces a row for this user — the only thing that still knows about them is the
    // `user_stats` row `rebuildAll` wrote a moment ago. Without the fourth `target_users`
    // UNION arm (`SELECT user_id FROM user_stats`), this user drops out of the target set
    // and `certificatesCount` stays stuck at the stale `1` forever.
    await db.update(certificates).set({ revokedAt: new Date() }).where(eq(certificates.id, certId));

    await repo.rebuildAll();
    expect(await readStats(db, student)).toMatchObject({
      totalPoints: 0,
      testsAttempted: 0,
      testsPassed: 0,
      certificatesCount: 0,
    });
  });

  it('rebuildAll never inserts a row for a user with zero activity across all three source tables', async (context) => {
    if (!dockerAvailable) {
      context.skip();
      return;
    }
    const { db, dbClient, repo } = ready();
    const ghost = await insertUser(dbClient, 'rebuild-ghost-user');

    await repo.rebuildAll();

    expect(await readStats(db, ghost)).toBeUndefined();
  });
});
