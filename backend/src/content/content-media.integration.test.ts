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
  contentGalleryResponseSchema,
} from '@knowhub/contracts';

import { AppModule } from '../app.module';
import { BETTER_AUTH } from '../auth/auth.constants';
import type { KnowHubAuth } from '../auth/create-better-auth';
import { AppConfigModule } from '../config/app-config.module';
import { validEnvFixture } from '../config/env.schema';
import { closeDbClient, createDbClient } from '../db/client';
import { seedDatabase } from '../db/seed';
import { content_media } from '../db/schema/content.schema';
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
  content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Gallery body' }] }],
};

describe('Content gallery HTTP (Testcontainers)', () => {
  let infra: StartedInfraTestContainers | undefined;
  let dockerAvailable = false;
  let app: INestApplication;
  let auth: KnowHubAuth;
  let teacherToken: string;
  let teacherId: string;
  let otherTeacherToken: string;
  let moderatorToken: string;
  let categoryId: string;

  async function insertMediaAsset(options: {
    ownerId: string;
    status: 'ready' | 'pending';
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
      await db.db.insert(media_variants).values({
        mediaId,
        label: 'sm',
        format: 'jpeg',
        objectKey: mediaVariantObjectKey(mediaId, 'sm', 'jpeg'),
        width: 320,
        height: 240,
        byteSize: 1024,
      });
    }
    await closeDbClient(db);
    return mediaId;
  }

  async function createDraft(): Promise<string> {
    const res = await request(app.getHttpServer())
      .post('/v1/content')
      .set('Authorization', `Bearer ${teacherToken}`)
      .send({ type: 'photo_gallery', categoryId, originalLocale: 'uz', accessLevel: 'public' });
    expect(res.status).toBe(201);
    return res.body.id as string;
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

    async function signUpAndVerifyTeacher(
      email: string,
      name: string,
    ): Promise<{ token: string; id: string }> {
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
        .values({ userId, status: 'verified' })
        .onConflictDoUpdate({ target: teacher_profiles.userId, set: { status: 'verified' } });
      await closeDbClient(db);
      return { token: signIn.token, id: userId };
    }

    const teacher = await signUpAndVerifyTeacher('gallery-teacher@example.com', 'Gallery Teacher');
    teacherToken = teacher.token;
    teacherId = teacher.id;

    const other = await signUpAndVerifyTeacher('gallery-other@example.com', 'Gallery Other');
    otherTeacherToken = other.token;

    await auth.api.signUpEmail({
      body: {
        name: 'Gallery Mod',
        email: 'gallery-mod@example.com',
        password: 'ValidPass123!',
      } as never,
      headers: new Headers(),
    });
    const modSignIn = await auth.api.signInEmail({
      body: { email: 'gallery-mod@example.com', password: 'ValidPass123!' },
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

  it('replaces the gallery and hydrates it on GET /content/mine/{id}', async (context) => {
    if (!dockerAvailable) {
      context.skip();
    }

    const contentId = await createDraft();
    const mediaA = await insertMediaAsset({ ownerId: teacherId, status: 'ready' });
    const mediaB = await insertMediaAsset({ ownerId: teacherId, status: 'ready' });

    const putRes = await request(app.getHttpServer())
      .put(`/v1/content/${contentId}/media`)
      .set('Authorization', `Bearer ${teacherToken}`)
      .send({
        items: [{ mediaId: mediaA, caption: { uz: 'Birinchi' } }, { mediaId: mediaB }],
      });
    expect(putRes.status).toBe(200);
    const putBody = contentGalleryResponseSchema.parse(putRes.body);
    expect(putBody.gallery.map((g) => g.mediaId)).toEqual([mediaA, mediaB]);
    expect(putBody.gallery[0]?.sortOrder).toBe(0);
    expect(putBody.gallery[0]?.caption).toEqual({ uz: 'Birinchi' });
    expect(putBody.gallery[1]?.caption).toEqual({});
    expect(putBody.gallery[0]?.variants.length).toBeGreaterThan(0);

    const mineRes = await request(app.getHttpServer())
      .get(`/v1/content/mine/${contentId}`)
      .set('Authorization', `Bearer ${teacherToken}`);
    expect(mineRes.status).toBe(200);
    expect(mineRes.body.gallery.map((g: { mediaId: string }) => g.mediaId)).toEqual([
      mediaA,
      mediaB,
    ]);
  });

  it('replacement is atomic and the (content_id, media_id) PK survives a reorder', async (context) => {
    if (!dockerAvailable) {
      context.skip();
    }

    const contentId = await createDraft();
    const mediaA = await insertMediaAsset({ ownerId: teacherId, status: 'ready' });
    const mediaB = await insertMediaAsset({ ownerId: teacherId, status: 'ready' });

    const first = await request(app.getHttpServer())
      .put(`/v1/content/${contentId}/media`)
      .set('Authorization', `Bearer ${teacherToken}`)
      .send({ items: [{ mediaId: mediaA }, { mediaId: mediaB }] });
    expect(first.status).toBe(200);

    // Reorder: same two ids, swapped — a delete-then-reinsert must not collide with
    // itself even though both rows still land on the same primary key columns.
    const reordered = await request(app.getHttpServer())
      .put(`/v1/content/${contentId}/media`)
      .set('Authorization', `Bearer ${teacherToken}`)
      .send({ items: [{ mediaId: mediaB }, { mediaId: mediaA }] });
    expect(reordered.status).toBe(200);
    const reorderedBody = contentGalleryResponseSchema.parse(reordered.body);
    expect(reorderedBody.gallery.map((g) => g.mediaId)).toEqual([mediaB, mediaA]);
    expect(reorderedBody.gallery.map((g) => g.sortOrder)).toEqual([0, 1]);

    const db = createDbClient(process.env['DATABASE_URL']!);
    const rows = await db.db
      .select()
      .from(content_media)
      .where(eq(content_media.contentId, contentId));
    await closeDbClient(db);
    // Exactly two rows survive the reorder — no leftover/duplicate row from the
    // delete-then-reinsert colliding with itself on the (content_id, media_id) PK.
    expect(rows).toHaveLength(2);
  });

  it('returns 403 NOT_OWNER when another teacher replaces the gallery', async (context) => {
    if (!dockerAvailable) {
      context.skip();
    }

    const contentId = await createDraft();
    const mediaA = await insertMediaAsset({ ownerId: teacherId, status: 'ready' });

    const res = await request(app.getHttpServer())
      .put(`/v1/content/${contentId}/media`)
      .set('Authorization', `Bearer ${otherTeacherToken}`)
      .send({ items: [{ mediaId: mediaA }] });
    expect(res.status).toBe(403);
    expect(apiErrorEnvelopeSchema.parse(res.body).error.code).toBe(ErrorCode.NOT_OWNER);
  });

  it('rejects with NOT_EDITABLE once the item is published', async (context) => {
    if (!dockerAvailable) {
      context.skip();
    }

    const contentId = await createDraft();
    await request(app.getHttpServer())
      .put(`/v1/content/${contentId}/translations/uz`)
      .set('Authorization', `Bearer ${teacherToken}`)
      .send({ title: 'Gallery item', bodyJson: VALID_DOC });
    await request(app.getHttpServer())
      .post(`/v1/content/${contentId}/submit`)
      .set('Authorization', `Bearer ${teacherToken}`);
    await request(app.getHttpServer())
      .post(`/v1/content/${contentId}/publish`)
      .set('Authorization', `Bearer ${moderatorToken}`);

    const mediaA = await insertMediaAsset({ ownerId: teacherId, status: 'ready' });
    const res = await request(app.getHttpServer())
      .put(`/v1/content/${contentId}/media`)
      .set('Authorization', `Bearer ${teacherToken}`)
      .send({ items: [{ mediaId: mediaA }] });
    expect(res.status).toBe(400);
    const body = apiErrorEnvelopeSchema.parse(res.body);
    expect(body.error.code).toBe(ErrorCode.VALIDATION_FAILED);
    expect(body.error.details).toEqual({ fields: [{ path: 'status', code: 'NOT_EDITABLE' }] });
  });

  it('rejects a pending (not-ready) media asset with MEDIA_NOT_READY', async (context) => {
    if (!dockerAvailable) {
      context.skip();
    }

    const contentId = await createDraft();
    const pending = await insertMediaAsset({ ownerId: teacherId, status: 'pending' });

    const res = await request(app.getHttpServer())
      .put(`/v1/content/${contentId}/media`)
      .set('Authorization', `Bearer ${teacherToken}`)
      .send({ items: [{ mediaId: pending }] });
    expect(res.status).toBe(400);
    const body = apiErrorEnvelopeSchema.parse(res.body);
    expect(body.error.details).toEqual({
      fields: [{ path: 'items[0].mediaId', code: 'MEDIA_NOT_READY' }],
    });
  });

  it('rejects a duplicate mediaId in one request with DUPLICATE_MEDIA_ID', async (context) => {
    if (!dockerAvailable) {
      context.skip();
    }

    const contentId = await createDraft();
    const mediaA = await insertMediaAsset({ ownerId: teacherId, status: 'ready' });

    const res = await request(app.getHttpServer())
      .put(`/v1/content/${contentId}/media`)
      .set('Authorization', `Bearer ${teacherToken}`)
      .send({ items: [{ mediaId: mediaA }, { mediaId: mediaA }] });
    expect(res.status).toBe(400);
    const body = apiErrorEnvelopeSchema.parse(res.body);
    expect(body.error.details).toEqual({ fields: [{ path: 'items', code: 'DUPLICATE_MEDIA_ID' }] });
  });

  it('hydrates gallery on public slug detail once published; an unpublished draft leaks nothing', async (context) => {
    if (!dockerAvailable) {
      context.skip();
    }

    const contentId = await createDraft();
    const mediaA = await insertMediaAsset({ ownerId: teacherId, status: 'ready' });

    await request(app.getHttpServer())
      .put(`/v1/content/${contentId}/media`)
      .set('Authorization', `Bearer ${teacherToken}`)
      .send({ items: [{ mediaId: mediaA }] });

    await request(app.getHttpServer())
      .put(`/v1/content/${contentId}/translations/uz`)
      .set('Authorization', `Bearer ${teacherToken}`)
      .send({ title: 'Public gallery', slug: 'public-gallery-item', bodyJson: VALID_DOC });

    // Not yet published — the public detail route must not reveal it, gallery included.
    const draftDetail = await request(app.getHttpServer()).get('/v1/content/public-gallery-item');
    expect(draftDetail.status).toBe(404);

    await request(app.getHttpServer())
      .post(`/v1/content/${contentId}/submit`)
      .set('Authorization', `Bearer ${teacherToken}`);
    await request(app.getHttpServer())
      .post(`/v1/content/${contentId}/publish`)
      .set('Authorization', `Bearer ${moderatorToken}`);

    const publicDetail = await request(app.getHttpServer()).get('/v1/content/public-gallery-item');
    expect(publicDetail.status).toBe(200);
    expect(publicDetail.body.gallery.map((g: { mediaId: string }) => g.mediaId)).toEqual([mediaA]);
  });
});
