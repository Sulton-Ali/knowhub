import path from 'node:path';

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
import { insertUser } from './scoring-test-fixtures';
import { LeaderboardReadRepository } from './leaderboard-read.repository';

/**
 * `LeaderboardReadRepository` against real Postgres — proves two pieces of the read query
 * that neither the HTTP-level `leaderboard.integration.test.ts` nor the materialise-side
 * `leaderboard-materialise.repository.integration.test.ts` exercise: the keyset cursor's
 * tie arm (2026-08-29 Opus review, MAJOR-1), and the `isNull(scopeId)` filter's job on the
 * `scope: 'global'` branch (2026-08-29 review, MINOR-5). Rows are inserted directly into
 * `leaderboard_entries`, bypassing `LeaderboardMaterialiseRepository`, so each test controls
 * exactly the partition shape it needs — including a shape (a corrupted row) the real
 * materialise SQL would never itself produce, but the read query must still be defensive
 * against, since nothing in the schema enforces `scope = 'global' <=> scope_id IS NULL`
 * (docs/04-DATA-MODEL.md § 8).
 */
describe('LeaderboardReadRepository (Testcontainers)', () => {
  let infra: StartedInfraTestContainers | undefined;
  let dockerAvailable = false;
  let client: DbClient | undefined;
  let repository: LeaderboardReadRepository | undefined;

  beforeAll(async () => {
    dockerAvailable = await isContainerRuntimeAvailable();
    if (!dockerAvailable) {
      return;
    }

    infra = await startInfraTestContainers();
    client = createDbClient(infra.env.DATABASE_URL);
    await migrate(client.db, { migrationsFolder: path.join(__dirname, '../../drizzle') });
    await seedDatabase(client);
    repository = new LeaderboardReadRepository(client);
  }, 180_000);

  afterAll(async () => {
    if (client) {
      await closeDbClient(client);
    }
    await infra?.stop();
  });

  function ready(): { db: DbClient['db']; dbClient: DbClient; repo: LeaderboardReadRepository } {
    if (!client || !repository) {
      throw new Error('fixture not ready — a test ran without checking dockerAvailable first');
    }
    return { db: client.db, dbClient: client, repo: repository };
  }

  async function insertEntry(
    db: DbClient['db'],
    params: {
      scope: string;
      scopeId: string | null;
      period: string;
      userId: string;
      rank: number;
      points: number;
    },
  ): Promise<void> {
    await db.insert(leaderboard_entries).values({
      scope: params.scope,
      scopeId: params.scopeId,
      period: params.period,
      userId: params.userId,
      rank: params.rank,
      points: params.points,
    });
  }

  it('walks a tie group straddling a page boundary via the (rank, userId) cursor to exhaustion, each user exactly once', async (context) => {
    if (!dockerAvailable) {
      context.skip();
      return;
    }
    const { db, dbClient, repo } = ready();
    const period = 'weekly';

    // Fixed, lexically ordered ids — the tie arm's secondary comparison is `userId`
    // ascending, so choosing ids that already sort a < b < c < d < e keeps the expected
    // walk order readable instead of depending on random UUID ordering.
    const userA = 'lb-cursor-tie-user-a';
    const userB = 'lb-cursor-tie-user-b';
    const userC = 'lb-cursor-tie-user-c';
    const userD = 'lb-cursor-tie-user-d';
    const userE = 'lb-cursor-tie-user-e';
    for (const id of [userA, userB, userC, userD, userE]) {
      await insertUser(dbClient, id);
    }

    // rank 1: a. rank 2 (TIE, three users): b, c, d. rank 5: e. With a page size of 2,
    // the rank-2 tie group straddles the page1/page2 boundary: b lands on page1 (as the
    // 2nd row), c and d land on page2 — exactly the shape that needs the tie arm
    // (`and(eq(rank, after.rank), gt(userId, after.userId))`) to keep paging through the
    // REST of a tied rank instead of jumping straight past it once `rank > after.rank`.
    await insertEntry(db, {
      scope: 'global',
      scopeId: null,
      period,
      userId: userA,
      rank: 1,
      points: 100,
    });
    await insertEntry(db, {
      scope: 'global',
      scopeId: null,
      period,
      userId: userB,
      rank: 2,
      points: 50,
    });
    await insertEntry(db, {
      scope: 'global',
      scopeId: null,
      period,
      userId: userC,
      rank: 2,
      points: 50,
    });
    await insertEntry(db, {
      scope: 'global',
      scopeId: null,
      period,
      userId: userD,
      rank: 2,
      points: 50,
    });
    await insertEntry(db, {
      scope: 'global',
      scopeId: null,
      period,
      userId: userE,
      rank: 5,
      points: 10,
    });

    const pageSize = 2;
    const seenOrder: string[] = [];
    const seenSet = new Set<string>();
    let after: { rank: number; userId: string } | undefined;

    // 10 is a generous hang guard — 5 users at a page size of 2 exhausts in 3 pages when
    // correct; a broken cursor that repeats a row forever fails the no-repeat assertion
    // below on its second visit, long before this cap would ever matter.
    for (let page = 0; page < 10; page++) {
      const rows = await repo.listEntries({
        scope: 'global',
        scopeId: undefined,
        period,
        limit: pageSize,
        after,
      });
      if (rows.length === 0) {
        break;
      }
      for (const row of rows) {
        expect(seenSet.has(row.userId)).toBe(false); // no repeat, caught the moment it happens
        seenSet.add(row.userId);
        seenOrder.push(row.userId);
      }
      const last = rows.at(-1);
      if (last === undefined) {
        break;
      }
      after = { rank: last.rank, userId: last.userId };
      if (rows.length < pageSize) {
        break;
      }
    }

    // No skip: every one of the 5 seeded users appears, in the exact (rank, userId)
    // order the repository promises.
    expect(seenOrder).toEqual([userA, userB, userC, userD, userE]);
  });

  it('scope=global returns exactly the rows with scope_id IS NULL, excluding a corrupted row that also carries scope=global', async (context) => {
    if (!dockerAvailable) {
      context.skip();
      return;
    }
    const { db, dbClient, repo } = ready();
    const period = 'monthly';

    const userX = 'lb-isnull-user-x';
    const userY = 'lb-isnull-user-y';
    const userCorrupted = 'lb-isnull-user-corrupted';
    for (const id of [userX, userY, userCorrupted]) {
      await insertUser(dbClient, id);
    }

    await insertEntry(db, {
      scope: 'global',
      scopeId: null,
      period,
      userId: userX,
      rank: 1,
      points: 100,
    });
    await insertEntry(db, {
      scope: 'global',
      scopeId: null,
      period,
      userId: userY,
      rank: 2,
      points: 50,
    });
    // A row the real `LeaderboardMaterialiseRepository` SQL would never itself write
    // (materialise always pairs `scope: 'global'` with `scope_id: NULL`) but the schema
    // does not forbid — nothing but the read query's `isNull(scopeId)` branch keeps it out
    // of a `scope=global` result. `rank: 99` also makes it obviously distinguishable from
    // the two legitimate rows if it leaks in.
    await insertEntry(db, {
      scope: 'global',
      scopeId: '00000000-0000-4000-8000-000000000001',
      period,
      userId: userCorrupted,
      rank: 99,
      points: 999,
    });

    const rows = await repo.listEntries({
      scope: 'global',
      scopeId: undefined,
      period,
      limit: 10,
    });

    expect(rows.map((row) => row.userId)).toEqual([userX, userY]);
  });
});
