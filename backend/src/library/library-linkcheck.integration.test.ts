import path from 'node:path';

import { eq } from 'drizzle-orm';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { closeDbClient, createDbClient, type DbClient } from '../db/client';
import { seedDatabase } from '../db/seed';
import { auth_user } from '../db/schema/auth.schema';
import { library_items } from '../db/schema/library.schema';
import { categories } from '../db/schema/taxonomy.schema';
import {
  isContainerRuntimeAvailable,
  startInfraTestContainers,
  type StartedInfraTestContainers,
} from '../testing/infra-containers';
import type { LibraryLinkProbePort } from './library-linkcheck.port';
import { LibraryLinkcheckService } from './library-linkcheck.service';
import { LibraryRepository } from './library.repository';
import { SearchOutboxWriter } from '../search/search-outbox.writer';

describe('LibraryLinkcheckService (Testcontainers)', () => {
  let infra: StartedInfraTestContainers | undefined;
  let dockerAvailable = false;
  let client: DbClient | undefined;
  let repository: LibraryRepository | undefined;
  let submittedBy: string;
  let categoryId: string;

  beforeAll(async () => {
    dockerAvailable = await isContainerRuntimeAvailable();
    if (!dockerAvailable) {
      return;
    }

    infra = await startInfraTestContainers();
    client = createDbClient(infra.env.DATABASE_URL);
    await migrate(client.db, { migrationsFolder: path.join(__dirname, '../../drizzle') });
    await seedDatabase(client);

    const [category] = await client.db.select({ id: categories.id }).from(categories).limit(1);
    if (!category) {
      throw new Error('seed category missing');
    }
    categoryId = category.id;

    const [user] = await client.db
      .insert(auth_user)
      .values({
        id: 'library-linkcheck-user',
        name: 'Library Linkcheck',
        email: 'library-linkcheck@example.com',
      })
      .returning({ id: auth_user.id });
    if (!user) {
      throw new Error('failed to insert test auth_user');
    }
    submittedBy = user.id;

    repository = new LibraryRepository(client, {
      enqueue: vi.fn(),
    } as unknown as SearchOutboxWriter);
  }, 180_000);

  afterAll(async () => {
    if (client) {
      await closeDbClient(client);
    }
    await infra?.stop();
  });

  it('persists reachability and last_checked_at for a probed item', async (context) => {
    if (!dockerAvailable || !client || !repository) {
      context.skip();
      return;
    }

    const url = 'https://example.com/linkcheck-ok';
    const [item] = await client.db
      .insert(library_items)
      .values({
        submittedBy,
        categoryId,
        itemType: 'article',
        url,
        urlHash: `hash-${crypto.randomUUID()}`,
        status: 'published',
      })
      .returning({ id: library_items.id });
    if (!item) {
      throw new Error('insert failed');
    }

    const probe: LibraryLinkProbePort = { probe: vi.fn(async () => true) };
    const service = new LibraryLinkcheckService(repository, probe);
    await service.runSweep();

    const [row] = await client.db
      .select({
        isReachable: library_items.isReachable,
        lastCheckedAt: library_items.lastCheckedAt,
      })
      .from(library_items)
      .where(eq(library_items.id, item.id));

    expect(row?.isReachable).toBe(true);
    expect(row?.lastCheckedAt).toBeInstanceOf(Date);
  });

  it('skips soft-deleted items', async (context) => {
    if (!dockerAvailable || !client || !repository) {
      context.skip();
      return;
    }

    const deletedUrl = 'https://example.com/linkcheck-deleted';
    const [deletedItem] = await client.db
      .insert(library_items)
      .values({
        submittedBy,
        categoryId,
        itemType: 'article',
        url: deletedUrl,
        urlHash: `hash-${crypto.randomUUID()}`,
        status: 'published',
        deletedAt: new Date(),
      })
      .returning({ id: library_items.id });
    if (!deletedItem) {
      throw new Error('insert failed');
    }

    const probe: LibraryLinkProbePort = {
      probe: vi.fn(async (url: string) => url === deletedUrl),
    };
    const service = new LibraryLinkcheckService(repository, probe);
    await service.runSweep();

    expect(probe.probe).not.toHaveBeenCalledWith(deletedUrl);

    const [row] = await client.db
      .select({
        isReachable: library_items.isReachable,
        lastCheckedAt: library_items.lastCheckedAt,
      })
      .from(library_items)
      .where(eq(library_items.id, deletedItem.id));

    expect(row?.isReachable).toBeNull();
    expect(row?.lastCheckedAt).toBeNull();
  });

  it('prefers never-checked items over already-checked when batch is full', async (context) => {
    if (!dockerAvailable || !client || !repository) {
      context.skip();
      return;
    }

    const staleCheckedAt = new Date('2020-01-01T00:00:00.000Z');
    const neverCheckedUrl = 'https://example.com/linkcheck-never-checked';

    const [neverCheckedItem] = await client.db
      .insert(library_items)
      .values({
        submittedBy,
        categoryId,
        itemType: 'article',
        url: neverCheckedUrl,
        urlHash: `hash-${crypto.randomUUID()}`,
        status: 'published',
        lastCheckedAt: null,
      })
      .returning({ id: library_items.id });
    if (!neverCheckedItem) {
      throw new Error('insert failed');
    }

    const fillerRows = Array.from({ length: 200 }, (_, index) => ({
      submittedBy,
      categoryId,
      itemType: 'article' as const,
      url: `https://example.com/linkcheck-filler-${index}`,
      urlHash: `hash-filler-${crypto.randomUUID()}-${index}`,
      status: 'published' as const,
      lastCheckedAt: staleCheckedAt,
    }));
    await client.db.insert(library_items).values(fillerRows);

    const batch = await repository.listItemsForLinkCheck(200);

    expect(batch[0]?.id).toBe(neverCheckedItem.id);
  });
});
