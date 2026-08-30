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
import { moderation_reviews } from '../db/schema/moderation.schema';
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
  let teacherBToken: string;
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
    teacherBToken = await signUpVerifiedTeacher(
      'library-teacher-b@example.com',
      'Library Teacher B',
    );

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
    expect(listPublished.body.data.some((row: { id: string }) => row.id === inReviewId)).toBe(true);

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

  /**
   * P7-T16b (owner ruling, 2026-08-30) — `GET /library/mine`: own rows only, every
   * reachable status, soft-deleted excluded. `draft` is not in the list — library items
   * never have that status (`POST /library` enters `in_review` directly). Also proves the
   * batched `latestReview` map keys correctly per item (not the FIRST decided item's
   * review leaking onto a sibling row) by giving the `rejected` and `published` rows
   * distinct reasons/decisions and asserting each row against its own.
   */
  it("GET /library/mine returns only the caller's own items, every status, latestReview keyed per item", async (context) => {
    if (!dockerAvailable) {
      context.skip();
    }

    async function createItem(token: string, url: string, title: string): Promise<string> {
      const res = await request(app.getHttpServer())
        .post('/v1/library')
        .set('Authorization', `Bearer ${token}`)
        .send({
          itemType: 'article',
          categoryId,
          url,
          translations: { uz: { title, description: `${title} description` } },
        });
      expect(res.status).toBe(201);
      return res.body.id as string;
    }

    const inReviewId = await createItem(
      teacherToken,
      'https://example.com/mine-in-review',
      'Mine in review',
    );

    const publishedId = await createItem(
      teacherToken,
      'https://example.com/mine-published',
      'Mine published',
    );
    const publishRes = await request(app.getHttpServer())
      .patch(`/v1/library/${publishedId}`)
      .set('Authorization', `Bearer ${moderatorToken}`)
      .send({ status: 'published' });
    expect(publishRes.status).toBe(200);

    const rejectedId = await createItem(
      teacherToken,
      'https://example.com/mine-rejected',
      'Mine rejected',
    );
    const rejectRes = await request(app.getHttpServer())
      .patch(`/v1/library/${rejectedId}`)
      .set('Authorization', `Bearer ${moderatorToken}`)
      .send({ status: 'rejected', reason: 'Source is not authoritative' });
    expect(rejectRes.status).toBe(200);

    const archivedId = await createItem(
      teacherToken,
      'https://example.com/mine-archived',
      'Mine archived',
    );
    const archivePublishRes = await request(app.getHttpServer())
      .patch(`/v1/library/${archivedId}`)
      .set('Authorization', `Bearer ${moderatorToken}`)
      .send({ status: 'published' });
    expect(archivePublishRes.status).toBe(200);
    const archiveRes = await request(app.getHttpServer())
      .patch(`/v1/library/${archivedId}`)
      .set('Authorization', `Bearer ${moderatorToken}`)
      .send({ status: 'archived' });
    expect(archiveRes.status).toBe(200);

    const deletedId = await createItem(
      teacherToken,
      'https://example.com/mine-deleted',
      'Mine deleted',
    );
    const deleteRes = await request(app.getHttpServer())
      .delete(`/v1/library/${deletedId}`)
      .set('Authorization', `Bearer ${teacherToken}`);
    expect(deleteRes.status).toBe(204);

    const otherTeacherId = await createItem(
      teacherBToken,
      'https://example.com/mine-other-teacher',
      'Not mine',
    );

    const mineRes = await request(app.getHttpServer())
      .get('/v1/library/mine')
      .set('Authorization', `Bearer ${teacherToken}`);
    expect(mineRes.status).toBe(200);

    const byId = new Map<string, (typeof mineRes.body.data)[number]>(
      mineRes.body.data.map((row: { id: string }) => [row.id, row]),
    );

    // Every one of this teacher's own items from THIS test is present, exactly once each.
    // Not an exact `byId.size` check — `teacherToken` is shared across every test in this
    // file (one `beforeAll` signs it up once), and earlier tests in this same suite also
    // create items under it that persist for the file's lifetime, so the page legitimately
    // holds more than these 4 rows by the time this test runs.
    expect(byId.has(inReviewId)).toBe(true);
    expect(byId.has(publishedId)).toBe(true);
    expect(byId.has(rejectedId)).toBe(true);
    expect(byId.has(archivedId)).toBe(true);

    // Neither the soft-deleted item nor the other teacher's item ever appear.
    expect(byId.has(deletedId)).toBe(false);
    expect(byId.has(otherTeacherId)).toBe(false);

    expect(byId.get(inReviewId)).toMatchObject({ status: 'in_review', latestReview: null });
    expect(byId.get(publishedId)).toMatchObject({
      status: 'published',
      latestReview: { decision: 'approved', reason: null },
    });
    expect(byId.get(rejectedId)).toMatchObject({
      status: 'rejected',
      latestReview: { decision: 'rejected', reason: 'Source is not authoritative' },
    });
    // `published --> archived` is a direct whitelisted transition, not a decide() call —
    // the archived row's latestReview still reflects the ONE decision it ever got
    // (its publish), not a second review for the archive step itself.
    expect(byId.get(archivedId)).toMatchObject({
      status: 'archived',
      latestReview: { decision: 'approved', reason: null },
    });

    // The other teacher sees only their own item, never this teacher's four.
    const mineBRes = await request(app.getHttpServer())
      .get('/v1/library/mine')
      .set('Authorization', `Bearer ${teacherBToken}`);
    expect(mineBRes.status).toBe(200);
    expect(mineBRes.body.data.map((row: { id: string }) => row.id)).toEqual([otherTeacherId]);
  });

  /**
   * `latestReview` must be the LATEST `moderation_reviews` row by `created_at`, not
   * merely the first one ever written for the item — the same "latest-wins" property
   * `assessment.integration.test.ts`'s own `latestReview` test proves for tests, and
   * `ModerationRepository#findLatestReviewRevisionNos` already guards at the moderation
   * queue layer. A library item can only ever be decided once through the live API (no
   * transition puts a `rejected`/`published` item back at `in_review`), so this seeds a
   * SECOND `moderation_reviews` row directly — the same technique the other tests in this
   * file use to reach into `library_items` (`row?.deletedAt` above) rather than only
   * asserting through the HTTP surface.
   */
  it('GET /library/mine picks the LATEST moderation_reviews row, not the first, when two exist', async (context) => {
    if (!dockerAvailable) {
      context.skip();
    }

    const createRes = await request(app.getHttpServer())
      .post('/v1/library')
      .set('Authorization', `Bearer ${teacherToken}`)
      .send({
        itemType: 'article',
        categoryId,
        url: 'https://example.com/mine-latest-wins',
        translations: { uz: { title: 'Latest wins', description: 'Two decisions seeded' } },
      });
    expect(createRes.status).toBe(201);
    const itemId = createRes.body.id as string;

    const rejectRes = await request(app.getHttpServer())
      .patch(`/v1/library/${itemId}`)
      .set('Authorization', `Bearer ${moderatorToken}`)
      .send({ status: 'rejected', reason: 'First pass: missing source' });
    expect(rejectRes.status).toBe(200);

    const modSession = await auth.api.getSession({
      headers: new Headers({ authorization: `Bearer ${moderatorToken}` }),
    });
    const reviewerId = modSession!.user!.id;

    const db = createDbClient(process.env['DATABASE_URL']!);
    await db.db.insert(moderation_reviews).values({
      targetType: 'library_item',
      targetId: itemId,
      reviewerId,
      decision: 'approved',
      reason: null,
      createdAt: new Date(Date.now() + 60_000),
    });
    const reviewRows = await db.db
      .select()
      .from(moderation_reviews)
      .where(eq(moderation_reviews.targetId, itemId));
    await closeDbClient(db);
    // Two decisions really exist for this item — the assertion below only proves
    // anything if picking the wrong one is actually possible.
    expect(reviewRows).toHaveLength(2);

    const mineRes = await request(app.getHttpServer())
      .get('/v1/library/mine')
      .set('Authorization', `Bearer ${teacherToken}`);
    expect(mineRes.status).toBe(200);
    const row = mineRes.body.data.find((r: { id: string }) => r.id === itemId);
    expect(row?.latestReview).toEqual({
      decision: 'approved',
      reason: null,
      createdAt: expect.any(String),
    });
  });
});
