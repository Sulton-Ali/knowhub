import { randomUUID } from 'node:crypto';
import path from 'node:path';

import { and, eq, isNull } from 'drizzle-orm';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { closeDbClient, createDbClient, type DbClient } from '../db/client';
import { seedDatabase } from '../db/seed';
import { leaderboard_entries } from '../db/schema/scoring.schema';
import {
  isContainerRuntimeAvailable,
  startInfraTestContainers,
  type StartedInfraTestContainers,
} from '../testing/infra-containers';
import { insertAttempt } from './scoring-test-fixtures';
import {
  insertCategory,
  insertPointEventAt,
  insertTestForCategory,
  insertUser,
} from './leaderboard-test-fixtures';
import { LeaderboardMaterialiseRepository } from './leaderboard-materialise.repository';

/**
 * `LeaderboardMaterialiseRepository` against real Postgres — proves the owner rulings
 * (2026-08-29, docs/05-API.md § Scoring and gamification / docs/04-DATA-MODEL.md § 8)
 * the SQL in `leaderboard-materialise.repository.ts` implements: per-scope attribution,
 * calendar-UTC period boundaries, `RANK()` ties, and the DELETE+INSERT swap's
 * self-healing behaviour. Every assertion compares against a value worked out BY HAND
 * from the seeded rows, not against whatever the repository happens to produce.
 */
