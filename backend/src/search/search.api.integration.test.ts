import path from 'node:path';
import { randomUUID } from 'node:crypto';

import { type INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { eq } from 'drizzle-orm';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { searchResponseSchema } from '@knowhub/contracts';

import { AppModule } from '../app.module';
import { AppConfigModule } from '../config/app-config.module';
import { validEnvFixture } from '../config/env.schema';
import { ContentRepository } from '../content/content.repository';
import { closeDbClient, createDbClient } from '../db/client';
import { seedDatabase } from '../db/seed';
import { auth_user } from '../db/schema/auth.schema';
import { content_items } from '../db/schema/content.schema';
import { categories } from '../db/schema/taxonomy.schema';
import { ApiExceptionFilter } from '../http/api-exception.filter';
import { routesOutsideV1Prefix } from '../http-routes-outside-v1';
import { bootstrapPhase3SearchIndexes } from './search-bootstrap.service';
import { buildSearchDocumentId } from './search-document-id';
import { MEILISEARCH_CLIENT, createMeilisearchClient } from './meilisearch.client';
import { meiliIndexUid } from './index-settings';
import { SearchOutboxWriter } from './search-outbox.writer';
import {
  isContainerRuntimeAvailable,
  startInfraTestContainers,
  type StartedInfraTestContainers,
} from '../testing/infra-containers';
import { IntegrationConfigModule } from '../testing/integration-config.module';

describe('GET /search (Testcontainers)', () => {
  let infra: StartedInfraTestContainers | undefined;
  let dockerAvailable = false;
  let app: INestApplication;
  let contentRepository: ContentRepository;
  let setupClient: ReturnType<typeof createDbClient>;
  let categoryId: string;
  let authorId: string;
  const prefix = validEnvFixture.MEILI_INDEX_PREFIX ?? 'knowhub';

  beforeAll(async () => {
    dockerAvailable = await isContainerRuntimeAvailable();
    if (!dockerAvailable) {
      return;
    }

    infra = await startInfraTestContainers();
    Object.assign(process.env, validEnvFixture, infra.env);

    setupClient = createDbClient(process.env['DATABASE_URL']!);
    await migrate(setupClient.db, { migrationsFolder: path.join(__dirname, '../../drizzle') });
    await seedDatabase(setupClient);

    const [category] = await setupClient.db.select({ id: categories.id }).from(categories).limit(1);
    if (!category) {
      throw new Error('seed category missing');
    }
    categoryId = category.id;

    authorId = randomUUID();
    await setupClient.db.insert(auth_user).values({
      id: authorId,
      name: 'Search API Author',
      email: `search-api-${authorId}@example.com`,
    });

    const meili = createMeilisearchClient(
      infra.env.MEILI_URL,
      validEnvFixture.MEILI_MASTER_KEY ?? 'knowhub-dev-master-key-min-16-bytes',
    );
    await bootstrapPhase3SearchIndexes(meili, prefix);

    const searchOutboxWriter = new SearchOutboxWriter();
    contentRepository = new ContentRepository(setupClient, searchOutboxWriter);

    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideModule(AppConfigModule)
      .useModule(IntegrationConfigModule.register())
      .compile();

    app = moduleRef.createNestApplication();
    app.setGlobalPrefix('v1', { exclude: [...routesOutsideV1Prefix] });
    app.useGlobalFilters(new ApiExceptionFilter());
    await app.init();
  }, 180_000);

  afterAll(async () => {
    await app?.close();
    if (setupClient) {
      await closeDbClient(setupClient);
    }
    await infra?.stop();
  });

  async function seedMeiliContentDocument(options: {
    contentId: string;
    locale: 'uz' | 'ru' | 'en';
    title: string;
    slug: string;
    type?: 'post' | 'video' | 'gallery';
  }): Promise<void> {
    const meili = createMeilisearchClient(
      infra!.env.MEILI_URL,
      validEnvFixture.MEILI_MASTER_KEY ?? 'knowhub-dev-master-key-min-16-bytes',
    );
    const uid = meiliIndexUid(prefix, 'content');
    const task = await meili.index(uid).addDocuments([
      {
        id: buildSearchDocumentId(options.contentId, options.locale),
        locale: options.locale,
        type: options.type ?? 'post',
        title: options.title,
        summary: options.title,
        body: options.title,
        tags: [],
        categoryId,
        tagIds: [],
        authorId,
      },
    ]);
    const finished = await meili.tasks.waitForTask(task.taskUid);
    if (finished.status !== 'succeeded') {
      throw new Error(`meili addDocuments failed: ${JSON.stringify(finished.error)}`);
    }
  }

  async function insertDraftWithTranslation(title: string): Promise<string> {
    const item = await contentRepository.insertItem({
      authorId,
      categoryId,
      type: 'post',
      originalLocale: 'uz',
      accessLevel: 'public',
    });
    await contentRepository.upsertTranslation({
      contentId: item.id,
      locale: 'uz',
      title,
      slug: `${title.toLowerCase().replaceAll(/\s+/g, '-')}-${item.id.slice(0, 8)}`,
      summary: title,
      bodyJson: { type: 'doc', content: [] },
      bodyHtml: '<p>x</p>',
      bodyText: 'x',
    });
    return item.id;
  }

  /**
   * `publishItem` now gates on `status = 'in_review'` (the same atomic predicate
   * moderation's decide() relies on) — `insertDraftWithTranslation` leaves the item in
   * `draft`, so tests that want it published must move it through `in_review` first.
   */
  async function publishDraft(contentId: string): Promise<void> {
    await contentRepository.updateItem(contentId, { status: 'in_review' });
    await contentRepository.publishItem(contentId, new Date());
  }

  it('returns a published hit hydrated from Postgres when Meili is seeded', async (context) => {
    if (!dockerAvailable) {
      context.skip();
    }

    const title = `Published Search Hit ${randomUUID()}`;
    const contentId = await insertDraftWithTranslation(title);
    await publishDraft(contentId);
    await seedMeiliContentDocument({ contentId, locale: 'uz', title, slug: 'published-hit' });

    const res = await request(app.getHttpServer())
      .get('/v1/search')
      .query({ q: title })
      .set('Accept-Language', 'uz');

    expect(res.status).toBe(200);
    const body = searchResponseSchema.parse(res.body);
    expect(body.meta.degraded).toBe(false);
    expect(body.data.some((row) => row.kind === 'content' && row.id === contentId)).toBe(true);
  });

  it('does not return draft content that still exists in Meili', async (context) => {
    if (!dockerAvailable) {
      context.skip();
    }

    const title = `Draft In Meili ${randomUUID()}`;
    const contentId = await insertDraftWithTranslation(title);
    await seedMeiliContentDocument({ contentId, locale: 'uz', title, slug: 'draft-in-meili' });

    const res = await request(app.getHttpServer())
      .get('/v1/search')
      .query({ q: title })
      .set('Accept-Language', 'uz');

    expect(res.status).toBe(200);
    const body = searchResponseSchema.parse(res.body);
    expect(body.data.some((row) => row.kind === 'content' && row.id === contentId)).toBe(false);
  });

  it('returns degraded Postgres fallback when Meilisearch is unreachable', async (context) => {
    if (!dockerAvailable) {
      context.skip();
    }

    const title = `Fallback Trigram ${randomUUID()}`;
    const contentId = await insertDraftWithTranslation(title);
    await publishDraft(contentId);

    const previousMeiliUrl = process.env['MEILI_URL'];
    process.env['MEILI_URL'] = 'http://127.0.0.1:9';

    const fallbackModuleRef = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideModule(AppConfigModule)
      .useModule(IntegrationConfigModule.register())
      .overrideProvider(MEILISEARCH_CLIENT)
      .useValue(
        createMeilisearchClient(
          'http://127.0.0.1:9',
          validEnvFixture.MEILI_MASTER_KEY ?? 'knowhub-dev-master-key-min-16-bytes',
        ),
      )
      .compile();
    const fallbackApp = fallbackModuleRef.createNestApplication();
    fallbackApp.setGlobalPrefix('v1', { exclude: [...routesOutsideV1Prefix] });
    fallbackApp.useGlobalFilters(new ApiExceptionFilter());
    await fallbackApp.init();

    try {
      const res = await request(fallbackApp.getHttpServer())
        .get('/v1/search')
        .query({ q: title })
        .set('Accept-Language', 'uz');

      expect(res.status).toBe(200);
      const body = searchResponseSchema.parse(res.body);
      expect(body.meta.degraded).toBe(true);
      expect(body.data.some((row) => row.kind === 'content' && row.id === contentId)).toBe(true);
    } finally {
      process.env['MEILI_URL'] = previousMeiliUrl;
      await fallbackApp.close();
    }
  });

  it('soft-deleted published content in Meili is not returned', async (context) => {
    if (!dockerAvailable) {
      context.skip();
    }

    const title = `Deleted In Db ${randomUUID()}`;
    const contentId = await insertDraftWithTranslation(title);
    await publishDraft(contentId);
    await seedMeiliContentDocument({ contentId, locale: 'uz', title, slug: 'deleted-in-db' });

    await setupClient.db
      .update(content_items)
      .set({ deletedAt: new Date() })
      .where(eq(content_items.id, contentId));

    const res = await request(app.getHttpServer())
      .get('/v1/search')
      .query({ q: title })
      .set('Accept-Language', 'uz');

    expect(res.status).toBe(200);
    const body = searchResponseSchema.parse(res.body);
    expect(body.data.some((row) => row.kind === 'content' && row.id === contentId)).toBe(false);
  });
});
