import path from 'node:path';
import { randomUUID } from 'node:crypto';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Meilisearch } from 'meilisearch';

import { validEnvFixture } from '../config/env.schema';
import { ContentRepository } from '../content/content.repository';
import { closeDbClient, createDbClient, type DbClient } from '../db/client';
import { seedDatabase } from '../db/seed';
import { auth_user } from '../db/schema/auth.schema';
import { categories } from '../db/schema/taxonomy.schema';
import { content_items, content_translations } from '../db/schema/content.schema';
import { library_items, library_item_translations } from '../db/schema/library.schema';
import { LibraryRepository } from '../library/library.repository';
import { SearchOutboxWriter } from './search-outbox.writer';
import { bootstrapPhase3SearchIndexes } from './search-bootstrap.service';
import { createMeilisearchClient } from './meilisearch.client';
import { meiliIndexUid } from './index-settings';
import { searchDocumentId } from './search-document-id';
import { SearchDrainDocumentBuilder } from './search-drain-document.builder';
import { SearchReindexService } from './search-reindex.service';
import {
  isContainerRuntimeAvailable,
  startInfraTestContainers,
  type StartedInfraTestContainers,
} from '../testing/infra-containers';

describe('search.reindex (Testcontainers Postgres + Meilisearch)', () => {
  let infra: StartedInfraTestContainers | undefined;
  let dockerAvailable = false;
  let client: DbClient;
  let meili: Meilisearch;
  let contentRepository: ContentRepository;
  let libraryRepository: LibraryRepository;
  let reindexService: SearchReindexService;
  let categoryId: string;
  let authorId: string;
  const prefix = validEnvFixture.MEILI_INDEX_PREFIX ?? 'knowhub';
  const contentIndexUid = meiliIndexUid(prefix, 'content');
  const libraryIndexUid = meiliIndexUid(prefix, 'library');

  function createReindexService(): SearchReindexService {
    const documentBuilder = new SearchDrainDocumentBuilder(client);
    return new SearchReindexService(
      meili,
      {
        get: (key: string) => {
          if (key === 'SEARCH_DRAIN_BATCH_SIZE') {
            return 200;
          }
          if (key === 'MEILI_INDEX_PREFIX') {
            return prefix;
          }
          throw new Error(`unexpected config key ${key}`);
        },
      } as never,
      documentBuilder,
    );
  }

  beforeAll(async () => {
    dockerAvailable = await isContainerRuntimeAvailable();
    if (!dockerAvailable) {
      return;
    }

    infra = await startInfraTestContainers();
    Object.assign(process.env, validEnvFixture, infra.env);
    process.env['VITEST'] = 'true';

    client = createDbClient(process.env['DATABASE_URL']!);
    await migrate(client.db, { migrationsFolder: path.join(__dirname, '../../drizzle') });
    await seedDatabase(client);

    meili = createMeilisearchClient(
      infra.env.MEILI_URL,
      validEnvFixture.MEILI_MASTER_KEY ?? 'knowhub-dev-master-key-min-16-bytes',
    );
    await bootstrapPhase3SearchIndexes(meili, prefix);

    const [category] = await client.db.select({ id: categories.id }).from(categories).limit(1);
    if (!category) {
      throw new Error('seed category missing');
    }
    categoryId = category.id;

    authorId = randomUUID();
    await client.db.insert(auth_user).values({
      id: authorId,
      name: 'Search Reindex Author',
      email: `search-reindex-${authorId}@example.com`,
    });

    const searchOutbox = new SearchOutboxWriter();
    contentRepository = new ContentRepository(client, searchOutbox);
    libraryRepository = new LibraryRepository(client, searchOutbox);

    reindexService = createReindexService();
  }, 180_000);

  afterAll(async () => {
    if (client) {
      await closeDbClient(client);
    }
    await infra?.stop();
  });

  async function insertDraftContent(title: string): Promise<string> {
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
    await client.db.insert(content_translations).values({
      contentId: item.id,
      locale: 'uz',
      title,
      slug: `search-reindex-${randomUUID().slice(0, 8)}`,
      summary: 'Reindex summary',
      bodyText: 'Reindex body for Meilisearch',
    });
    return item.id;
  }

  async function listIndexUids(): Promise<string[]> {
    const indexes = await meili.getIndexes({ limit: 1000 });
    return indexes.results.map((entry) => entry.uid);
  }

  it('reindex populates content and library from published rows after atomic swap', async (context) => {
    if (!dockerAvailable) {
      context.skip();
    }

    const contentId = await insertDraftContent('Reindex published title');
    await contentRepository.publishItem(contentId, new Date());

    const [libraryRow] = await client.db
      .insert(library_items)
      .values({
        submittedBy: authorId,
        categoryId,
        itemType: 'article',
        url: `https://example.com/search-reindex-lib-${randomUUID()}`,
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
      title: 'Library reindex title',
      description: 'Library reindex description',
    });
    await libraryRepository.patchItemWithSearchOutbox(libraryRow, { status: 'published' }, []);

    const staleDocId = searchDocumentId(randomUUID(), 'uz');
    await meili
      .index(contentIndexUid)
      .addDocuments(
        [
          {
            id: staleDocId,
            locale: 'uz',
            type: 'post',
            categoryId,
            tagIds: [],
            authorId,
            publishedAt: 0,
            viewCount: 0,
            title: 'Stale ghost document',
            summary: '',
            body: '',
            tags: [],
          },
        ],
        { primaryKey: 'id' },
      )
      .waitTask();

    const uidsBefore = await listIndexUids();
    expect(uidsBefore).toContain(contentIndexUid);

    await reindexService.reindexOnce();

    const contentDocId = searchDocumentId(contentId, 'uz');
    const contentDoc = await meili.index(contentIndexUid).getDocument(contentDocId);
    expect(contentDoc).toMatchObject({
      id: contentDocId,
      title: 'Reindex published title',
      body: 'Reindex body for Meilisearch',
    });

    const libraryDocId = searchDocumentId(libraryRow.id, 'uz');
    const libraryDoc = await meili.index(libraryIndexUid).getDocument(libraryDocId);
    expect(libraryDoc).toMatchObject({
      id: libraryDocId,
      title: 'Library reindex title',
    });

    await expect(meili.index(contentIndexUid).getDocument(staleDocId)).rejects.toThrow();

    const uidsAfter = await listIndexUids();
    expect(uidsAfter.filter((uid) => uid.includes('_reindex_'))).toHaveLength(0);
    expect(uidsAfter).toContain(contentIndexUid);
    expect(uidsAfter).toContain(libraryIndexUid);
  });

  it('unpublished content is not indexed after reindex', async (context) => {
    if (!dockerAvailable) {
      context.skip();
    }

    const draftId = await insertDraftContent('Must stay out of index');
    await reindexService.reindexOnce();

    const docId = searchDocumentId(draftId, 'uz');
    await expect(meili.index(contentIndexUid).getDocument(docId)).rejects.toThrow();
  });

  it('failure before swap leaves the live index unchanged', async (context) => {
    if (!dockerAvailable) {
      context.skip();
    }

    const contentId = await insertDraftContent('Live index survivor');
    await contentRepository.publishItem(contentId, new Date());

    await meili.index(contentIndexUid).deleteAllDocuments().waitTask();
    const docId = searchDocumentId(contentId, 'uz');
    await meili
      .index(contentIndexUid)
      .addDocuments(
        [
          {
            id: docId,
            locale: 'uz',
            type: 'post',
            categoryId,
            tagIds: [],
            authorId,
            publishedAt: Date.now(),
            viewCount: 1,
            title: 'Pre-swap live copy',
            summary: 'unchanged',
            body: 'unchanged body',
            tags: [],
          },
        ],
        { primaryKey: 'id' },
      )
      .waitTask();

    const service = createReindexService();
    service.setFailBeforeSwapForTests(true);
    await expect(service.reindexOnce()).rejects.toThrow('search_reindex_test_abort_before_swap');

    const liveDoc = await meili.index(contentIndexUid).getDocument(docId);
    expect(liveDoc['title']).toBe('Pre-swap live copy');

    const tempUids = (await listIndexUids()).filter((uid) => uid.includes('_reindex_'));
    expect(tempUids).toHaveLength(0);
  });
});
