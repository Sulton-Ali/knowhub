import fs from 'node:fs';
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
const MIGRATIONS_FOLDER = path.join(__dirname, '../../../drizzle');
const MIGRATION_SQL_PATH = path.join(MIGRATIONS_FOLDER, '0009_equal_harrier.sql');

function pgErrorOf(caught: unknown): { code?: string; constraint?: string } | undefined {
  return (caught as { cause?: { code?: string; constraint?: string } } | undefined)?.cause;
}

/**
 * The name drizzle-kit generated for `UNIQUE (test_id, user_id, attempt_no)` — read out of
 * the committed migration rather than hand-typed, so this test fails loudly if the
 * generated name ever drifts instead of silently asserting the wrong string.
 */
function readAttemptNoUniqueConstraintName(): string {
  const sql = fs.readFileSync(MIGRATION_SQL_PATH, 'utf8');
  const match = /CONSTRAINT "([^"]+)" UNIQUE\("test_id","user_id","attempt_no"\)/.exec(sql);
  if (!match?.[1]) {
    throw new Error(
      `could not find the test_attempts (test_id, user_id, attempt_no) unique constraint name in ${MIGRATION_SQL_PATH}`,
    );
  }
  return match[1];
}

/**
 * See docs/04-DATA-MODEL.md § 7 — Attempts, § 8 — point_events.
 *
 * `one_active_attempt_per_test` is a partial unique index doing concurrency control that
 * a service-layer check cannot do safely. But it is not the only unique constraint a
 * concurrent attempt-creation race can hit: `test_attempts` also has a table-wide
 * `UNIQUE (test_id, user_id, attempt_no)`. A real service computing `attempt_no = MAX + 1`
 * at READ COMMITTED can hand two concurrent transactions the *same* number, in which case
 * Postgres reports the table-wide unique (lower OID, created by `CREATE TABLE`), not the
 * partial index created afterwards — and the same table-wide unique is also what fires,
 * on its own, when a stale `MAX` collides with an attempt that is no longer `in_progress`.
 * Three tests below cover the three distinct shapes so a `23505` handler in `attempts`
 * (T4) does not map a retryable attempt_no collision onto `409 ATTEMPT_ALREADY_ACTIVE`.
 *
 * `idempotent_award` on `point_events` is `UNIQUE NULLS NOT DISTINCT`; plain UNIQUE would
 * let two NULL `source_id` rows for the same (user_id, source_type) through, which defeats
 * idempotent manual grants.
 */
describe('attempts and point_events (Testcontainers)', () => {
  let infra: StartedInfraTestContainers | undefined;
  let dockerAvailable = false;
  let client: DbClient | undefined;
  let testId: string;
  let userId: string;
  let raceUserId: string;
  let staleUserId: string;
  let attemptNoUniqueConstraintName: string;

  async function insertTestStudent(id: string, email: string): Promise<string> {
    if (!client) {
      throw new Error('client not initialised');
    }
    const [user] = await client.db
      .insert(auth_user)
      .values({ id, name: id, email })
      .returning({ id: auth_user.id });
    if (!user) {
      throw new Error(`failed to insert test auth_user ${id}`);
    }
    return user.id;
  }

  beforeAll(async () => {
    dockerAvailable = await isContainerRuntimeAvailable();
    if (!dockerAvailable) {
      return;
    }

    attemptNoUniqueConstraintName = readAttemptNoUniqueConstraintName();

    infra = await startInfraTestContainers();
    client = createDbClient(infra.env.DATABASE_URL);
    await migrate(client.db, { migrationsFolder: MIGRATIONS_FOLDER });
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

    userId = await insertTestStudent('attempts-test-student', 'attempts-test-student@example.com');
    raceUserId = await insertTestStudent(
      'attempts-test-student-race',
      'attempts-test-student-race@example.com',
    );
    staleUserId = await insertTestStudent(
      'attempts-test-student-stale',
      'attempts-test-student-stale@example.com',
    );
  }, 180_000);

  afterAll(async () => {
    if (client) {
      await closeDbClient(client);
    }
    await infra?.stop();
  });

  it('partial index alone blocks a second in_progress attempt when attempt_no differs', async (context) => {
    if (!dockerAvailable || !client) {
      context.skip();
      return;
    }

    // attempt_no differs (1 vs 2), so the table-wide UNIQUE(test_id, user_id, attempt_no)
    // cannot fire here — this isolates one_active_attempt_per_test on its own.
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

  it('production race: same attempt_no from concurrent inserts violates the attempt_no unique, not the partial index', async (context) => {
    if (!dockerAvailable || !client) {
      context.skip();
      return;
    }

    // This is the shape a service computing `attempt_no = MAX + 1` at READ COMMITTED
    // actually produces under concurrency: both transactions compute the same next
    // attempt_no. Both the table-wide UNIQUE(test_id, user_id, attempt_no) and the
    // partial one_active_attempt_per_test index have a matching row here — Postgres
    // reports the table-wide unique because it has the lower OID (created first, by
    // CREATE TABLE, before the partial index).
    const results = await Promise.allSettled([
      client.db
        .insert(test_attempts)
        .values({
          testId,
          userId: raceUserId,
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
          userId: raceUserId,
          attemptNo: 1,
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
    expect(pgError?.constraint).toBe(attemptNoUniqueConstraintName);
    expect(pgError?.constraint).not.toBe('one_active_attempt_per_test');
  });

  it('stale MAX: reusing attempt_no after the prior attempt is no longer in_progress violates the attempt_no unique, not the partial index', async (context) => {
    if (!dockerAvailable || !client) {
      context.skip();
      return;
    }

    const [priorAttempt] = await client.db
      .insert(test_attempts)
      .values({
        testId,
        userId: staleUserId,
        attemptNo: 1,
        status: 'submitted',
        locale: 'uz',
        pointsPossible: 10,
        scorePercent: '100.00',
        passed: true,
      })
      .returning({ id: test_attempts.id });
    expect(priorAttempt).toBeDefined();

    // The prior attempt is 'submitted', so the partial index (WHERE status = 'in_progress')
    // has no row for this (test_id, user_id) and does not apply at all. A caller that
    // recomputed `attempt_no = MAX + 1` from a stale read and reused attempt_no 1 anyway
    // hits ONLY the table-wide unique. This is a transient condition — the caller should
    // retry with a fresh MAX, not treat it as "you already have an attempt open". T4 must
    // not map this 23505 onto 409 ATTEMPT_ALREADY_ACTIVE.
    let caught: unknown;
    try {
      await client.db.insert(test_attempts).values({
        testId,
        userId: staleUserId,
        attemptNo: 1,
        status: 'in_progress',
        locale: 'uz',
        pointsPossible: 10,
      });
    } catch (error) {
      caught = error;
    }

    const pgError = pgErrorOf(caught);
    expect(pgError?.code).toBe('23505');
    expect(pgError?.constraint).toBe(attemptNoUniqueConstraintName);
    expect(pgError?.constraint).not.toBe('one_active_attempt_per_test');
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
