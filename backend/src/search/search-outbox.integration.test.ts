import path from 'node:path';
import { randomUUID } from 'node:crypto';

import { eq } from 'drizzle-orm';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { validEnvFixture } from '../config/env.schema';
import { ContentRepository } from '../content/content.repository';
import { closeDbClient, createDbClient, type DbClient } from '../db/client';
import { seedDatabase } from '../db/seed';
import { auth_user } from '../db/schema/auth.schema';
import { categories } from '../db/schema/taxonomy.schema';
import { content_items } from '../db/schema/content.schema';
import { library_items, library_item_translations } from '../db/schema/library.schema';
import { search_outbox } from '../db/schema/search.schema';
import { LibraryRepository } from '../library/library.repository';
import { SearchOutboxWriter } from './search-outbox.writer';
import {
  isContainerRuntimeAvailable,
  startInfraTestContainers,
  type StartedInfraTestContainers,
} from '../testing/infra-containers';

describe('search_outbox write path (Testcontainers)', () => {
  let infra: StartedInfraTestContainers | undefined;
  let dockerAvailable = false;
  let client: DbClient;
  let contentRepository: ContentRepository;
  let libraryRepository: LibraryRepository;
  let categoryId: string;
  let authorId: string;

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

    const [category] = await client.db.select({ id: categories.id }).from(categories).limit(1);
    if (!category) {
      throw new Error('seed category missing');
    }
    categoryId = category.id;

    authorId = randomUUID();
    await client.db.insert(auth_user).values({
      id: authorId,
      name: 'Search Outbox Author',
      email: `search-outbox-${authorId}@example.com`,
    });

    const searchOutbox = new SearchOutboxWriter();
    contentRepository = new ContentRepository(client, searchOutbox);
    libraryRepository = new LibraryRepository(client, searchOutbox);
  }, 180_000);

  afterAll(async () => {
    if (client) {
      await closeDbClient(client);
    }
    await infra?.stop();
  });

  async function insertInReviewContent(): Promise<string> {
    const [item] = await client.db
      .insert(content_items)
      .values({
        type: 'post',
        authorId,
        categoryId,
        status: 'in_review',
        originalLocale: 'uz',
      })
      .returning({ id: content_items.id });
    if (!item) {
      throw new Error('content insert failed');
    }
    return item.id;
  }

  async function insertPublishedContent(): Promise<string> {
    const contentId = await insertInReviewContent();
    await contentRepository.publishItem(contentId, new Date());
    return contentId;
  }

  async function outboxRowsForEntity(entityId: string) {
    return client.db.select().from(search_outbox).where(eq(search_outbox.entityId, entityId));
  }

  it('rolls back paired content update and outbox insert in one transaction', async (context) => {
    if (!dockerAvailable) {
      context.skip();
    }

    const contentId = await insertInReviewContent();
    contentRepository.setTransactionPostEnqueueHookForTests(() => {
      throw new Error('ROLLBACK_TEST');
    });

    try {
      await expect(contentRepository.publishItem(contentId, new Date())).rejects.toThrow(
        'ROLLBACK_TEST',
      );
    } finally {
      contentRepository.setTransactionPostEnqueueHookForTests(undefined);
    }

    const [item] = await client.db
      .select({ status: content_items.status })
      .from(content_items)
      .where(eq(content_items.id, contentId));
    expect(item?.status).toBe('in_review');

    const outbox = await outboxRowsForEntity(contentId);
    expect(outbox).toHaveLength(0);
  });

  it('enqueue upsert on content publish and delete on archive', async (context) => {
    if (!dockerAvailable) {
      context.skip();
    }

    const contentId = await insertInReviewContent();
    await contentRepository.publishItem(contentId, new Date());

    let outbox = await outboxRowsForEntity(contentId);
    expect(outbox).toHaveLength(1);
    expect(outbox[0]).toMatchObject({
      entity: 'content',
      op: 'upsert',
      locale: null,
    });

    await contentRepository.archiveItem(contentId);
    outbox = await outboxRowsForEntity(contentId);
    expect(outbox.some((row) => row.op === 'delete')).toBe(true);
  });

  it('enqueue delete on content soft-delete when published', async (context) => {
    if (!dockerAvailable) {
      context.skip();
    }

    const contentId = await insertPublishedContent();
    await contentRepository.softDeleteItem(contentId, new Date());

    const outbox = await outboxRowsForEntity(contentId);
    expect(outbox.some((row) => row.op === 'delete')).toBe(true);
  });

  it('enqueue library upsert on publish and delete on soft-delete', async (context) => {
    if (!dockerAvailable) {
      context.skip();
    }

    const [libraryRow] = await client.db
      .insert(library_items)
      .values({
        submittedBy: authorId,
        categoryId,
        itemType: 'article',
        url: `https://example.com/search-outbox-${randomUUID()}`,
        urlHash: randomUUID().replaceAll('-', ''),
        status: 'in_review',
      })
      .returning();
    if (!libraryRow) {
      throw new Error('library insert failed');
    }

    await client.db.insert(library_item_translations).values({
      libraryItemId: libraryRow.id,
      locale: 'uz',
      title: 'Outbox test',
      description: 'Library item',
    });

    const prior = libraryRow;
    await libraryRepository.patchItemWithSearchOutbox(
      prior,
      { status: 'published' },
      [],
    );

    let outbox = await outboxRowsForEntity(libraryRow.id);
    expect(outbox.some((row) => row.entity === 'library' && row.op === 'upsert')).toBe(true);

    const published = { ...prior, status: 'published' as const };
    await libraryRepository.softDeleteWithSearchOutbox(published);

    outbox = await outboxRowsForEntity(libraryRow.id);
    expect(outbox.some((row) => row.entity === 'library' && row.op === 'delete')).toBe(true);
  });

  it('enqueue delete when library leaves published status', async (context) => {
    if (!dockerAvailable) {
      context.skip();
    }

    const [libraryRow] = await client.db
      .insert(library_items)
      .values({
        submittedBy: authorId,
        categoryId,
        itemType: 'article',
        url: `https://example.com/search-outbox-unpublish-${randomUUID()}`,
        urlHash: randomUUID().replaceAll('-', ''),
        status: 'in_review',
      })
      .returning();
    if (!libraryRow) {
      throw new Error('library insert failed');
    }

    await client.db.insert(library_item_translations).values({
      libraryItemId: libraryRow.id,
      locale: 'uz',
      title: 'Unpublish test',
      description: 'Library item',
    });

    const published = await libraryRepository.patchItemWithSearchOutbox(
      libraryRow,
      { status: 'published' },
      [],
    );

    await libraryRepository.patchItemWithSearchOutbox(published, { status: 'archived' }, []);

    const outbox = await outboxRowsForEntity(libraryRow.id);
    expect(outbox.some((row) => row.entity === 'library' && row.op === 'delete')).toBe(true);
  });
});
