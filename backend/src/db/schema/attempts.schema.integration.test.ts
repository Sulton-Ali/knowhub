import path from 'node:path';

import { and, eq } from 'drizzle-orm';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { closeDbClient, createDbClient, type DbClient } from '../client';
import { seedDatabase } from '../seed';
import { auth_user } from './auth.schema';
import { point_events, test_attempts } from './index';
import { test_translations } from './assessment.schema';
import {
  isContainerRuntimeAvailable,
  startInfraTestContainers,
  type StartedInfraTestContainers,
} from '../../testing/infra-containers';

const SEED_DEMO_TEST_SLUG = 'seed-demo-matematika-test';

function pgErrorOf(caught: unknown): { code?: string; constraint?: string } | undefined {
  return (caught as { cause?: { code?: string; constraint?: string } } | undefined)?.cause;
}

/**
 * See docs/04-DATA-MODEL.md § 7 — Attempts, § 8 — point_events.
 *
 * `one_active_attempt_per_test` is a partial unique index doing concurrency control that
 * a service-layer check cannot do safely — it must reject a second concurrent insert even
 * when `attempt_no` differs. `idempotent_award` on `point_events` is `UNIQUE NULLS NOT
 * DISTINCT`; plain UNIQUE would let two NULL `source_id` rows for the same
 * (user_id, source_type) through, which defeats idempotent manual grants.
 */
describe('attempts and point_events (Testcontainers)', () => {
  let infra: StartedInfraTestContainers | undefined;
  let dockerAvailable = false;
  let client: DbClient | undefined;
  let testId: string;
  let userId: string;

  beforeAll(async () => {
    dockerAvailable = await isContainerRuntimeAvailable();
    if (!dockerAvailable) {
      return;
    }

    infra = await startInfraTestContainers();
    client = createDbClient(infra.env.DATABASE_URL);
    await migrate(client.db, { migrationsFolder: path.join(__dirname, '../../../drizzle') });
    await seedDatabase(client);

    const [test] = await client.db
      .select({ testId: test_translations.testId })
      .from(test_translations)
      .where(eq(test_translations.slug, SEED_DEMO_TEST_SLUG))
      .limit(1);
    if (!test) {
      throw new Error('seed demo test missing');
    }
    testId = test.testId;

    const [user] = await client.db
      .insert(auth_user)
      .values({
        id: 'attempts-test-student',
        name: 'Attempts Test Student',
        email: 'attempts-test-student@example.com',
      })
      .returning({ id: auth_user.id });
    if (!user) {
      throw new Error('failed to insert test auth_user');
    }
    userId = user.id;
  }, 180_000);

  afterAll(async () => {
    if (client) {
      await closeDbClient(client);
    }
    await infra?.stop();
  });

  it('allows exactly one concurrent in_progress attempt per (test_id, user_id)', async (context) => {
    if (!dockerAvailable || !client) {
      context.skip();
      return;
    }

    const results = await Promise.allSettled([
      client.db
        .insert(test_attempts)
        .values({
          testId,
          userId,
          attemptNo: 1,
          status: 'in_progress',
          locale: 'uz',
          pointsPossible: 10,
        })
        .returning({ id: test_attempts.id }),
      client.db
        .insert(test_attempts)
        .values({
          testId,
          userId,
          attemptNo: 2,
          status: 'in_progress',
          locale: 'uz',
          pointsPossible: 10,
        })
        .returning({ id: test_attempts.id }),
    ]);

    const fulfilled = results.filter((r) => r.status === 'fulfilled');
    const rejected = results.filter((r) => r.status === 'rejected');
    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);

    const pgError = pgErrorOf((rejected[0] as PromiseRejectedResult).reason);
    expect(pgError?.code).toBe('23505');
    expect(pgError?.constraint).toBe('one_active_attempt_per_test');

    const rows = await client.db
      .select({ id: test_attempts.id })
      .from(test_attempts)
      .where(eq(test_attempts.userId, userId));
    expect(rows).toHaveLength(1);
  });

  it('rejects a duplicate (user_id, source_type, source_id) point_events award', async (context) => {
    if (!dockerAvailable || !client) {
      context.skip();
      return;
    }

    const [attempt] = await client.db
      .select({ id: test_attempts.id })
      .from(test_attempts)
      .where(eq(test_attempts.userId, userId))
      .limit(1);
    if (!attempt) {
      throw new Error('setup attempt missing');
    }

    const [first] = await client.db
      .insert(point_events)
      .values({ userId, sourceType: 'test_attempt', sourceId: attempt.id, points: 10 })
      .returning({ id: point_events.id });
    expect(first).toBeDefined();

    let caught: unknown;
    try {
      await client.db
        .insert(point_events)
        .values({ userId, sourceType: 'test_attempt', sourceId: attempt.id, points: 10 });
    } catch (error) {
      caught = error;
    }

    const pgError = pgErrorOf(caught);
    expect(pgError?.code).toBe('23505');
    expect(pgError?.constraint).toBe('idempotent_award');
  });

  it('rejects a second NULL source_id award for the same (user_id, source_type) — NULLS NOT DISTINCT', async (context) => {
    if (!dockerAvailable || !client) {
      context.skip();
      return;
    }

    const [first] = await client.db
      .insert(point_events)
      .values({ userId, sourceType: 'manual_grant', sourceId: null, points: 5 })
      .returning({ id: point_events.id });
    expect(first).toBeDefined();

    let caught: unknown;
    try {
      await client.db
        .insert(point_events)
        .values({ userId, sourceType: 'manual_grant', sourceId: null, points: 5 });
    } catch (error) {
      caught = error;
    }

    const pgError = pgErrorOf(caught);
    expect(pgError?.code).toBe('23505');
    expect(pgError?.constraint).toBe('idempotent_award');

    const rows = await client.db
      .select({ id: point_events.id })
      .from(point_events)
      .where(and(eq(point_events.userId, userId), eq(point_events.sourceType, 'manual_grant')));
    expect(rows).toHaveLength(1);
  });
});
