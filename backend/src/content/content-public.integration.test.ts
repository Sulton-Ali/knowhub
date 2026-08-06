import path from 'node:path';
import { randomUUID } from 'node:crypto';

import { getQueueToken } from '@nestjs/bullmq';
import { type INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { eq } from 'drizzle-orm';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import {
  ErrorCode,
  apiErrorEnvelopeSchema,
  contentDetailResponseSchema,
  contentListResponseSchema,
  teacherPublicProfileSchema,
  teachersPublicListResponseSchema,
} from '@knowhub/contracts';

import { AppModule } from '../app.module';
import { BETTER_AUTH } from '../auth/auth.constants';
import type { KnowHubAuth } from '../auth/create-better-auth';
import { AppConfigModule } from '../config/app-config.module';
import { validEnvFixture } from '../config/env.schema';
import { closeDbClient, createDbClient } from '../db/client';
import { seedDatabase } from '../db/seed';
import { content_items } from '../db/schema/content.schema';
import { media_assets, media_variants } from '../db/schema/media.schema';
import { teacher_profiles, user_roles } from '../db/schema/identity.schema';
import { categories } from '../db/schema/taxonomy.schema';
import { routesOutsideV1Prefix } from '../http-routes-outside-v1';
import { ApiExceptionFilter } from '../http/api-exception.filter';
import { MEDIA_PROCESS_QUEUE } from '../media/media-process.constants';
import { mediaVariantObjectKey } from '../media/media.constants';
import {
  isContainerRuntimeAvailable,
  startInfraTestContainers,
  type StartedInfraTestContainers,
} from '../testing/infra-containers';
import { IntegrationConfigModule } from '../testing/integration-config.module';

const VALID_DOC = {
  type: 'doc',
  content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Public body' }] }],
};

describe('Content public reads HTTP (Testcontainers)', () => {
  let infra: StartedInfraTestContainers | undefined;
  let dockerAvailable = false;
  let app: INestApplication;
  let auth: KnowHubAuth;
  let teacherToken: string;
  let teacherId: string;
  let moderatorToken: string;
  let categoryId: string;

  async function publishPost(options: {
    title: string;
    slug: string;
    originalLocale?: 'uz' | 'ru' | 'en';
    accessLevel?: 'public' | 'registered';
    extraLocales?: { locale: 'uz' | 'ru' | 'en'; title: string; slug: string }[];
  }): Promise<string> {
    const createRes = await request(app.getHttpServer())
      .post('/v1/content')
      .set('Authorization', `Bearer ${teacherToken}`)
      .send({
        type: 'post',
        categoryId,
        originalLocale: options.originalLocale ?? 'uz',
        accessLevel: options.accessLevel ?? 'public',
      });
    expect(createRes.status).toBe(201);
    const contentId = createRes.body.id as string;

    await request(app.getHttpServer())
      .put(`/v1/content/${contentId}/translations/${options.originalLocale ?? 'uz'}`)
      .set('Authorization', `Bearer ${teacherToken}`)
      .send({
        title: options.title,
        slug: options.slug,
        bodyJson: VALID_DOC,
      });

    for (const extra of options.extraLocales ?? []) {
      await request(app.getHttpServer())
        .put(`/v1/content/${contentId}/translations/${extra.locale}`)
        .set('Authorization', `Bearer ${teacherToken}`)
        .send({
          title: extra.title,
          slug: extra.slug,
          bodyJson: VALID_DOC,
        });
    }

    await request(app.getHttpServer())
      .post(`/v1/content/${contentId}/submit`)
      .set('Authorization', `Bearer ${teacherToken}`);

    await request(app.getHttpServer())
      .post(`/v1/content/${contentId}/publish`)
      .set('Authorization', `Bearer ${moderatorToken}`);

    return contentId;
  }

  async function insertCoverMediaAsset(options: {
    ownerId: string;
    status: 'ready' | 'pending';
    includeThumbVariant?: boolean;
  }): Promise<string> {
    const mediaId = randomUUID();
    const db = createDbClient(process.env['DATABASE_URL']!);
    await db.db.insert(media_assets).values({
      id: mediaId,
      ownerId: options.ownerId,
      objectKey: `objects/original/${mediaId}`,
      mimeType: 'image/jpeg',
      byteSize: 2048,
      status: options.status,
      width: options.status === 'ready' ? 640 : null,
      height: options.status === 'ready' ? 480 : null,
      blurhash: options.status === 'ready' ? 'LKO2?U%2Tw=w]~RBVZRi};RPxuwH' : null,
      checksum: options.status === 'ready' ? 'a'.repeat(64) : null,
    });

    if (options.status === 'ready') {
      const labels = options.includeThumbVariant ? (['thumb', 'sm'] as const) : (['sm'] as const);
      for (const label of labels) {
        await db.db.insert(media_variants).values({
          mediaId,
          label,
          format: 'jpeg',
          objectKey: mediaVariantObjectKey(mediaId, label, 'jpeg'),
          width: 320,
          height: 240,
          byteSize: 1024,
        });
      }
    }

    await closeDbClient(db);
    return mediaId;
  }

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
    const [category] = await client.db.select({ id: categories.id }).from(categories).limit(1);
    if (!category) {
      throw new Error('seed category missing');
    }
    categoryId = category.id;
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
      .compile();

    app = moduleRef.createNestApplication();
    app.useGlobalFilters(new ApiExceptionFilter());
    app.setGlobalPrefix('v1', { exclude: [...routesOutsideV1Prefix] });
    await app.init();

    auth = moduleRef.get(BETTER_AUTH);

    await auth.api.signUpEmail({
      body: {
        name: 'Public Teacher',
        email: 'public-teacher@example.com',
        password: 'ValidPass123!',
      } as never,
      headers: new Headers(),
    });
    const signIn = await auth.api.signInEmail({
      body: { email: 'public-teacher@example.com', password: 'ValidPass123!' },
      headers: new Headers(),
    });
    teacherToken = signIn.token;
    const session = await auth.api.getSession({
      headers: new Headers({ authorization: `Bearer ${teacherToken}` }),
    });
    teacherId = session!.user!.id;

    const db = createDbClient(process.env['DATABASE_URL']!);
    await db.db
      .insert(teacher_profiles)
      .values({ userId: teacherId, status: 'verified' })
      .onConflictDoUpdate({
        target: teacher_profiles.userId,
        set: { status: 'verified' },
      });
    await closeDbClient(db);

    await auth.api.signUpEmail({
      body: {
        name: 'Public Mod',
        email: 'public-mod@example.com',
        password: 'ValidPass123!',
      } as never,
      headers: new Headers(),
    });
    const modSignIn = await auth.api.signInEmail({
      body: { email: 'public-mod@example.com', password: 'ValidPass123!' },
      headers: new Headers(),
    });
    moderatorToken = modSignIn.token;
    const modSession = await auth.api.getSession({
      headers: new Headers({ authorization: `Bearer ${moderatorToken}` }),
    });
    const modUserId = modSession!.user!.id;
    const modDb = createDbClient(process.env['DATABASE_URL']!);
    await modDb.db.insert(user_roles).values({ userId: modUserId, role: 'moderator' });
    await closeDbClient(modDb);
  }, 180_000);

  afterAll(async () => {
    await app?.close();
    await infra?.stop();
  });

  it('lists published content with cursor pagination and author filter', async (context) => {
    if (!dockerAvailable) {
      context.skip();
    }

    await publishPost({ title: 'Alpha', slug: 'public-alpha' });
    await publishPost({ title: 'Beta', slug: 'public-beta' });

    const page1 = await request(app.getHttpServer())
      .get('/v1/content')
      .query({ limit: 1, authorId: teacherId });
    expect(page1.status).toBe(200);
    const parsed1 = contentListResponseSchema.parse(page1.body);
    expect(parsed1.data).toHaveLength(1);
    expect(parsed1.meta.hasMore).toBe(true);

    const page2 = await request(app.getHttpServer())
      .get('/v1/content')
      .query({ limit: 1, authorId: teacherId, cursor: parsed1.meta.nextCursor });
    expect(page2.status).toBe(200);
    const parsed2 = contentListResponseSchema.parse(page2.body);
    expect(parsed1.data[0]?.id).not.toBe(parsed2.data[0]?.id);
  });

  it('returns slug detail with locale fallback flags', async (context) => {
    if (!dockerAvailable) {
      context.skip();
    }

    await publishPost({
      title: 'English only',
      slug: 'en-only-post',
      originalLocale: 'en',
    });

    const exact = await request(app.getHttpServer())
      .get('/v1/content/en-only-post')
      .set('Accept-Language', 'en');
    expect(exact.status).toBe(200);
    const exactBody = contentDetailResponseSchema.parse(exact.body);
    expect(exactBody.translationFallback).toBe(false);
    expect(exactBody.locale).toBe('en');

    const fallback = await request(app.getHttpServer())
      .get('/v1/content/en-only-post')
      .set('Accept-Language', 'uz');
    expect(fallback.status).toBe(200);
    const fallbackBody = contentDetailResponseSchema.parse(fallback.body);
    expect(fallbackBody.translationFallback).toBe(true);
    expect(fallbackBody.locale).toBe('en');
    expect(fallbackBody.bodyHtml).toContain('Public body');
  });

  it('includes cover on slug detail when cover media is ready; omits when pending', async (context) => {
    if (!dockerAvailable) {
      context.skip();
    }

    const publicBase = validEnvFixture.S3_PUBLIC_BASE_URL;

    const readyMediaId = await insertCoverMediaAsset({
      ownerId: teacherId,
      status: 'ready',
      includeThumbVariant: true,
    });
    // Cover attach is draft-only (published re-edit is out of Phase 2 scope).
    const readyDraft = await request(app.getHttpServer())
      .post('/v1/content')
      .set('Authorization', `Bearer ${teacherToken}`)
      .send({ type: 'post', categoryId, originalLocale: 'uz', accessLevel: 'public' });
    expect(readyDraft.status).toBe(201);
    const readyContentId = readyDraft.body.id as string;

    const patchReady = await request(app.getHttpServer())
      .patch(`/v1/content/${readyContentId}`)
      .set('Authorization', `Bearer ${teacherToken}`)
      .send({ coverMediaId: readyMediaId });
    expect(patchReady.status).toBe(200);

    await request(app.getHttpServer())
      .put(`/v1/content/${readyContentId}/translations/uz`)
      .set('Authorization', `Bearer ${teacherToken}`)
      .send({ title: 'Ready cover', slug: 'ready-cover-post', bodyJson: VALID_DOC });
    await request(app.getHttpServer())
      .post(`/v1/content/${readyContentId}/submit`)
      .set('Authorization', `Bearer ${teacherToken}`);
    await request(app.getHttpServer())
      .post(`/v1/content/${readyContentId}/publish`)
      .set('Authorization', `Bearer ${moderatorToken}`);

    const readyDetail = await request(app.getHttpServer()).get('/v1/content/ready-cover-post');
    expect(readyDetail.status).toBe(200);
    const readyBody = contentDetailResponseSchema.parse(readyDetail.body);
    expect(readyBody.coverMediaId).toBe(readyMediaId);
    expect(readyBody.cover).toBeDefined();
    expect(readyBody.cover?.blurhash).toBeTruthy();
    expect(readyBody.cover?.variants.some((v) => v.label === 'thumb')).toBe(false);
    expect(readyBody.cover?.variants).toEqual(
      expect.arrayContaining([
        expect.objectContaining({
          label: 'sm',
          format: 'jpeg',
          url: `${publicBase}/objects/variants/${readyMediaId}/sm.jpeg`,
        }),
      ]),
    );

    const pendingMediaId = await insertCoverMediaAsset({
      ownerId: teacherId,
      status: 'pending',
    });
    const pendingContentId = await publishPost({
      title: 'Pending cover',
      slug: 'pending-cover-post',
    });
    const linkDb = createDbClient(process.env['DATABASE_URL']!);
    await linkDb.db
      .update(content_items)
      .set({ coverMediaId: pendingMediaId })
      .where(eq(content_items.id, pendingContentId));
    await closeDbClient(linkDb);

    const pendingDetail = await request(app.getHttpServer()).get('/v1/content/pending-cover-post');
    expect(pendingDetail.status).toBe(200);
    const pendingBody = contentDetailResponseSchema.parse(pendingDetail.body);
    expect(pendingBody.coverMediaId).toBe(pendingMediaId);
    expect(pendingBody.cover).toBeUndefined();
  });

  it('increments view_count asynchronously', async (context) => {
    if (!dockerAvailable) {
      context.skip();
    }

    const contentId = await publishPost({ title: 'Views', slug: 'view-count-post' });

    const client = createDbClient(process.env['DATABASE_URL']!);
    const before = await client.db
      .select({ viewCount: content_items.viewCount })
      .from(content_items)
      .where(eq(content_items.id, contentId));
    await closeDbClient(client);

    const detail = await request(app.getHttpServer()).get('/v1/content/view-count-post');
    expect(detail.status).toBe(200);

    await new Promise((resolve) => {
      setTimeout(resolve, 200);
    });

    const client2 = createDbClient(process.env['DATABASE_URL']!);
    const after = await client2.db
      .select({ viewCount: content_items.viewCount })
      .from(content_items)
      .where(eq(content_items.id, contentId));
    await closeDbClient(client2);

    expect(after[0]?.viewCount).toBe((before[0]?.viewCount ?? 0) + 1);
  });

  it('returns related published items in the same category', async (context) => {
    if (!dockerAvailable) {
      context.skip();
    }

    const primary = await publishPost({ title: 'Primary', slug: 'related-primary' });
    await publishPost({ title: 'Sibling', slug: 'related-sibling' });

    const related = await request(app.getHttpServer()).get(`/v1/content/${primary}/related`);
    expect(related.status).toBe(200);
    const parsed = contentListResponseSchema.parse(related.body);
    expect(parsed.data.some((row) => row.slug === 'related-sibling')).toBe(true);
    expect(parsed.data.every((row) => row.id !== primary)).toBe(true);
  });

  it('hides non-published and draft content from public list', async (context) => {
    if (!dockerAvailable) {
      context.skip();
    }

    const createRes = await request(app.getHttpServer())
      .post('/v1/content')
      .set('Authorization', `Bearer ${teacherToken}`)
      .send({ type: 'post', categoryId, originalLocale: 'uz' });
    const draftId = createRes.body.id as string;
    await request(app.getHttpServer())
      .put(`/v1/content/${draftId}/translations/uz`)
      .set('Authorization', `Bearer ${teacherToken}`)
      .send({ title: 'Draft hidden', slug: 'draft-hidden', bodyJson: VALID_DOC });

    const list = await request(app.getHttpServer()).get('/v1/content');
    expect(list.status).toBe(200);
    const parsed = contentListResponseSchema.parse(list.body);
    expect(parsed.data.some((row) => row.id === draftId)).toBe(false);

    const detail = await request(app.getHttpServer()).get('/v1/content/draft-hidden');
    expect(detail.status).toBe(404);
  });

  it('enforces registered accessLevel on list and detail', async (context) => {
    if (!dockerAvailable) {
      context.skip();
    }

    const contentId = await publishPost({
      title: 'Members only',
      slug: 'registered-only',
      accessLevel: 'registered',
    });

    const listAnon = await request(app.getHttpServer()).get('/v1/content');
    const listParsed = contentListResponseSchema.parse(listAnon.body);
    expect(listParsed.data.some((row) => row.id === contentId)).toBe(false);

    const detailAnon = await request(app.getHttpServer()).get('/v1/content/registered-only');
    expect(detailAnon.status).toBe(403);
    expect(apiErrorEnvelopeSchema.parse(detailAnon.body).error.code).toBe(ErrorCode.ACCESS_DENIED);

    const detailAuthed = await request(app.getHttpServer())
      .get('/v1/content/registered-only')
      .set('Authorization', `Bearer ${teacherToken}`);
    expect(detailAuthed.status).toBe(200);
    expect(contentDetailResponseSchema.parse(detailAuthed.body).accessLevel).toBe('registered');
  });

  it('returns verified teacher profile with published content', async (context) => {
    if (!dockerAvailable) {
      context.skip();
    }

    await publishPost({ title: 'Teacher item', slug: 'teacher-public-item' });

    const response = await request(app.getHttpServer()).get(`/v1/teachers/${teacherId}`);
    expect(response.status).toBe(200);
    const profile = teacherPublicProfileSchema.parse(response.body);
    expect(profile.content.data.some((row) => row.slug === 'teacher-public-item')).toBe(true);
  });

  it('paginates GET /teachers with limit and cursor', async (context) => {
    if (!dockerAvailable) {
      context.skip();
    }

    async function addVerifiedTeacher(
      email: string,
      name: string,
      followerCount: number,
    ): Promise<string> {
      await auth.api.signUpEmail({
        body: { name, email, password: 'ValidPass123!' } as never,
        headers: new Headers(),
      });
      const signIn = await auth.api.signInEmail({
        body: { email, password: 'ValidPass123!' },
        headers: new Headers(),
      });
      const session = await auth.api.getSession({
        headers: new Headers({ authorization: `Bearer ${signIn.token}` }),
      });
      const userId = session!.user!.id;
      const db = createDbClient(process.env['DATABASE_URL']!);
      await db.db
        .insert(teacher_profiles)
        .values({ userId, status: 'verified', followerCount })
        .onConflictDoUpdate({
          target: teacher_profiles.userId,
          set: { status: 'verified', followerCount },
        });
      await closeDbClient(db);
      return userId;
    }

    const highId = await addVerifiedTeacher('teacher-high@example.com', 'High Followers', 100);
    const lowId = await addVerifiedTeacher('teacher-low@example.com', 'Low Followers', 1);

    const page1 = await request(app.getHttpServer()).get('/v1/teachers').query({ limit: 1 });
    expect(page1.status).toBe(200);
    const parsed1 = teachersPublicListResponseSchema.parse(page1.body);
    expect(parsed1.data).toHaveLength(1);
    expect(parsed1.meta.hasMore).toBe(true);
    expect(parsed1.meta.nextCursor).toBeDefined();
    expect(parsed1.data[0]?.id).toBe(highId);

    const page2 = await request(app.getHttpServer())
      .get('/v1/teachers')
      .query({ limit: 1, cursor: parsed1.meta.nextCursor });
    expect(page2.status).toBe(200);
    const parsed2 = teachersPublicListResponseSchema.parse(page2.body);
    expect(parsed2.data[0]?.id).not.toBe(highId);

    const ids = new Set([parsed1.data[0]?.id, parsed2.data[0]?.id]);
    expect(ids.has(highId)).toBe(true);
    expect(ids.has(lowId)).toBe(true);
  });

  it('returns VALIDATION_FAILED for invalid ?locale= on slug detail', async (context) => {
    if (!dockerAvailable) {
      context.skip();
    }

    await publishPost({ title: 'Locale check', slug: 'locale-check-post' });

    const response = await request(app.getHttpServer())
      .get('/v1/content/locale-check-post')
      .query({ locale: 'fr' });
    expect(response.status).toBe(400);
    expect(apiErrorEnvelopeSchema.parse(response.body).error.code).toBe(
      ErrorCode.VALIDATION_FAILED,
    );
  });
});
