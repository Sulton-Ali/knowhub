import { randomUUID } from 'node:crypto';

import type { PointSource } from '@knowhub/contracts';

import type { DbClient } from '../db/client';
import { tests } from '../db/schema/assessment.schema';
import { point_events } from '../db/schema/scoring.schema';
import { categories } from '../db/schema/taxonomy.schema';

/** Test-only fixture helpers for `leaderboard`'s Testcontainers suites. Deliberately
 * separate from `scoring-test-fixtures.ts`: `ScoringRebuildRepository`'s fixtures always
 * pick the seed's first category and never control `point_events.created_at`, but the
 * leaderboard materialisation tests need MULTIPLE distinct categories (to prove category
 * isolation) and explicit award timestamps (to pin calendar-boundary behaviour without a
 * flaky `now()`-relative fixture). */

export { insertUser } from './scoring-test-fixtures';

export async function insertCategory(client: DbClient, params: { slug: string }): Promise<string> {
  const [row] = await client.db
    .insert(categories)
    .values({ slug: params.slug })
    .returning({ id: categories.id });
  if (!row) {
    throw new Error(`failed to insert test category ${params.slug}`);
  }
  return row.id;
}

/** A minimal `tests` row against a CALLER-CHOSEN category (unlike
 * `scoring-test-fixtures.ts`'s `insertTest`, which always picks the seed's first
 * category) — needed so category/teacher-isolation tests can assert one category's
 * events never leak into another's board. */
export async function insertTestForCategory(
  client: DbClient,
  params: { categoryId: string; authorId: string },
): Promise<string> {
  const [row] = await client.db
    .insert(tests)
    .values({
      authorId: params.authorId,
      categoryId: params.categoryId,
      originalLocale: 'uz',
      questionCount: 1,
    })
    .returning({ id: tests.id });
  if (!row) {
    throw new Error('tests insert returned no row');
  }
  return row.id;
}

/** Inserts a `point_events` row at an EXPLICIT `createdAt` — the column defaults to
 * `now()`, which is useless for pinning a calendar-boundary test (an event "one second
 * before the UTC month/week boundary" needs a fixed instant, not whatever `now()` happens
 * to be on the day the test runs). */
export async function insertPointEventAt(
  client: DbClient,
  params: {
    userId: string;
    sourceType: PointSource;
    sourceId?: string | null;
    points: number;
    createdAt: Date;
  },
): Promise<void> {
  await client.db.insert(point_events).values({
    id: randomUUID(),
    userId: params.userId,
    sourceType: params.sourceType,
    sourceId: params.sourceId ?? null,
    points: params.points,
    createdAt: params.createdAt,
  });
}