describe('LeaderboardMaterialiseRepository (Testcontainers)', () => {
  let infra: StartedInfraTestContainers | undefined;
  let dockerAvailable = false;
  let client: DbClient | undefined;
  let repository: LeaderboardMaterialiseRepository | undefined;

  beforeAll(async () => {
    dockerAvailable = await isContainerRuntimeAvailable();
    if (!dockerAvailable) {
      return;
    }

    infra = await startInfraTestContainers();
    client = createDbClient(infra.env.DATABASE_URL);
    await migrate(client.db, { migrationsFolder: path.join(__dirname, '../../drizzle') });
    await seedDatabase(client);
    repository = new LeaderboardMaterialiseRepository(client);
  }, 180_000);

  afterAll(async () => {
    if (client) {
      await closeDbClient(client);
    }
    await infra?.stop();
  });

  function ready(): {
    db: DbClient['db'];
    dbClient: DbClient;
    repo: LeaderboardMaterialiseRepository;
  } {
    if (!client || !repository) {
      throw new Error('fixture not ready — a test ran without checking dockerAvailable first');
    }
    return { db: client.db, dbClient: client, repo: repository };
  }

  async function readEntries(
    db: DbClient['db'],
    params: { scope: string; scopeId: string | null; period: string },
  ) {
    return db
      .select()
      .from(leaderboard_entries)
      .where(
        and(
          eq(leaderboard_entries.scope, params.scope),
          eq(leaderboard_entries.period, params.period),
          params.scopeId === null
            ? isNull(leaderboard_entries.scopeId)
            : eq(leaderboard_entries.scopeId, params.scopeId),
        ),
      );
  }

  it('attribution: global includes every source type; category/teacher only test_attempt events through the right test; a second category never crosses', async (context) => {
    if (!dockerAvailable) {
      context.skip();
      return;
    }
    const { db, dbClient, repo } = ready();
    const asOf = new Date('2026-08-17T00:00:00.000Z');

    const teacherA = await insertUser(dbClient, randomUUID());
    const teacherB = await insertUser(dbClient, randomUUID());
    const studentX = await insertUser(dbClient, randomUUID());
    const studentY = await insertUser(dbClient, randomUUID());

    const categoryA = await insertCategory(dbClient, { slug: 'lb-attr-category-a' });
    const categoryB = await insertCategory(dbClient, { slug: 'lb-attr-category-b' });
    const testA = await insertTestForCategory(dbClient, {
      categoryId: categoryA,
      authorId: teacherA,
    });
    const testB = await insertTestForCategory(dbClient, {
      categoryId: categoryB,
      authorId: teacherB,
    });

    const attemptX = await insertAttempt(dbClient, {
      testId: testA,
      userId: studentX,
      attemptNo: 1,
      status: 'submitted',
      passed: true,
    });
    await insertPointEventAt(dbClient, {
      userId: studentX,
      sourceType: 'test_attempt',
      sourceId: attemptX,
      points: 20,
      createdAt: asOf,
    });
    // A badge award for the SAME student — must land in global, never category/teacher.
    await insertPointEventAt(dbClient, {
      userId: studentX,
      sourceType: 'badge',
      sourceId: null,
      points: 5,
      createdAt: asOf,
    });

    const attemptY = await insertAttempt(dbClient, {
      testId: testB,
      userId: studentY,
      attemptNo: 1,
      status: 'submitted',
      passed: true,
    });
    await insertPointEventAt(dbClient, {
      userId: studentY,
      sourceType: 'test_attempt',
      sourceId: attemptY,
      points: 30,
      createdAt: asOf,
    });

    await repo.materialise(asOf);

    const globalAllTime = await readEntries(db, {
      scope: 'global',
      scopeId: null,
      period: 'all_time',
    });
    expect(globalAllTime.find((r) => r.userId === studentX)).toMatchObject({ points: 25 }); // 20 + 5
    expect(globalAllTime.find((r) => r.userId === studentY)).toMatchObject({ points: 30 });

    const categoryAAllTime = await readEntries(db, {
      scope: 'category',
      scopeId: categoryA,
      period: 'all_time',
    });
    expect(categoryAAllTime).toEqual([expect.objectContaining({ userId: studentX, points: 20 })]);
    expect(categoryAAllTime.find((r) => r.userId === studentY)).toBeUndefined();

    const categoryBAllTime = await readEntries(db, {
      scope: 'category',
      scopeId: categoryB,
      period: 'all_time',
    });
    expect(categoryBAllTime).toEqual([expect.objectContaining({ userId: studentY, points: 30 })]);
    expect(categoryBAllTime.find((r) => r.userId === studentX)).toBeUndefined();

    const teacherAAllTime = await readEntries(db, {
      scope: 'teacher',
      scopeId: teacherA,
      period: 'all_time',
    });
    expect(teacherAAllTime).toEqual([expect.objectContaining({ userId: studentX, points: 20 })]);

    const teacherBAllTime = await readEntries(db, {
      scope: 'teacher',
      scopeId: teacherB,
      period: 'all_time',
    });
    expect(teacherBAllTime).toEqual([expect.objectContaining({ userId: studentY, points: 30 })]);
  });

  it('calendar boundaries: an event just before the UTC month/ISO-week boundary is excluded from monthly/weekly but counted in all_time', async (context) => {
    if (!dockerAvailable) {
      context.skip();
      return;
    }
    const { db, dbClient, repo } = ready();

    // 2026-08-17T00:00:00Z is a Monday (verified by hand) — the start of BOTH the
    // current ISO week and (not coincidentally chosen to be) mid-August, so it anchors
    // both boundaries this test pins.
    const asOf = new Date('2026-08-17T00:00:00.000Z');
    const monthStart = new Date('2026-08-01T00:00:00.000Z');
    const weekStart = new Date('2026-08-17T00:00:00.000Z');

    const beforeMonth = await insertUser(dbClient, randomUUID());
    const beforeWeek = await insertUser(dbClient, randomUUID());
    const atWeekStart = await insertUser(dbClient, randomUUID());

    // Just before the MONTH boundary — excluded from monthly AND weekly, counted in all_time.
    await insertPointEventAt(dbClient, {
      userId: beforeMonth,
      sourceType: 'badge',
      sourceId: null,
      points: 11,
      createdAt: new Date(monthStart.getTime() - 1),
    });
    // Just before the WEEK boundary but still in August — excluded from weekly only.
    await insertPointEventAt(dbClient, {
      userId: beforeWeek,
      sourceType: 'badge',
      sourceId: null,
      points: 13,
      createdAt: new Date(weekStart.getTime() - 1),
    });
    // Exactly at the week start — boundary is inclusive (>=), so this counts in weekly too.
    await insertPointEventAt(dbClient, {
      userId: atWeekStart,
      sourceType: 'badge',
      sourceId: null,
      points: 17,
      createdAt: weekStart,
    });

    await repo.materialise(asOf);

    const monthly = await readEntries(db, { scope: 'global', scopeId: null, period: 'monthly' });
    const weekly = await readEntries(db, { scope: 'global', scopeId: null, period: 'weekly' });
    const allTime = await readEntries(db, { scope: 'global', scopeId: null, period: 'all_time' });

    expect(monthly.find((r) => r.userId === beforeMonth)).toBeUndefined();
    expect(weekly.find((r) => r.userId === beforeMonth)).toBeUndefined();
    expect(allTime.find((r) => r.userId === beforeMonth)).toMatchObject({ points: 11 });

    expect(monthly.find((r) => r.userId === beforeWeek)).toMatchObject({ points: 13 });
    expect(weekly.find((r) => r.userId === beforeWeek)).toBeUndefined();
    expect(allTime.find((r) => r.userId === beforeWeek)).toMatchObject({ points: 13 });

    expect(monthly.find((r) => r.userId === atWeekStart)).toMatchObject({ points: 17 });
    expect(weekly.find((r) => r.userId === atWeekStart)).toMatchObject({ points: 17 });
    expect(allTime.find((r) => r.userId === atWeekStart)).toMatchObject({ points: 17 });
  });

  it('RANK() ties: two equal-point users share a rank, and the next distinct score skips to rank 3', async (context) => {
    if (!dockerAvailable) {
      context.skip();
      return;
    }
    const { db, dbClient, repo } = ready();
    const asOf = new Date('2026-08-17T00:00:00.000Z');

    const first = await insertUser(dbClient, randomUUID());
    const second = await insertUser(dbClient, randomUUID());
    const third = await insertUser(dbClient, randomUUID());

    await insertPointEventAt(dbClient, {
      userId: first,
      sourceType: 'badge',
      sourceId: null,
      points: 50,
      createdAt: asOf,
    });
    await insertPointEventAt(dbClient, {
      userId: second,
      sourceType: 'badge',
      sourceId: null,
      points: 50,
      createdAt: asOf,
    });
    await insertPointEventAt(dbClient, {
      userId: third,
      sourceType: 'badge',
      sourceId: null,
      points: 40,
      createdAt: asOf,
    });

    await repo.materialise(asOf);

    const rows = await readEntries(db, { scope: 'global', scopeId: null, period: 'all_time' });
    const byUser = new Map(rows.map((r) => [r.userId, r]));

    expect(byUser.get(first)?.rank).toBe(1);
    expect(byUser.get(second)?.rank).toBe(1);
    expect(byUser.get(third)?.rank).toBe(3); // RANK(), not DENSE_RANK() — the tie consumes rank 2.
  });

  it('materialise is idempotent, and a user whose only qualifying weekly event ages out of the period disappears from it on the next run', async (context) => {
    if (!dockerAvailable) {
      context.skip();
      return;
    }
    const { db, dbClient, repo } = ready();

    const weekOneStart = new Date('2026-08-17T00:00:00.000Z'); // Monday
    const user = await insertUser(dbClient, randomUUID());

    await insertPointEventAt(dbClient, {
      userId: user,
      sourceType: 'badge',
      sourceId: null,
      points: 9,
      createdAt: weekOneStart,
    });

    await repo.materialise(weekOneStart);
    const firstRun = await readEntries(db, { scope: 'global', scopeId: null, period: 'weekly' });
    expect(firstRun.find((r) => r.userId === user)).toMatchObject({ points: 9 });

    // Re-run with the SAME asOf and unchanged source data — idempotent: identical rows.
    await repo.materialise(weekOneStart);
    const secondRun = await readEntries(db, { scope: 'global', scopeId: null, period: 'weekly' });
    expect(secondRun.find((r) => r.userId === user)).toMatchObject({ points: 9 });
    expect(secondRun).toHaveLength(firstRun.length);

    // Move `asOf` one week forward — the user's only point_events row now falls in the
    // PREVIOUS week, so it no longer qualifies for the (new) current week's partition.
    // Without the DELETE half of the swap, a stale row would survive here forever.
    const weekTwoStart = new Date(weekOneStart.getTime() + 7 * 24 * 60 * 60 * 1000);
    await repo.materialise(weekTwoStart);
    const thirdRun = await readEntries(db, { scope: 'global', scopeId: null, period: 'weekly' });
    expect(thirdRun.find((r) => r.userId === user)).toBeUndefined();

    // The all_time partition never loses the user — a lower bound of NULL never ages out.
    const allTime = await readEntries(db, { scope: 'global', scopeId: null, period: 'all_time' });
    expect(allTime.find((r) => r.userId === user)).toMatchObject({ points: 9 });
  });

  it('negative-sum users are still ranked, at the bottom of the partition', async (context) => {
    if (!dockerAvailable) {
      context.skip();
      return;
    }
    const { db, dbClient, repo } = ready();
    const asOf = new Date('2026-08-17T00:00:00.000Z');

    const positive = await insertUser(dbClient, randomUUID());
    const negative = await insertUser(dbClient, randomUUID());

    await insertPointEventAt(dbClient, {
      userId: positive,
      sourceType: 'badge',
      sourceId: null,
      points: 10,
      createdAt: asOf,
    });
    // A net-negative user: one award, then a bigger penalty.
    await insertPointEventAt(dbClient, {
      userId: negative,
      sourceType: 'badge',
      sourceId: null,
      points: 3,
      createdAt: asOf,
    });
    await insertPointEventAt(dbClient, {
      userId: negative,
      sourceType: 'penalty',
      sourceId: null,
      points: -8,
      createdAt: asOf,
    });

    await repo.materialise(asOf);

    const rows = await readEntries(db, { scope: 'global', scopeId: null, period: 'all_time' });
    const byUser = new Map(rows.map((r) => [r.userId, r]));

    expect(byUser.get(negative)).toMatchObject({ points: -5 }); // 3 + (-8)
    expect(byUser.get(positive)?.rank).toBeLessThan(byUser.get(negative)!.rank);
  });
});
