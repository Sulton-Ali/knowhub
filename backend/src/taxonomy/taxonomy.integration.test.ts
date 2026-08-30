import path from 'node:path';

import { getQueueToken } from '@nestjs/bullmq';
import { type INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import {
  ErrorCode,
  adminCategoriesResponseSchema,
  apiErrorEnvelopeSchema,
  categoriesResponseSchema,
} from '@knowhub/contracts';

import { AppModule } from '../app.module';
import { BETTER_AUTH } from '../auth/auth.constants';
import type { KnowHubAuth } from '../auth/create-better-auth';
import { AppConfigModule } from '../config/app-config.module';
import { validEnvFixture } from '../config/env.schema';
import { closeDbClient, createDbClient } from '../db/client';
import { seedDatabase } from '../db/seed';
import { content_items } from '../db/schema/content.schema';
import { user_roles } from '../db/schema/identity.schema';
import { routesOutsideV1Prefix } from '../http-routes-outside-v1';
import { ApiExceptionFilter } from '../http/api-exception.filter';
import { MEDIA_PROCESS_QUEUE } from '../media/media-process.constants';
import {
  isContainerRuntimeAvailable,
  startInfraTestContainers,
  type StartedInfraTestContainers,
} from '../testing/infra-containers';
import { IntegrationConfigModule } from '../testing/integration-config.module';

const THREE_LOCALES = {
  uz: { name: 'Uz nom', description: 'Uz' },
  ru: { name: 'Ru имя', description: 'Ru' },
  en: { name: 'En name', description: 'En' },
};

function uniqueSlug(prefix: string): string {
  return `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
}

describe('Categories HTTP (Testcontainers)', () => {
  let infra: StartedInfraTestContainers | undefined;
  let dockerAvailable = false;
  let app: INestApplication;
  let auth: KnowHubAuth;
  let moderatorToken: string;
  let studentToken: string;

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
        name: 'Taxonomy Mod',
        email: 'taxonomy-mod@example.com',
        password: 'ValidPass123!',
      } as never,
      headers: new Headers(),
    });
    const modSignIn = await auth.api.signInEmail({
      body: { email: 'taxonomy-mod@example.com', password: 'ValidPass123!' },
      headers: new Headers(),
    });
    moderatorToken = modSignIn.token;
    const modSession = await auth.api.getSession({
      headers: new Headers({ authorization: `Bearer ${moderatorToken}` }),
    });
    const modUserId = modSession!.user!.id;
    const db = createDbClient(process.env['DATABASE_URL']!);
    await db.db.insert(user_roles).values({ userId: modUserId, role: 'moderator' });
    await closeDbClient(db);

    await auth.api.signUpEmail({
      body: {
        name: 'Taxonomy Student',
        email: 'taxonomy-student@example.com',
        password: 'ValidPass123!',
      } as never,
      headers: new Headers(),
    });
    const studentSignIn = await auth.api.signInEmail({
      body: { email: 'taxonomy-student@example.com', password: 'ValidPass123!' },
      headers: new Headers(),
    });
    studentToken = studentSignIn.token;
  }, 180_000);

  afterAll(async () => {
    await app?.close();
    await infra?.stop();
  });

  it('allows a third-level category', async (context) => {
    if (!dockerAvailable) {
      context.skip();
      return;
    }

    const rootSlug = uniqueSlug('cat-root');
    const rootRes = await request(app.getHttpServer())
      .post('/v1/admin/categories')
      .set('Authorization', `Bearer ${moderatorToken}`)
      .send({
        slug: rootSlug,
        isActive: false,
        translations: THREE_LOCALES,
      });
    expect(rootRes.status).toBe(201);
    const rootId = rootRes.body.id as string;

    const midRes = await request(app.getHttpServer())
      .post('/v1/admin/categories')
      .set('Authorization', `Bearer ${moderatorToken}`)
      .send({
        parentId: rootId,
        slug: uniqueSlug('cat-mid'),
        isActive: false,
        translations: THREE_LOCALES,
      });
    expect(midRes.status).toBe(201);
    expect(midRes.body.depth).toBe(1);

    const leafRes = await request(app.getHttpServer())
      .post('/v1/admin/categories')
      .set('Authorization', `Bearer ${moderatorToken}`)
      .send({
        parentId: midRes.body.id,
        slug: uniqueSlug('cat-leaf'),
        isActive: false,
        translations: THREE_LOCALES,
      });
    expect(leafRes.status).toBe(201);
    expect(leafRes.body.depth).toBe(2);
  });

  it('rejects a fourth-level category', async (context) => {
    if (!dockerAvailable) {
      context.skip();
      return;
    }

    const rootRes = await request(app.getHttpServer())
      .post('/v1/admin/categories')
      .set('Authorization', `Bearer ${moderatorToken}`)
      .send({
        slug: uniqueSlug('depth-root'),
        isActive: false,
        translations: THREE_LOCALES,
      });
    const midRes = await request(app.getHttpServer())
      .post('/v1/admin/categories')
      .set('Authorization', `Bearer ${moderatorToken}`)
      .send({
        parentId: rootRes.body.id,
        slug: uniqueSlug('depth-mid'),
        isActive: false,
        translations: THREE_LOCALES,
      });
    const leafRes = await request(app.getHttpServer())
      .post('/v1/admin/categories')
      .set('Authorization', `Bearer ${moderatorToken}`)
      .send({
        parentId: midRes.body.id,
        slug: uniqueSlug('depth-leaf'),
        isActive: false,
        translations: THREE_LOCALES,
      });

    const tooDeep = await request(app.getHttpServer())
      .post('/v1/admin/categories')
      .set('Authorization', `Bearer ${moderatorToken}`)
      .send({
        parentId: leafRes.body.id,
        slug: uniqueSlug('depth-four'),
        isActive: false,
        translations: THREE_LOCALES,
      });

    expect(tooDeep.status).toBe(400);
    const envelope = apiErrorEnvelopeSchema.parse(tooDeep.body);
    expect(envelope.error.code).toBe(ErrorCode.VALIDATION_FAILED);
    expect(envelope.error.details?.fields).toEqual(
      expect.arrayContaining([expect.objectContaining({ code: 'MAX_CATEGORY_DEPTH' })]),
    );
  });

  it('returns MISSING_TRANSLATION when activating with only two locales', async (context) => {
    if (!dockerAvailable) {
      context.skip();
      return;
    }

    const createRes = await request(app.getHttpServer())
      .post('/v1/admin/categories')
      .set('Authorization', `Bearer ${moderatorToken}`)
      .send({
        slug: uniqueSlug('two-locale'),
        isActive: false,
        translations: {
          uz: { name: 'U' },
          ru: { name: 'R' },
        },
      });
    expect(createRes.status).toBe(201);

    const activate = await request(app.getHttpServer())
      .patch(`/v1/admin/categories/${createRes.body.id}`)
      .set('Authorization', `Bearer ${moderatorToken}`)
      .send({ isActive: true });

    expect(activate.status).toBe(422);
    expect(apiErrorEnvelopeSchema.parse(activate.body).error.code).toBe(
      ErrorCode.MISSING_TRANSLATION,
    );
  });

  it('returns Russian titles for Accept-Language: ru on active categories', async (context) => {
    if (!dockerAvailable) {
      context.skip();
      return;
    }

    const slug = uniqueSlug('ru-tree');
    const createRes = await request(app.getHttpServer())
      .post('/v1/admin/categories')
      .set('Authorization', `Bearer ${moderatorToken}`)
      .send({
        slug,
        isActive: true,
        translations: {
          uz: { name: 'Daraxt UZ', description: 'd1' },
          ru: { name: 'Дерево RU', description: 'd2' },
          en: { name: 'Tree EN', description: 'd3' },
        },
      });
    expect(createRes.status).toBe(201);

    const treeRes = await request(app.getHttpServer())
      .get('/v1/categories')
      .set('Accept-Language', 'ru');

    expect(treeRes.status).toBe(200);
    const parsed = categoriesResponseSchema.parse(treeRes.body);
    const node = parsed.data.find((n) => n.slug === slug);
    expect(node).toBeDefined();
    expect(node!.name).toBe('Дерево RU');
    expect(node!.description).toBe('d2');
  });

  it('returns CATEGORY_IN_USE when delete is blocked by content FK', async (context) => {
    if (!dockerAvailable) {
      context.skip();
      return;
    }

    const createRes = await request(app.getHttpServer())
      .post('/v1/admin/categories')
      .set('Authorization', `Bearer ${moderatorToken}`)
      .send({
        slug: uniqueSlug('in-use'),
        isActive: false,
        translations: THREE_LOCALES,
      });
    expect(createRes.status).toBe(201);
    const categoryId = createRes.body.id as string;

    const modSession = await auth.api.getSession({
      headers: new Headers({ authorization: `Bearer ${moderatorToken}` }),
    });
    const authorId = modSession!.user!.id;

    const db = createDbClient(process.env['DATABASE_URL']!);
    await db.db.insert(content_items).values({
      type: 'post',
      authorId,
      categoryId,
      originalLocale: 'en',
      status: 'draft',
    });
    await closeDbClient(db);

    const delRes = await request(app.getHttpServer())
      .delete(`/v1/admin/categories/${categoryId}`)
      .set('Authorization', `Bearer ${moderatorToken}`);

    expect(delRes.status).toBe(400);
    const envelope = apiErrorEnvelopeSchema.parse(delRes.body);
    expect(envelope.error.code).toBe(ErrorCode.VALIDATION_FAILED);
    expect(envelope.error.details?.fields).toEqual(
      expect.arrayContaining([expect.objectContaining({ code: 'CATEGORY_IN_USE' })]),
    );
  });

  describe('GET /admin/categories', () => {
    it('includes an inactive category, carrying all three locales worth of translations (Phase 7 T12 — owner ruling 2026-08-30)', async (context) => {
      if (!dockerAvailable) {
        context.skip();
        return;
      }

      const slug = uniqueSlug('admin-list-inactive');
      const createRes = await request(app.getHttpServer())
        .post('/v1/admin/categories')
        .set('Authorization', `Bearer ${moderatorToken}`)
        .send({
          slug,
          isActive: false,
          translations: THREE_LOCALES,
        });
      expect(createRes.status).toBe(201);

      const res = await request(app.getHttpServer())
        .get('/v1/admin/categories')
        .set('Authorization', `Bearer ${moderatorToken}`);

      expect(res.status).toBe(200);
      const page = adminCategoriesResponseSchema.parse(res.body);
      expect(page.meta.hasMore).toBe(false); // never paginates — a bounded set

      const found = page.data.find((row) => row.slug === slug);
      expect(found).toBeDefined(); // the deliberate point of this test — inactive categories are NOT filtered out
      expect(found!.isActive).toBe(false);
      expect(found!.translations.uz).toEqual(THREE_LOCALES.uz);
      expect(found!.translations.ru).toEqual(THREE_LOCALES.ru);
      expect(found!.translations.en).toEqual(THREE_LOCALES.en);
    });

    it('a non-moderator cannot list admin categories', async (context) => {
      if (!dockerAvailable) {
        context.skip();
        return;
      }

      const res = await request(app.getHttpServer())
        .get('/v1/admin/categories')
        .set('Authorization', `Bearer ${studentToken}`);

      expect(res.status).toBe(403);
    });
  });
});
