import path from 'node:path';

import { sql } from 'drizzle-orm';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { closeDbClient, createDbClient, type DbClient } from '../client';
import { auth_user } from './auth.schema';
import { content_items } from './content.schema';
import { moderation_reviews, reports } from './moderation.schema';
import { notifications } from './notifications.schema';
import { learning_path_items, learning_paths } from './paths.schema';
import { tests } from './assessment.schema';
import { categories } from './taxonomy.schema';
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
 * See docs/04-DATA-MODEL.md § 9 — Learning paths, engagement, moderation. Covers the
 * traps the Phase 7 T1 tables introduce: `moderation_reviews.rejection_needs_reason`
 * (which, read literally, exempts only 'approved' — so 'changes_requested' needs a real
 * reason too, per the owner ruling 2026-08-29), `learning_path_items.exactly_one_target`,
 * `notifications_unread`'s partial-index predicate, and the IMMEDIATE unique constraint
 * on `learning_path_items_path_id_sort_order_unique` (owner ruling 2026-08-29: drizzle-orm
 * 0.45.2 cannot express DEFERRABLE, so the constraint is IMMEDIATE per the spec ruling;
 * the last test pins this behavior).
 */
describe('Phase 7 T1 moderation/notifications/paths tables (Testcontainers)', () => {
  let infra: StartedInfraTestContainers | undefined;
  let dockerAvailable = false;
  let client: DbClient | undefined;
  let userId: string;
  let categoryId: string;

  async function insertTestUser(id: string, email: string): Promise<string> {
    if (!client) throw new Error('client not initialised');
    const [user] = await client.db
      .insert(auth_user)
      .values({ id, name: id, email })
      .returning({ id: auth_user.id });
    if (!user) throw new Error(`failed to insert test auth_user ${id}`);
    return user.id;
  }

  beforeAll(async () => {
    dockerAvailable = await isContainerRuntimeAvailable();
    if (!dockerAvailable) return;

    infra = await startInfraTestContainers();
    client = createDbClient(infra.env.DATABASE_URL);
    await migrate(client.db, { migrationsFolder: MIGRATIONS_FOLDER });

    userId = await insertTestUser('phase7-t1-schema-user', 'phase7-t1-schema-user@example.com');

    const [category] = await client.db
      .insert(categories)
      .values({ slug: 'phase7-t1-schema-category' })
      .returning({ id: categories.id });
    if (!category) throw new Error('categories insert returned no row');
    categoryId = category.id;
  }, 180_000);

  afterAll(async () => {
    if (client) await closeDbClient(client);
    await infra?.stop();
  });

  it("rejects a 'rejected' moderation_reviews row with no reason — rejection_needs_reason", async (context) => {
    if (!dockerAvailable || !client) return context.skip();

    let caught: unknown;
    try {
      await client.db.insert(moderation_reviews).values({
        targetType: 'content',
        targetId: crypto.randomUUID(),
        reviewerId: userId,
        decision: 'rejected',
        reason: null,
      });
    } catch (error) {
      caught = error;
    }

    const pgError = pgErrorOf(caught);
    expect(pgError?.code).toBe('23514');
    expect(pgError?.constraint).toBe('rejection_needs_reason');
  });

  it("rejects a 'changes_requested' moderation_reviews row with a too-short reason — the CHECK's 'only approved is exempt' phrasing covers this decision too", async (context) => {
    if (!dockerAvailable || !client) return context.skip();

    let caught: unknown;
    try {
      await client.db.insert(moderation_reviews).values({
        targetType: 'content',
        targetId: crypto.randomUUID(),
        reviewerId: userId,
        decision: 'changes_requested',
        reason: 'too short', // 9 chars, trimmed — under the >= 10 floor
      });
    } catch (error) {
      caught = error;
    }

    const pgError = pgErrorOf(caught);
    expect(pgError?.code).toBe('23514');
    expect(pgError?.constraint).toBe('rejection_needs_reason');
  });

  it("accepts an 'approved' moderation_reviews row with no reason", async (context) => {
    if (!dockerAvailable || !client) return context.skip();

    const [row] = await client.db
      .insert(moderation_reviews)
      .values({
        targetType: 'content',
        targetId: crypto.randomUUID(),
        reviewerId: userId,
        decision: 'approved',
        reason: null,
      })
      .returning({ id: moderation_reviews.id });
    expect(row).toBeDefined();
  });

  it("accepts a 'changes_requested' moderation_reviews row once the reason clears the 10-char floor", async (context) => {
    if (!dockerAvailable || !client) return context.skip();

    const [row] = await client.db
      .insert(moderation_reviews)
      .values({
        targetType: 'content',
        targetId: crypto.randomUUID(),
        reviewerId: userId,
        decision: 'changes_requested',
        reason: 'add a source citation',
      })
      .returning({ id: moderation_reviews.id });
    expect(row).toBeDefined();
  });

  it('has moderation_reviews_target covering (target_type, target_id, created_at DESC) — P7-T19', async (context) => {
    if (!dockerAvailable || !client) return context.skip();

    const indexResult = await client.db.execute<{ indexdef: string }>(
      sql`SELECT indexdef FROM pg_indexes WHERE indexname = 'moderation_reviews_target'`,
    );
    expect(indexResult.rows[0]?.indexdef).toContain(
      '(target_type, target_id, created_at DESC NULLS LAST)',
    );
  });

  it('lets a report survive its reporter being deleted — reporter_id is ON DELETE SET NULL', async (context) => {
    if (!dockerAvailable || !client) return context.skip();

    const reporterId = await insertTestUser(
      'phase7-t1-schema-reporter',
      'phase7-t1-schema-reporter@example.com',
    );
    const [report] = await client.db
      .insert(reports)
      .values({
        reporterId,
        targetType: 'content',
        targetId: crypto.randomUUID(),
        reason: 'spam',
      })
      .returning({ id: reports.id });
    if (!report) throw new Error('reports insert returned no row');

    await client.db.delete(auth_user).where(sql`${auth_user.id} = ${reporterId}`);

    const [surviving] = await client.db
      .select({ reporterId: reports.reporterId })
      .from(reports)
      .where(sql`${reports.id} = ${report.id}`);
    expect(surviving?.reporterId).toBeNull();
  });

  it('rejects a learning_path_items row with neither content_id nor test_id set — exactly_one_target', async (context) => {
    if (!dockerAvailable || !client) return context.skip();

    const [path] = await client.db
      .insert(learning_paths)
      .values({ authorId: userId, categoryId })
      .returning({ id: learning_paths.id });
    if (!path) throw new Error('learning_paths insert returned no row');

    let caught: unknown;
    try {
      await client.db.insert(learning_path_items).values({
        pathId: path.id,
        sortOrder: 1,
        itemType: 'content',
        contentId: null,
        testId: null,
      });
    } catch (error) {
      caught = error;
    }

    const pgError = pgErrorOf(caught);
    expect(pgError?.code).toBe('23514');
    expect(pgError?.constraint).toBe('exactly_one_target');
  });

  it('rejects a learning_path_items row with both content_id and test_id set — exactly_one_target', async (context) => {
    if (!dockerAvailable || !client) return context.skip();

    const [path] = await client.db
      .insert(learning_paths)
      .values({ authorId: userId, categoryId })
      .returning({ id: learning_paths.id });
    if (!path) throw new Error('learning_paths insert returned no row');

    const [content] = await client.db
      .insert(content_items)
      .values({ type: 'post', authorId: userId, categoryId, originalLocale: 'uz' })
      .returning({ id: content_items.id });
    if (!content) throw new Error('content_items insert returned no row');

    const [test] = await client.db
      .insert(tests)
      .values({ authorId: userId, categoryId, originalLocale: 'uz', questionCount: 5 })
      .returning({ id: tests.id });
    if (!test) throw new Error('tests insert returned no row');

    let caught: unknown;
    try {
      await client.db.insert(learning_path_items).values({
        pathId: path.id,
        sortOrder: 2,
        itemType: 'content',
        contentId: content.id,
        testId: test.id,
      });
    } catch (error) {
      caught = error;
    }

    const pgError = pgErrorOf(caught);
    expect(pgError?.code).toBe('23514');
    expect(pgError?.constraint).toBe('exactly_one_target');
  });

  it('accepts a learning_path_items row with exactly content_id set for item_type=content', async (context) => {
    if (!dockerAvailable || !client) return context.skip();

    const [path] = await client.db
      .insert(learning_paths)
      .values({ authorId: userId, categoryId })
      .returning({ id: learning_paths.id });
    if (!path) throw new Error('learning_paths insert returned no row');

    const [content] = await client.db
      .insert(content_items)
      .values({ type: 'post', authorId: userId, categoryId, originalLocale: 'uz' })
      .returning({ id: content_items.id });
    if (!content) throw new Error('content_items insert returned no row');

    const [item] = await client.db
      .insert(learning_path_items)
      .values({ pathId: path.id, sortOrder: 3, itemType: 'content', contentId: content.id })
      .returning({ id: learning_path_items.id });
    expect(item).toBeDefined();
  });

  it('has notifications_unread as a partial index scoped to WHERE read_at IS NULL', async (context) => {
    if (!dockerAvailable || !client) return context.skip();

    const indexResult = await client.db.execute<{ indexdef: string }>(
      sql`SELECT indexdef FROM pg_indexes WHERE indexname = 'notifications_unread'`,
    );
    expect(indexResult.rows[0]?.indexdef).toContain('WHERE (read_at IS NULL)');

    const [n1] = await client.db
      .insert(notifications)
      .values({ userId, type: 'test.phase7', payload: { count: 1 } })
      .returning({ id: notifications.id });
    if (!n1) throw new Error('notifications insert returned no row');

    // Read notifications don't show up in the unread partial-index scan; a plain SELECT
    // still finds them by primary key regardless — this proves the predicate is scoped
    // correctly rather than accidentally hiding rows.
    await client.db.execute(
      sql`UPDATE notifications SET read_at = now() WHERE id = ${n1.id}::uuid`,
    );
    const [stillThere] = await client.db
      .select({ id: notifications.id })
      .from(notifications)
      .where(sql`${notifications.id} = ${n1.id}`);
    expect(stillThere?.id).toBe(n1.id);
  });

  it(
    'learning_path_items_path_id_sort_order_unique is IMMEDIATE (not deferred) by owner ruling: ' +
      'a same-transaction swap fails with 23505; full-list replacement is the supported reorder path ' +
      '(drizzle-orm 0.45.2 cannot express DEFERRABLE INITIALLY DEFERRED)',
    async (context) => {
      if (!dockerAvailable || !client) return context.skip();

      const [path] = await client.db
        .insert(learning_paths)
        .values({ authorId: userId, categoryId })
        .returning({ id: learning_paths.id });
      if (!path) throw new Error('learning_paths insert returned no row');

      const [content] = await client.db
        .insert(content_items)
        .values({ type: 'post', authorId: userId, categoryId, originalLocale: 'uz' })
        .returning({ id: content_items.id });
      if (!content) throw new Error('content_items insert returned no row');

      const [itemA] = await client.db
        .insert(learning_path_items)
        .values({ pathId: path.id, sortOrder: 10, itemType: 'content', contentId: content.id })
        .returning({ id: learning_path_items.id });
      const [itemB] = await client.db
        .insert(learning_path_items)
        .values({ pathId: path.id, sortOrder: 11, itemType: 'content', contentId: content.id })
        .returning({ id: learning_path_items.id });
      if (!itemA || !itemB) throw new Error('learning_path_items insert returned no row');

      let caught: unknown;
      try {
        await client.db.transaction(async (tx) => {
          await tx.execute(
            sql`UPDATE learning_path_items SET sort_order = 11 WHERE id = ${itemA.id}::uuid`,
          );
          await tx.execute(
            sql`UPDATE learning_path_items SET sort_order = 10 WHERE id = ${itemB.id}::uuid`,
          );
        });
      } catch (error) {
        caught = error;
      }

      // The immediate constraint is the owner's ruling: item reordering uses full-list
      // replacement (delete + insert), not in-place swaps. This test pins that swap-style
      // writes fail as expected under the immediate constraint, confirming the ruling works
      // as designed.
      const pgError = pgErrorOf(caught);
      expect(pgError?.code).toBe('23505');
      expect(pgError?.constraint).toBe('learning_path_items_path_id_sort_order_unique');
    },
  );
});
