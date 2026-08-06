import path from 'node:path';

import { getQueueToken } from '@nestjs/bullmq';
import { type INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { eq } from 'drizzle-orm';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { ErrorCode, apiErrorEnvelopeSchema } from '@knowhub/contracts';

import { AppModule } from '../app.module';
import { BETTER_AUTH } from '../auth/auth.constants';
import type { KnowHubAuth } from '../auth/create-better-auth';
import { AppConfigModule } from '../config/app-config.module';
import { validEnvFixture } from '../config/env.schema';
import { closeDbClient, createDbClient } from '../db/client';
import { seedDatabase } from '../db/seed';
import { library_items } from '../db/schema/library.schema';
import { teacher_profiles, user_roles } from '../db/schema/identity.schema';
import { categories } from '../db/schema/taxonomy.schema';
import { routesOutsideV1Prefix } from '../http-routes-outside-v1';
import { ApiExceptionFilter } from '../http/api-exception.filter';
import { MEDIA_PROCESS_QUEUE } from '../media/media-process.constants';
import {
  isContainerRuntimeAvailable,
  startInfraTestContainers,
  type StartedInfraTestContainers,
} from '../testing/infra-containers';
import { IntegrationConfigModule } from '../testing/integration-config.module';

describe('Library HTTP (Testcontainers)', () => {
  let infra: StartedInfraTestContainers | undefined;
  let dockerAvailable = false;
  let app: INestApplication;
  let auth: KnowHubAuth;
  let teacherToken: string;
  let moderatorToken: string;
  let categoryId: string;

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

    async function signUpVerifiedTeacher(email: string, name: string): Promise<string> {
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
        .onConflictDoUpdate({
          target: teacher_profiles.userId,
          set: { status: 'verified' },
        });
      await closeDbClient(db);
      return signIn.token;
    }

    teacherToken = await signUpVerifiedTeacher('library-teacher@example.com', 'Library Teacher');

    await auth.api.signUpEmail({
      body: {
        name: 'Library Mod',
        email: 'library-mod@example.com',
        password: 'ValidPass123!',
      } as never,
      headers: new Headers(),
    });
    const modSignIn = await auth.api.signInEmail({
      body: { email: 'library-mod@example.com', password: 'ValidPass123!' },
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
  }, 180_000);

  afterAll(async () => {
    await app?.close();
    await infra?.stop();
  });

  it('returns 409 DUPLICATE_LIBRARY_URL for normalised URL collision', async (context) => {
    if (!dockerAvailable) {
      context.skip();
    }

    const payload = {
      itemType: 'law',
      categoryId,
      translations: { uz: { title: 'Lex 1', description: 'First link' } },
    };

    const first = await request(app.getHttpServer())
      .post('/v1/library')
      .set('Authorization', `Bearer ${teacherToken}`)
      .send({ ...payload, url: 'https://www.lex.uz/docs/1/' });
    expect(first.status).toBe(201);

    const second = await request(app.getHttpServer())
      .post('/v1/library')
      .set('Authorization', `Bearer ${teacherToken}`)
      .send({ ...payload, url: 'https://lex.uz/docs/1?utm_source=telegram' });
    expect(second.status).toBe(409);
    const envelope = apiErrorEnvelopeSchema.safeParse(second.body);
    expect(envelope.success).toBe(true);
    expect(envelope.data?.error.code).toBe(ErrorCode.DUPLICATE_LIBRARY_URL);
  });

  it('public list and detail omit non-published and soft-deleted items', async (context) => {
    if (!dockerAvailable) {
      context.skip();
    }

    const createRes = await request(app.getHttpServer())
      .post('/v1/library')
      .set('Authorization', `Bearer ${teacherToken}`)
      .send({
        itemType: 'article',
        categoryId,
        url: 'https://example.com/library-public-filter',
        translations: { uz: { title: 'Hidden', description: 'Still in review' } },
      });
    expect(createRes.status).toBe(201);
    const inReviewId = createRes.body.id as string;

    const listWhileReview = await request(app.getHttpServer()).get('/v1/library');
    expect(listWhileReview.status).toBe(200);
    expect(listWhileReview.body.data.some((row: { id: string }) => row.id === inReviewId)).toBe(
      false,
    );

    const detailWhileReview = await request(app.getHttpServer()).get(`/v1/library/${inReviewId}`);
    expect(detailWhileReview.status).toBe(404);

    const publishRes = await request(app.getHttpServer())
      .patch(`/v1/library/${inReviewId}`)
      .set('Authorization', `Bearer ${moderatorToken}`)
      .send({ status: 'published' });
    expect(publishRes.status).toBe(200);

    const listPublished = await request(app.getHttpServer()).get('/v1/library');
    expect(listPublished.body.data.some((row: { id: string }) => row.id === inReviewId)).toBe(
      true,
    );

    await request(app.getHttpServer())
      .delete(`/v1/library/${inReviewId}`)
      .set('Authorization', `Bearer ${teacherToken}`);

    const detailAfterDelete = await request(app.getHttpServer()).get(`/v1/library/${inReviewId}`);
    expect(detailAfterDelete.status).toBe(404);

    const db = createDbClient(process.env['DATABASE_URL']!);
    const [row] = await db.db
      .select({ deletedAt: library_items.deletedAt })
      .from(library_items)
      .where(eq(library_items.id, inReviewId));
    await closeDbClient(db);
    expect(row?.deletedAt).not.toBeNull();
  });

  it('rejects teacher PATCH with status; moderator may publish via contract body', async (context) => {
    if (!dockerAvailable) {
      context.skip();
    }

    const createRes = await request(app.getHttpServer())
      .post('/v1/library')
      .set('Authorization', `Bearer ${teacherToken}`)
      .send({
        itemType: 'book',
        categoryId,
        url: 'https://example.com/library-status-patch',
        translations: { uz: { title: 'Status test', description: 'Moderation field' } },
      });
    expect(createRes.status).toBe(201);
    const itemId = createRes.body.id as string;

    const teacherStatus = await request(app.getHttpServer())
      .patch(`/v1/library/${itemId}`)
      .set('Authorization', `Bearer ${teacherToken}`)
      .send({ status: 'published' });
    expect(teacherStatus.status).toBe(403);
    const teacherEnvelope = apiErrorEnvelopeSchema.safeParse(teacherStatus.body);
    expect(teacherEnvelope.success).toBe(true);
    expect(teacherEnvelope.data?.error.code).toBe(ErrorCode.ACCESS_DENIED);

    const modPublish = await request(app.getHttpServer())
      .patch(`/v1/library/${itemId}`)
      .set('Authorization', `Bearer ${moderatorToken}`)
      .send({ status: 'published' });
    expect(modPublish.status).toBe(200);

    const invalidStatus = await request(app.getHttpServer())
      .patch(`/v1/library/${itemId}`)
      .set('Authorization', `Bearer ${moderatorToken}`)
      .send({ status: 'not-a-status' });
    expect(invalidStatus.status).toBe(400);
    const invalidEnvelope = apiErrorEnvelopeSchema.safeParse(invalidStatus.body);
    expect(invalidEnvelope.success).toBe(true);
    expect(invalidEnvelope.data?.error.code).toBe(ErrorCode.VALIDATION_FAILED);
  });
});
