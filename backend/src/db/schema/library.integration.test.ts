import path from 'node:path';

import { eq } from 'drizzle-orm';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { closeDbClient, createDbClient, type DbClient } from '../client';
import { seedDatabase } from '../seed';
import { auth_user } from './auth.schema';
import { library_items } from './library.schema';
import { categories } from './taxonomy.schema';
import {
  isContainerRuntimeAvailable,
  startInfraTestContainers,
  type StartedInfraTestContainers,
} from '../../testing/infra-containers';

/**
 * See docs/04-DATA-MODEL.md § 5 — Library.
 *
 * `library_url_unique` is a partial unique index on `url_hash` scoped to
 * `WHERE deleted_at IS NULL`. Plain UNIQUE would block resubmitting a link whose
 * earlier duplicate was soft-deleted; a service-layer check would race under
 * concurrent submission. Only the index can enforce this safely.
 */
describe('library_items (Testcontainers)', () => {
  let infra: StartedInfraTestContainers | undefined;
  let dockerAvailable = false;
  let client: DbClient | undefined;
  let submittedBy: string;
  let categoryId: string;

  beforeAll(async () => {
    dockerAvailable = await isContainerRuntimeAvailable();
    if (!dockerAvailable) {
      return;
    }

    infra = await startInfraTestContainers();
    client = createDbClient(infra.env.DATABASE_URL);
    await migrate(client.db, { migrationsFolder: path.join(__dirname, '../../../drizzle') });
    await seedDatabase(client);

    const [category] = await client.db.select({ id: categories.id }).from(categories).limit(1);
    if (!category) {
      throw new Error('seed category missing');
    }
    categoryId = category.id;

    const [user] = await client.db
      .insert(auth_user)
      .values({
        id: 'library-test-user',
        name: 'Library Test User',
        email: 'library-test@example.com',
      })
      .returning({ id: auth_user.id });
    if (!user) {
      throw new Error('failed to insert test auth_user');
    }
    submittedBy = user.id;
  }, 180_000);

  afterAll(async () => {
    if (client) {
      await closeDbClient(client);
    }
    await infra?.stop();
  });

  it('rejects a duplicate url_hash while the first row is not deleted', async (context) => {
    if (!dockerAvailable || !client) {
      context.skip();
      return;
    }

    const urlHash = 'dup-hash-active';
    const [first] = await client.db
      .insert(library_items)
      .values({
        submittedBy,
        categoryId,
        itemType: 'article',
        url: 'https://example.com/a',
        urlHash,
      })
      .returning({ id: library_items.id });
    expect(first).toBeDefined();

    let caught: unknown;
    try {
      await client.db.insert(library_items).values({
        submittedBy,
        categoryId,
        itemType: 'article',
        url: 'https://example.com/a?utm_source=x',
        urlHash,
      });
    } catch (error) {
      caught = error;
    }

    const pgError = (caught as { cause?: { code?: string; constraint?: string } } | undefined)
      ?.cause;
    expect(pgError?.code).toBe('23505');
    expect(pgError?.constraint).toBe('library_url_unique');
  });

  it('permits the same url_hash once the earlier row is soft-deleted', async (context) => {
    if (!dockerAvailable || !client) {
      context.skip();
      return;
    }

    const urlHash = 'dup-hash-soft-deleted';
    const [first] = await client.db
      .insert(library_items)
      .values({
        submittedBy,
        categoryId,
        itemType: 'book',
        url: 'https://example.com/b',
        urlHash,
      })
      .returning({ id: library_items.id });
    if (!first) {
      throw new Error('failed to insert first row');
    }

    await client.db
      .update(library_items)
      .set({ deletedAt: new Date() })
      .where(eq(library_items.id, first.id));

    const [second] = await client.db
      .insert(library_items)
      .values({
        submittedBy,
        categoryId,
        itemType: 'book',
        url: 'https://example.com/b',
        urlHash,
      })
      .returning({ id: library_items.id });
    expect(second).toBeDefined();
  });
});
