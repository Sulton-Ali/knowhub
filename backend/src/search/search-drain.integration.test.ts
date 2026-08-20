import path from 'node:path';
import { randomUUID } from 'node:crypto';

import { eq } from 'drizzle-orm';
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
import { search_outbox } from '../db/schema/search.schema';
import { LibraryRepository } from '../library/library.repository';
import { SearchOutboxWriter } from './search-outbox.writer';
import { bootstrapPhase3SearchIndexes } from './search-bootstrap.service';
import { createMeilisearchClient } from './meilisearch.client';
import { meiliIndexUid } from './index-settings';
import { searchDocumentId } from './search-document-id';
import { SearchDrainDocumentBuilder } from './search-drain-document.builder';
import { OUTBOX_CLAIM_LEASE_MS, OUTBOX_CLAIM_PREFIX } from './search-drain.constants';
import { SearchDrainService } from './search-drain.service';
import {
  isContainerRuntimeAvailable,
  startInfraTestContainers,
  type StartedInfraTestContainers,
} from '../testing/infra-containers';

describe('search.drain (Testcontainers Postgres + Meilisearch)', () => {
  let infra: StartedInfraTestContainers | undefined;
  let dockerAvailable = false;
  let client: DbClient;
  let meili: Meilisearch;
  let contentRepository: ContentRepository;
  let libraryRepository: LibraryRepository;
  let drainService: SearchDrainService;
  let categoryId: string;
  let authorId: string;
  const prefix = validEnvFixture.MEILI_INDEX_PREFIX ?? 'knowhub';
  const contentIndexUid = meiliIndexUid(prefix, 'content');
  const libraryIndexUid = meiliIndexUid(prefix, 'library');

  function createDrainService(): SearchDrainService {
    const documentBuilder = new SearchDrainDocumentBuilder(client);
    return new SearchDrainService(
      client,
      meili,
      {
        get: (key: string) => {
          if (key === 'SEARCH_DRAIN_BATCH_SIZE') {
            return 200;
          }
          if (key === 'SEARCH_MAX_ATTEMPTS') {
            return 5;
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

    client = createDbClient(process.env['DATABASE_URL']!);
    await migrate(client.db, { migrationsFolder: path.join(__dirname, '../../drizzle') });
    await seedDatabase(client);
    // seedSearchCorpus enqueues outbox rows for the latency corpus; drain tests need an empty outbox.
    await client.db.delete(search_outbox);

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
      name: 'Search Drain Author',
      email: `search-drain-${authorId}@example.com`,
    });

    const searchOutbox = new SearchOutboxWriter();
    contentRepository = new ContentRepository(client, searchOutbox);
    libraryRepository = new LibraryRepository(client, searchOutbox);

    drainService = createDrainService();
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
      slug: `search-drain-${randomUUID().slice(0, 8)}`,
      summary: 'Summary for search',
      bodyText: 'Body text for Meilisearch',
    });
    return item.id;
  }

  async function outboxRowCount(): Promise<number> {
    const rows = await client.db.select({ id: search_outbox.id }).from(search_outbox);
    return rows.length;
  }

  async function outboxCountForEntity(entityId: string): Promise<number> {
    const rows = await client.db
      .select({ id: search_outbox.id })
      .from(search_outbox)
      .where(eq(search_outbox.entityId, entityId));
    return rows.length;
  }

  it('concurrent drains do not process the same outbox row', async (context) => {
    if (!dockerAvailable) {
      context.skip();
    }

    await client.db.delete(search_outbox);

    const contentId = await insertDraftContent('Exclusive drain row');
    await contentRepository.publishItem(contentId, new Date());
    expect(await outboxCountForEntity(contentId)).toBe(1);

    const peer = createDrainService();
    const [first, second] = await Promise.all([drainService.drainOnce(), peer.drainOnce()]);

    const totalClaimed = first.claimed + second.claimed;
    const totalDeleted = first.deleted + second.deleted;
    expect(totalClaimed).toBe(1);
    expect(totalDeleted).toBe(1);
    expect(await outboxCountForEntity(contentId)).toBe(0);
  });

  /**
   * Exclusivity under real contention: eight drains, one pool, several rows, repeated.
   *
   * Read this as a regression net, NOT as proof of the claim's correctness. The
   * two-drain race above reproduced the old SELECT-then-UPDATE bug in roughly half of
   * full-suite runs but never once when its file ran alone, so no amount of repetition
   * in isolation is a reliable detector — the losing interleaving needs a loaded host.
   * Eight-way contention over ten rows widens the window this can catch; it does not
   * close it. What actually establishes the fix is that the claim is now a single
   * statement that re-checks eligibility as it locks, so the two-statement window the
   * old code raced in no longer exists.
   *
   * The invariant is the strong one either way: across all drains, every row is claimed
   * exactly once, and no id is claimed twice.
   */
  it('eight concurrent drains claim every row exactly once, and none of them twice', async (context) => {
    if (!dockerAvailable) {
      context.skip();
      return;
    }

    const rowsPerRound = 10;
    const drains = 8;

    for (let round = 0; round < 3; round += 1) {
      await client.db.delete(search_outbox);

      for (let i = 0; i < rowsPerRound; i += 1) {
        const contentId = await insertDraftContent(`Exclusive drain ${round}-${i}`);
        await contentRepository.publishItem(contentId, new Date());
      }
      expect(await outboxRowCount()).toBe(rowsPerRound);

      const results = await Promise.all(
        Array.from({ length: drains }, () => createDrainService().drainOnce()),
      );

      const totalClaimed = results.reduce((sum, result) => sum + result.claimed, 0);
      expect(totalClaimed).toBe(rowsPerRound);
      expect(await outboxRowCount()).toBe(0);
    }
  }, 300_000);

  /**
   * The lease check reads the claim's timestamp out of the marker text. Both tests below
   * pin a marker value chosen so that the POSIX-regex overload of `substring` — what a
   * bare bound parameter selects — gives the WRONG answer, in opposite directions. Neither
   * passes against a `substring(last_error from $n)` without the `::int` cast.
   */
  it('a claim made moments ago is never read as an expired lease', async (context) => {
    if (!dockerAvailable) {
      context.skip();
      return;
    }

    await client.db.delete(search_outbox);
    const contentId = await insertDraftContent('Fresh claim marker');
    await contentRepository.publishItem(contentId, new Date());

    // Adversarial by construction: minted now, and its milliseconds contain "22". Under
    // the regex overload `substring` matches that "22" and yields the bigint 22, which is
    // below every real `staleClaimBeforeMs` — so this fresh claim reads as expired and
    // any number of drains re-claim the row.
    const freshTsContaining22 = Math.floor(Date.now() / 100) * 100 + 22;
    expect(String(freshTsContaining22)).toContain('22');
    expect(Date.now() - freshTsContaining22).toBeLessThan(OUTBOX_CLAIM_LEASE_MS);
    await client.db
      .update(search_outbox)
      .set({ lastError: `${OUTBOX_CLAIM_PREFIX}${freshTsContaining22}` })
      .where(eq(search_outbox.entityId, contentId));

    const result = await drainService.drainOnce();

    expect(result.claimed).toBe(0);
    expect(await outboxCountForEntity(contentId)).toBe(1);
  });

  it('a claim older than the lease is reclaimed', async (context) => {
    if (!dockerAvailable) {
      context.skip();
      return;
    }

    await client.db.delete(search_outbox);
    const contentId = await insertDraftContent('Expired claim marker');
    await contentRepository.publishItem(contentId, new Date());

    // The mirror case: expired, and its milliseconds contain no "22". The regex overload
    // finds no match and returns NULL, so the branch is NULL rather than true and the row
    // is never aged out — a stuck claim would be stranded until it aged past max attempts.
    let expiredTs = Date.now() - OUTBOX_CLAIM_LEASE_MS - 60_000;
    while (String(expiredTs).includes('22')) {
      expiredTs -= 1;
    }
    expect(String(expiredTs)).not.toContain('22');
    await client.db
      .update(search_outbox)
      .set({ lastError: `${OUTBOX_CLAIM_PREFIX}${expiredTs}` })
      .where(eq(search_outbox.entityId, contentId));

    const result = await drainService.drainOnce();

    expect(result.claimed).toBe(1);
    expect(await outboxCountForEntity(contentId)).toBe(0);
  });

  it('library publish → drain indexes document in library index', async (context) => {
    if (!dockerAvailable) {
      context.skip();
    }

    const [libraryRow] = await client.db
      .insert(library_items)
      .values({
        submittedBy: authorId,
        categoryId,
        itemType: 'article',
        url: `https://example.com/search-drain-lib-${randomUUID()}`,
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
      title: 'Library drain title',
      description: 'Library description for search',
    });

    await libraryRepository.patchItemWithSearchOutbox(libraryRow, { status: 'published' }, []);
    expect(await outboxCountForEntity(libraryRow.id)).toBeGreaterThan(0);

    const result = await drainService.drainOnce();
    expect(result.deleted).toBeGreaterThan(0);
    expect(await outboxCountForEntity(libraryRow.id)).toBe(0);

    const docId = searchDocumentId(libraryRow.id, 'uz');
    const doc = await meili.index(libraryIndexUid).getDocument(docId);
    expect(doc).toMatchObject({
      id: docId,
      locale: 'uz',
      title: 'Library drain title',
    });
  });

  it('publish → outbox → drain indexes document with underscore id and fields', async (context) => {
    if (!dockerAvailable) {
      context.skip();
    }

    const contentId = await insertDraftContent('Published search title');
    await contentRepository.publishItem(contentId, new Date());
    expect(await outboxCountForEntity(contentId)).toBeGreaterThan(0);

    const result = await drainService.drainOnce();
    expect(result.deleted).toBeGreaterThan(0);
    expect(await outboxCountForEntity(contentId)).toBe(0);

    const docId = searchDocumentId(contentId, 'uz');
    expect(docId).toBe(`${contentId}_uz`);
    const doc = await meili.index(contentIndexUid).getDocument(docId);
    expect(doc).toMatchObject({
      id: docId,
      locale: 'uz',
      title: 'Published search title',
      summary: 'Summary for search',
      body: 'Body text for Meilisearch',
      categoryId,
      authorId,
    });
  });

  it('archive → drain removes document from Meilisearch', async (context) => {
    if (!dockerAvailable) {
      context.skip();
    }

    const contentId = await insertDraftContent('To archive');
    await contentRepository.publishItem(contentId, new Date());
    await drainService.drainOnce();

    const docId = searchDocumentId(contentId, 'uz');
    await meili.index(contentIndexUid).getDocument(docId);

    await contentRepository.archiveItem(contentId);
    await drainService.drainOnce();

    await expect(meili.index(contentIndexUid).getDocument(docId)).rejects.toThrow();
  });

  it('mid-batch kill after Meili accept leaves outbox rows; retry succeeds', async (context) => {
    if (!dockerAvailable) {
      context.skip();
    }

    const contentId = await insertDraftContent('Mid batch survival');
    await contentRepository.publishItem(contentId, new Date());

    drainService.setSkipOutboxDeleteForTests(true);
    const first = await drainService.drainOnce();
    expect(first.deleted).toBe(0);
    expect(await outboxCountForEntity(contentId)).toBeGreaterThan(0);

    const docId = searchDocumentId(contentId, 'uz');
    const doc = await meili.index(contentIndexUid).getDocument(docId);
    expect(doc['title']).toBe('Mid batch survival');

    drainService.setSkipOutboxDeleteForTests(false);
    const second = await drainService.drainOnce();
    expect(second.deleted).toBeGreaterThan(0);
    expect(await outboxCountForEntity(contentId)).toBe(0);
    await expect(meili.index(contentIndexUid).getDocument(docId)).resolves.toBeDefined();
  });

  it('stale upsert on unpublished content never leaves a searchable document', async (context) => {
    if (!dockerAvailable) {
      context.skip();
    }

    const contentId = await insertDraftContent('Still draft');
    await client.db.insert(search_outbox).values({
      entity: 'content',
      entityId: contentId,
      locale: null,
      op: 'upsert',
    });

    await drainService.drainOnce();

    const docId = searchDocumentId(contentId, 'uz');
    await expect(meili.index(contentIndexUid).getDocument(docId)).rejects.toThrow();
    expect(await outboxCountForEntity(contentId)).toBe(0);

    const retry = await drainService.drainOnce();
    expect(retry.claimed).toBe(0);
    await expect(meili.index(contentIndexUid).getDocument(docId)).rejects.toThrow();
  });
});
