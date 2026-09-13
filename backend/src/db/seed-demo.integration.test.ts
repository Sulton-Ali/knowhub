import path from 'node:path';

import { eq, sql } from 'drizzle-orm';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { validEnvFixture } from '../config/env.schema';
import {
  isContainerRuntimeAvailable,
  startInfraTestContainers,
  type StartedInfraTestContainers,
} from '../testing/infra-containers';
import { closeDbClient, createDbClient, type DbClient } from './client';
import { auth_user } from './schema/auth.schema';
import { user_roles } from './schema/identity.schema';
import { seedDatabase } from './seed';
import { seedDemoDatabase } from './seed-demo';

const KEY_TABLES = [
  'auth_user',
  'user_profiles',
  'user_roles',
  'teacher_applications',
  'categories',
  'tags',
  'content_items',
  'content_translations',
  'library_items',
  'moderation_reviews',
  'reports',
  'question_banks',
  'questions',
  'tests',
  'learning_paths',
  'test_attempts',
  'point_events',
  'user_badges',
  'certificates',
  'notifications',
  'audit_log',
] as const;

/** `table` only ever comes from the fixed `KEY_TABLES` list below — never external
 * input — so `sql.raw` (unparameterised) is safe here. */
async function countRows(client: DbClient, table: string): Promise<number> {
  const result = await client.db.execute<{ count: string }>(
    sql`SELECT count(*)::text AS count FROM ${sql.raw(table)}`,
  );
  return Number(result.rows[0]?.count ?? '0');
}

async function snapshotCounts(client: DbClient): Promise<Record<string, number>> {
  const out: Record<string, number> = {};
  for (const table of KEY_TABLES) {
    out[table] = await countRows(client, table);
  }
  return out;
}

const EXPECTED_ROLES: Record<string, string[]> = {
  'superadmin@knowhub.local': ['student', 'super_admin'],
  'moderator@knowhub.local': ['student', 'moderator'],
  'teacher@knowhub.local': ['student', 'teacher'],
  'teacher2@knowhub.local': ['student', 'teacher'],
  'applicant@knowhub.local': ['student'],
  'rejected@knowhub.local': ['student'],
  'student@knowhub.local': ['student'],
  'student2@knowhub.local': ['student'],
  'unverified@knowhub.local': ['student'],
};

describe('seedDemoDatabase (Testcontainers)', () => {
  let infra: StartedInfraTestContainers | undefined;
  let dockerAvailable = false;
  let client: DbClient;

  beforeAll(async () => {
    dockerAvailable = await isContainerRuntimeAvailable();
    if (!dockerAvailable) {
      return;
    }

    infra = await startInfraTestContainers();
    Object.assign(process.env, validEnvFixture, infra.env);

    client = createDbClient(process.env['DATABASE_URL']!);
    await migrate(client.db, { migrationsFolder: path.join(__dirname, '../../drizzle') });
    await seedDatabase(client);
  }, 180_000);

  afterAll(async () => {
    if (client) {
      await closeDbClient(client);
    }
    await infra?.stop();
  });

  it('runs after db:seed, then re-runs idempotently with the nine accounts present', async (context) => {
    if (!dockerAvailable) {
      context.skip();
    }

    await expect(seedDemoDatabase(client)).resolves.toBeUndefined();
    const afterFirstRun = await snapshotCounts(client);

    for (const table of KEY_TABLES) {
      expect(
        afterFirstRun[table],
        `expected ${table} to be non-empty after the first run`,
      ).toBeGreaterThan(0);
    }

    await expect(seedDemoDatabase(client)).resolves.toBeUndefined();
    const afterSecondRun = await snapshotCounts(client);

    expect(afterSecondRun).toEqual(afterFirstRun);

    for (const [email, roles] of Object.entries(EXPECTED_ROLES)) {
      const [user] = await client.db
        .select({ id: auth_user.id, emailVerified: auth_user.emailVerified })
        .from(auth_user)
        .where(eq(auth_user.email, email))
        .limit(1);
      expect(user, `expected auth_user row for ${email}`).toBeDefined();

      const roleRows = await client.db
        .select({ role: user_roles.role })
        .from(user_roles)
        .where(eq(user_roles.userId, user!.id));
      const actualRoles = roleRows.map((row) => row.role).sort();
      expect(actualRoles).toEqual([...roles].sort());

      if (email === 'unverified@knowhub.local') {
        expect(user!.emailVerified).toBe(false);
      } else {
        expect(user!.emailVerified).toBe(true);
      }
    }
  });
});
