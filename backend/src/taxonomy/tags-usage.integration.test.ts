import path from 'node:path';

import { getQueueToken } from '@nestjs/bullmq';
import { type INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { eq } from 'drizzle-orm';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { adminTagsResponseSchema, tagsResponseSchema } from '@knowhub/contracts';

import { AppModule } from '../app.module';
import { BETTER_AUTH } from '../auth/auth.constants';
import type { KnowHubAuth } from '../auth/create-better-auth';
import { AppConfigModule } from '../config/app-config.module';
import { validEnvFixture } from '../config/env.schema';
import { closeDbClient, createDbClient } from '../db/client';
import { seedDatabase } from '../db/seed';
import { content_items } from '../db/schema/content.schema';
import { categories, tags } from '../db/schema/taxonomy.schema';
import { user_roles } from '../db/schema/identity.schema';
import { ContentRepository } from '../content/content.repository';
import { routesOutsideV1Prefix } from '../http-routes-outside-v1';
import { ApiExceptionFilter } from '../http/api-exception.filter';
import { MEDIA_PROCESS_QUEUE } from '../media/media-process.constants';
import { TAXONOMY_TAG_COUNT_REBUILD_QUEUE } from './taxonomy-tag-count-rebuild.constants';
import { TaxonomyTagCountRebuildService } from './taxonomy-tag-count-rebuild.service';
import { TaxonomyRepository } from './taxonomy.repository';
import {
  isContainerRuntimeAvailable,
  startInfraTestContainers,
  type StartedInfraTestContainers,
} from '../testing/infra-containers';
import { IntegrationConfigModule } from '../testing/integration-config.module';

function uniqueSlug(prefix: string): string {
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

describe('Tags and usage_count (Testcontainers)', () => {
  let infra: StartedInfraTestContainers | undefined;
  let dockerAvailable = false;
  let app: INestApplication;
  let auth: KnowHubAuth;
  let moderatorToken: string;
  let studentToken: string;
  let authorId: string;
  let categoryId: string;
  let contentRepository: ContentRepository;
  let taxonomyRepository: TaxonomyRepository;
  let rebuildService: TaxonomyTagCountRebuildService;

  beforeAll(async () => {
    dockerAvailable = await isContainerRuntimeAvailable();
    if (!dockerAvailable) {
      return;
    }

    infra = await startInfraTestContainers();
    Object.assign(process.env, validEnvFixture, infra.env);

    const client = createDbClient(process.env['DATABASE_URL']!);
    await migrate(client.db, { migrationsFolder: path.join(__dirname, '../../drizzle') });
    await seedDatabase(client);
    const [category] = await client.db
      .select({ id: categories.id })
      .from(categories)
      .where(eq(categories.slug, 'general'))
      .limit(1);
    categoryId = category!.id;
    await closeDbClient(client);

    const moduleRef = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideModule(AppConfigModule)
      .useModule(IntegrationConfigModule.register())
      .overrideProvider(getQueueToken(MEDIA_PROCESS_QUEUE))
      .useValue({
        add: vi.fn(),
        getJob: vi.fn(async () => undefined),
      })
      .overrideProvider(getQueueToken(TAXONOMY_TAG_COUNT_REBUILD_QUEUE))
      .useValue({
        add: vi.fn(),
        getJob: vi.fn(async () => undefined),
      })
      .compile();

    app = moduleRef.createNestApplication();
    app.useGlobalFilters(new ApiExceptionFilter());
    app.setGlobalPrefix('v1', { exclude: [...routesOutsideV1Prefix] });
    await app.init();

    auth = moduleRef.get(BETTER_AUTH);
    contentRepository = moduleRef.get(ContentRepository);
    taxonomyRepository = moduleRef.get(TaxonomyRepository);
    rebuildService = moduleRef.get(TaxonomyTagCountRebuildService);

    await auth.api.signUpEmail({
      body: {
        name: 'Tag Mod',
        email: 'tag-mod@example.com',
        password: 'ValidPass123!',
      } as never,
      headers: new Headers(),
    });
    const modSignIn = await auth.api.signInEmail({
      body: { email: 'tag-mod@example.com', password: 'ValidPass123!' },
      headers: new Headers(),
    });
    moderatorToken = modSignIn.token;
    const modSession = await auth.api.getSession({
      headers: new Headers({ authorization: `Bearer ${moderatorToken}` }),
    });
    authorId = modSession!.user!.id;

    const db = createDbClient(process.env['DATABASE_URL']!);
    await db.db.insert(user_roles).values({ userId: authorId, role: 'moderator' });
    await closeDbClient(db);

    await auth.api.signUpEmail({
      body: {
        name: 'Tag Student',
        email: 'tag-student@example.com',
        password: 'ValidPass123!',
      } as never,
      headers: new Headers(),
    });
    const studentSignIn = await auth.api.signInEmail({
      body: { email: 'tag-student@example.com', password: 'ValidPass123!' },
      headers: new Headers(),
    });
    studentToken = studentSignIn.token;
  }, 180_000);

  afterAll(async () => {
    await app?.close();
    await infra?.stop();
  });

  async function createTag(slug: string, nameEn: string): Promise<string> {
    const res = await request(app.getHttpServer())
      .post('/v1/admin/tags')
      .set('Authorization', `Bearer ${moderatorToken}`)
      .send({
        slug,
        translations: { en: { name: nameEn } },
      });
    expect(res.status).toBe(201);
    return res.body.id as string;
  }

  async function insertDraftContent(): Promise<string> {
    const db = createDbClient(process.env['DATABASE_URL']!);
    const [row] = await db.db
      .insert(content_items)
      .values({
        type: 'post',
        authorId,
        categoryId,
        originalLocale: 'en',
        status: 'draft',
      })
      .returning({ id: content_items.id });
    await closeDbClient(db);
    return row!.id;
  }

  async function usageCount(tagId: string): Promise<number> {
    const row = await taxonomyRepository.findTagById(tagId);
    return row!.usageCount;
  }

  it('keeps draft tags out of usage_count and updates on publish, detach, archive', async (context) => {
    if (!dockerAvailable) {
      context.skip();
      return;
    }

    const tagId = await createTag(uniqueSlug('usage'), 'Usage tag');
    const contentId = await insertDraftContent();

    await contentRepository.attachContentTag(contentId, tagId);
    expect(await usageCount(tagId)).toBe(0);

    const db = createDbClient(process.env['DATABASE_URL']!);
    await db.db
      .update(content_items)
      .set({ status: 'in_review' })
      .where(eq(content_items.id, contentId));
    await closeDbClient(db);

    await contentRepository.publishItem(contentId, new Date());
    expect(await usageCount(tagId)).toBe(1);

    await contentRepository.detachContentTag(contentId, tagId);
    expect(await usageCount(tagId)).toBe(0);

    await contentRepository.attachContentTag(contentId, tagId);
    expect(await usageCount(tagId)).toBe(1);

    await contentRepository.archiveItem(contentId);
    expect(await usageCount(tagId)).toBe(0);
  });

  // Test-blind-spot closure, 2026-08-30 Opus review round 2, finding 11(d). A REFUSED
  // archive (blocked by a pending `in_review` revision, owner ruling 2026-08-30) must
  // leave `usage_count` exactly as it was — `archiveItem`'s own JSDoc: the pending-revision
  // gate runs BEFORE any tag-usage bookkeeping, so a refusal never reaches that code at
  // all. This proves the ordering holds, not just that the archive call itself returns
  // `undefined`.
  it('a refused archive (pending revision) leaves usage_count unchanged', async (context) => {
    if (!dockerAvailable) {
      context.skip();
      return;
    }

    const tagId = await createTag(uniqueSlug('refused-archive'), 'Refused archive tag');
    const contentId = await insertDraftContent();
    await contentRepository.attachContentTag(contentId, tagId);
    expect(await usageCount(tagId)).toBe(0);

    const db = createDbClient(process.env['DATABASE_URL']!);
    await db.db
      .update(content_items)
      .set({ status: 'in_review' })
      .where(eq(content_items.id, contentId));
    await closeDbClient(db);

    await contentRepository.publishItem(contentId, new Date());
    expect(await usageCount(tagId)).toBe(1);

    // Stage a pending published-edit revision directly — a no-op edit is enough, this
    // only needs a `content_revisions` row at `status = 'in_review'` to trip the gate.
    const staged = await contentRepository.stagePublishedEdit(
      contentId,
      authorId,
      (baseline) => baseline,
    );
    expect(staged.outcome).toBe('staged');

    const blocked = await contentRepository.archiveItem(contentId);
    expect(blocked).toBeUndefined();
    expect(await usageCount(tagId)).toBe(1);
  });

  it('rebuild job restores counts after drift', async (context) => {
    if (!dockerAvailable) {
      context.skip();
      return;
    }

    const tagId = await createTag(uniqueSlug('rebuild'), 'Rebuild tag');
    const contentId = await insertDraftContent();
    await contentRepository.attachContentTag(contentId, tagId);

    const db = createDbClient(process.env['DATABASE_URL']!);
    await db.db
      .update(content_items)
      .set({ status: 'in_review' })
      .where(eq(content_items.id, contentId));
    await closeDbClient(db);

    await contentRepository.publishItem(contentId, new Date());
    expect(await usageCount(tagId)).toBe(1);

    const driftDb = createDbClient(process.env['DATABASE_URL']!);
    await driftDb.db.update(tags).set({ usageCount: 99 }).where(eq(tags.id, tagId));
    await closeDbClient(driftDb);

    await rebuildService.rebuildAll();
    expect(await usageCount(tagId)).toBe(1);
  });

  it('returns GET /tags ordered by usage with locale names', async (context) => {
    if (!dockerAvailable) {
      context.skip();
      return;
    }

    const lowSlug = uniqueSlug('low-use');
    const highSlug = uniqueSlug('high-use');
    const lowId = await createTag(lowSlug, 'Low EN');
    const highId = await createTag(highSlug, 'High EN');

    const lowContent = await insertDraftContent();
    const highContent = await insertDraftContent();

    await contentRepository.attachContentTag(highContent, highId);
    await contentRepository.attachContentTag(lowContent, lowId);

    const prepDb = createDbClient(process.env['DATABASE_URL']!);
    for (const id of [lowContent, highContent]) {
      await prepDb.db
        .update(content_items)
        .set({ status: 'in_review' })
        .where(eq(content_items.id, id));
    }
    await closeDbClient(prepDb);

    await contentRepository.publishItem(highContent, new Date());
    await contentRepository.publishItem(lowContent, new Date());
    await contentRepository.attachContentTag(highContent, lowId);

    const listRes = await request(app.getHttpServer()).get('/v1/tags').set('Accept-Language', 'en');

    expect(listRes.status).toBe(200);
    const parsed = tagsResponseSchema.parse(listRes.body);
    const highRow = parsed.data.find((t) => t.id === highId);
    const lowRow = parsed.data.find((t) => t.id === lowId);
    expect(highRow).toBeDefined();
    expect(lowRow).toBeDefined();
    expect(highRow!.usageCount).toBe(1);
    expect(lowRow!.usageCount).toBe(2);
    expect(highRow!.name).toBe('High EN');
    expect(lowRow!.name).toBe('Low EN');

    const highIdx = parsed.data.findIndex((t) => t.id === highId);
    const lowIdx = parsed.data.findIndex((t) => t.id === lowId);
    expect(lowIdx).toBeLessThan(highIdx);
  });

  it('soft-deleting published content decrements usage_count', async (context) => {
    if (!dockerAvailable) {
      context.skip();
      return;
    }

    const tagId = await createTag(uniqueSlug('soft-del'), 'Soft del');
    const contentId = await insertDraftContent();
    await contentRepository.attachContentTag(contentId, tagId);

    const db = createDbClient(process.env['DATABASE_URL']!);
    await db.db
      .update(content_items)
      .set({ status: 'in_review' })
      .where(eq(content_items.id, contentId));
    await closeDbClient(db);

    await contentRepository.publishItem(contentId, new Date());
    expect(await usageCount(tagId)).toBe(1);

    await contentRepository.softDeleteItem(contentId, new Date());
    expect(await usageCount(tagId)).toBe(0);
  });

  describe('GET /admin/tags', () => {
    it(
      'a partially-translated tag shows the missing locale as ABSENT, never fallback-borrowed ' +
        '(Phase 7 T12b — owner ruling 2026-08-30, closes the T11c fallback-resurrection bug)',
      async (context) => {
        if (!dockerAvailable) {
          context.skip();
          return;
        }

        const slug = uniqueSlug('admin-partial');
        const createRes = await request(app.getHttpServer())
          .post('/v1/admin/tags')
          .set('Authorization', `Bearer ${moderatorToken}`)
          .send({
            slug,
            // Deliberately only uz and en — no ru row at all.
            translations: { uz: { name: 'Uz nom' }, en: { name: 'En name' } },
          });
        expect(createRes.status).toBe(201);

        const res = await request(app.getHttpServer())
          .get('/v1/admin/tags')
          .set('Authorization', `Bearer ${moderatorToken}`);

        expect(res.status).toBe(200);
        const page = adminTagsResponseSchema.parse(res.body);
        expect(page.meta.hasMore).toBe(false); // never paginates

        const found = page.data.find((row) => row.slug === slug);
        expect(found).toBeDefined();
        expect(found!.translations.uz).toEqual({ name: 'Uz nom' });
        expect(found!.translations.en).toEqual({ name: 'En name' });
        // The deliberate point of this test: ru has no row, so it must be ABSENT from the
        // map — never filled in with a uz/en fallback the way the public GET /tags read
        // (resolveTagTranslation) deliberately does for its own single resolved `name`.
        expect(found!.translations.ru).toBeUndefined();
      },
    );

    it('a non-moderator cannot list admin tags', async (context) => {
      if (!dockerAvailable) {
        context.skip();
        return;
      }

      const res = await request(app.getHttpServer())
        .get('/v1/admin/tags')
        .set('Authorization', `Bearer ${studentToken}`);

      expect(res.status).toBe(403);
    });
  });
});
