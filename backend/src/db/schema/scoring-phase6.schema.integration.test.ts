import { eq } from 'drizzle-orm';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import path from 'node:path';

import { closeDbClient, createDbClient, type DbClient } from '../client';
import { auth_user } from './auth.schema';
import { certificate_templates, certificates } from './certificates.schema';
import { badges, user_badges } from './badges.schema';
import { leaderboard_entries } from './scoring.schema';
import {
  isContainerRuntimeAvailable,
  startInfraTestContainers,
  type StartedInfraTestContainers,
} from '../../testing/infra-containers';

const MIGRATIONS_FOLDER = path.join(__dirname, '../../../drizzle');

function pgErrorOf(caught: unknown): { code?: string; constraint?: string } | undefined {
  return (caught as { cause?: { code?: string; constraint?: string } } | undefined)?.cause;
}

/**
 * See docs/04-DATA-MODEL.md § 8 — Scoring, badges, certificates. Covers the three traps
 * this task's Phase 6 tables introduce: `leaderboard_entries`' `UNIQUE NULLS NOT
 * DISTINCT` (the owner ruling that replaced its impossible PK), `user_badges.badge_id`
 * `ON DELETE RESTRICT`, and `certificates.code` being `citext` (case-insensitive).
 */
describe('Phase 6 scoring/badges/certificates tables (Testcontainers)', () => {
  let infra: StartedInfraTestContainers | undefined;
  let dockerAvailable = false;
  let client: DbClient | undefined;
  let userId: string;

  async function insertTestUser(id: string, email: string): Promise<string> {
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

    infra = await startInfraTestContainers();
    client = createDbClient(infra.env.DATABASE_URL);
    await migrate(client.db, { migrationsFolder: MIGRATIONS_FOLDER });

    userId = await insertTestUser('phase6-schema-user', 'phase6-schema-user@example.com');
  }, 180_000);

  afterAll(async () => {
    if (client) {
      await closeDbClient(client);
    }
    await infra?.stop();
  });

  it('rejects a second NULL scope_id leaderboard row for the same (scope, period, user_id) — NULLS NOT DISTINCT', async (context) => {
    if (!dockerAvailable || !client) {
      context.skip();
      return;
    }

    const [first] = await client.db
      .insert(leaderboard_entries)
      .values({ scope: 'global', scopeId: null, period: 'all_time', userId, rank: 1, points: 100 })
      .returning({ userId: leaderboard_entries.userId });
    expect(first).toBeDefined();

    let caught: unknown;
    try {
      await client.db.insert(leaderboard_entries).values({
        scope: 'global',
        scopeId: null,
        period: 'all_time',
        userId,
        rank: 2,
        points: 50,
      });
    } catch (error) {
      caught = error;
    }

    const pgError = pgErrorOf(caught);
    expect(pgError?.code).toBe('23505');
    expect(pgError?.constraint).toBe('leaderboard_entry_unique');
  });

  it('blocks deleting a badge that a user holds — user_badges.badge_id is ON DELETE RESTRICT, not CASCADE', async (context) => {
    if (!dockerAvailable || !client) {
      context.skip();
      return;
    }

    const [badge] = await client.db
      .insert(badges)
      .values({ slug: 'phase6-schema-badge' })
      .returning({ id: badges.id });
    if (!badge) {
      throw new Error('badges insert returned no row');
    }

    await client.db.insert(user_badges).values({ userId, badgeId: badge.id });

    let caught: unknown;
    try {
      await client.db.delete(badges).where(eq(badges.id, badge.id));
    } catch (error) {
      caught = error;
    }

    // Postgres reports a DELETE blocked by an ON DELETE RESTRICT foreign key as
    // 23001 restrict_violation, not 23503 foreign_key_violation (23503 is for an
    // INSERT/UPDATE that fails to satisfy a FK — a different case).
    const pgError = pgErrorOf(caught);
    expect(pgError?.code).toBe('23001');
    expect(pgError?.constraint).toBe('user_badges_badge_id_badges_id_fk');
  });

  it('treats certificates.code as case-insensitive — citext, not text', async (context) => {
    if (!dockerAvailable || !client) {
      context.skip();
      return;
    }

    const [template] = await client.db
      .insert(certificate_templates)
      .values({ name: 'Phase 6 schema template', layout: {} })
      .returning({ id: certificate_templates.id });
    if (!template) {
      throw new Error('certificate_templates insert returned no row');
    }

    await client.db.insert(certificates).values({
      code: 'ABCD1234WXYZ',
      userId,
      issuedBy: userId,
      templateId: template.id,
      holderName: 'Snapshot Holder',
      titleSnapshot: 'Snapshot Test',
      issuerName: 'Snapshot Issuer',
    });

    let caught: unknown;
    try {
      await client.db.insert(certificates).values({
        code: 'abcd1234wxyz', // same code, different case
        userId,
        issuedBy: userId,
        templateId: template.id,
        holderName: 'Snapshot Holder',
        titleSnapshot: 'Snapshot Test',
        issuerName: 'Snapshot Issuer',
      });
    } catch (error) {
      caught = error;
    }

    const pgError = pgErrorOf(caught);
    expect(pgError?.code).toBe('23505');
    expect(pgError?.constraint).toBe('certificates_code_unique');
  });
});
