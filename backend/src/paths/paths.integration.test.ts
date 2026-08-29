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
import { content_items, content_translations } from '../db/schema/content.schema';
import { learning_path_completions, learning_path_items } from '../db/schema/paths.schema';
import { teacher_profiles, user_roles } from '../db/schema/identity.schema';
import { tests as testsTable } from '../db/schema/assessment.schema';
import { categories } from '../db/schema/taxonomy.schema';
import { closeDbClient, createDbClient } from '../db/client';
import { seedDatabase } from '../db/seed';
import { routesOutsideV1Prefix } from '../http-routes-outside-v1';
import { ApiExceptionFilter } from '../http/api-exception.filter';
import { MEDIA_PROCESS_QUEUE } from '../media/media-process.constants';
import {
  isContainerRuntimeAvailable,
  startInfraTestContainers,
  type StartedInfraTestContainers,
} from '../testing/infra-containers';
import { IntegrationConfigModule } from '../testing/integration-config.module';

describe('Learning paths HTTP (Testcontainers)', () => {
  let infra: StartedInfraTestContainers | undefined;
  let dockerAvailable = false;
  let app: INestApplication;
  let auth: KnowHubAuth;
  let teacherToken: string;
  let teacherId: string;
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
      .useValue({ add: vi.fn(), getJob: vi.fn(async () => undefined) })
      .compile();

    app = moduleRef.createNestApplication();
    app.useGlobalFilters(new ApiExceptionFilter());
    app.setGlobalPrefix('v1', { exclude: [...routesOutsideV1Prefix] });
    await app.init();

    auth = moduleRef.get(BETTER_AUTH);

    async function signUpVerifiedTeacher(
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

    const teacher = await signUpVerifiedTeacher('paths-teacher@example.com', 'Paths Teacher');
    teacherToken = teacher.token;
    teacherId = teacher.id;

    await auth.api.signUpEmail({
      body: {
        name: 'Paths Mod',
        email: 'paths-mod@example.com',
        password: 'ValidPass123!',
      } as never,
      headers: new Headers(),
    });
    const modSignIn = await auth.api.signInEmail({
      body: { email: 'paths-mod@example.com', password: 'ValidPass123!' },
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

  async function createDraftPath(slug: string): Promise<string> {
    const res = await request(app.getHttpServer())
      .post('/v1/paths')
      .set('Authorization', `Bearer ${teacherToken}`)
      .send({
        categoryId,
        accessLevel: 'public',
        translations: [{ locale: 'uz', title: `Path ${slug}`, slug }],
      });
    expect(res.status).toBe(201);
    return res.body.id as string;
  }

  async function insertContentRow(): Promise<string> {
    const db = createDbClient(process.env['DATABASE_URL']!);
    const [row] = await db.db
      .insert(content_items)
      .values({
        type: 'post',
        authorId: teacherId,
        categoryId,
        originalLocale: 'uz',
      })
      .returning({ id: content_items.id });
    await closeDbClient(db);
    if (!row) {
      throw new Error('content_items insert returned no row');
    }
    return row.id;
  }

  async function insertTestRow(): Promise<string> {
    const db = createDbClient(process.env['DATABASE_URL']!);
    const [row] = await db.db
      .insert(testsTable)
      .values({
        authorId: teacherId,
        categoryId,
        originalLocale: 'uz',
        questionCount: 5,
      })
      .returning({ id: testsTable.id });
    await closeDbClient(db);
    if (!row) {
      throw new Error('tests insert returned no row');
    }
    return row.id;
  }

  /** Inserts a `content_items` row plus one `uz` `content_translations` row carrying
   * `title`, at whatever `status` the caller wants — bypasses `ContentService` entirely
   * (there is no publish flow to drive in this test file) since the title-leak proof
   * needs a `content_items` row sitting at `draft`/`published` on demand, with a known
   * title string to search the path response for. */
  async function insertContentRowWithTitle(
    status: 'draft' | 'published',
    title: string,
  ): Promise<string> {
    const db = createDbClient(process.env['DATABASE_URL']!);
    const [row] = await db.db
      .insert(content_items)
      .values({
        type: 'post',
        authorId: teacherId,
        categoryId,
        originalLocale: 'uz',
        status,
        publishedAt: status === 'published' ? new Date() : null,
      })
      .returning({ id: content_items.id });
    if (!row) {
      await closeDbClient(db);
      throw new Error('content_items insert returned no row');
    }
    await db.db.insert(content_translations).values({
      contentId: row.id,
      locale: 'uz',
      title,
      slug: `title-leak-${row.id}`,
    });
    await closeDbClient(db);
    return row.id;
  }

  async function setContentPublished(contentId: string): Promise<void> {
    const db = createDbClient(process.env['DATABASE_URL']!);
    await db.db
      .update(content_items)
      .set({ status: 'published', publishedAt: new Date() })
      .where(eq(content_items.id, contentId));
    await closeDbClient(db);
  }

  it('anonymous GET /paths/{slug} never leaks a non-published item target title', async (context) => {
    if (!dockerAvailable) {
      context.skip();
    }

    const pathId = await createDraftPath('title-leak');
    const draftContentId = await insertContentRowWithTitle('draft', 'Secret Draft Title XYZ');
    const publishedContentId = await insertContentRowWithTitle(
      'published',
      'Published Title ABC',
    );

    const putItems = await request(app.getHttpServer())
      .put(`/v1/paths/${pathId}/items`)
      .set('Authorization', `Bearer ${teacherToken}`)
      .send({
        items: [
          { itemType: 'content', contentId: draftContentId, isRequired: true },
          { itemType: 'content', contentId: publishedContentId, isRequired: true },
        ],
      });
    expect(putItems.status).toBe(200);

    await request(app.getHttpServer())
      .patch(`/v1/paths/${pathId}`)
      .set('Authorization', `Bearer ${teacherToken}`)
      .send({ status: 'in_review' });
    const approve = await request(app.getHttpServer())
      .post(`/v1/moderation/path/${pathId}/approve`)
      .set('Authorization', `Bearer ${moderatorToken}`)
      .send({});
    expect(approve.status).toBe(200);

    const beforePublish = await request(app.getHttpServer()).get('/v1/paths/title-leak');
    expect(beforePublish.status).toBe(200);
    const beforeBody = JSON.stringify(beforePublish.body);
    // CRITICAL: the draft item's title must never reach an anonymous visitor, even though
    // its `learning_path_items` row is present in the response (`replaceItems` only checks
    // the id exists, not its status).
    expect(beforeBody).not.toContain('Secret Draft Title XYZ');
    expect(beforeBody).toContain('Published Title ABC');
    const draftItem = beforePublish.body.items.find(
      (i: { contentId: string | null }) => i.contentId === draftContentId,
    );
    expect(draftItem).toBeDefined();
    expect(draftItem.title).toBe('');

    // Flip the target to published — the title must now resolve.
    await setContentPublished(draftContentId);
    const afterPublish = await request(app.getHttpServer()).get('/v1/paths/title-leak');
    expect(afterPublish.status).toBe(200);
    expect(JSON.stringify(afterPublish.body)).toContain('Secret Draft Title XYZ');
  });

  it('PUT /paths/{id}/items replaces the list, and a reorder survives the (path_id, sort_order) unique constraint', async (context) => {
    if (!dockerAvailable) {
      context.skip();
    }

    const pathId = await createDraftPath('items-reorder');
    const contentA = await insertContentRow();
    const contentB = await insertContentRow();

    const first = await request(app.getHttpServer())
      .put(`/v1/paths/${pathId}/items`)
      .set('Authorization', `Bearer ${teacherToken}`)
      .send({
        items: [
          { itemType: 'content', contentId: contentA, isRequired: true },
          { itemType: 'content', contentId: contentB, isRequired: false },
        ],
      });
    expect(first.status).toBe(200);
    expect(first.body.items.map((i: { contentId: string }) => i.contentId)).toEqual([
      contentA,
      contentB,
    ]);

    // A genuine reorder (swap positions) — the plain IMMEDIATE UNIQUE (path_id, sort_order)
    // would reject an in-place swap; the replacement-style delete+insert must not.
    const reordered = await request(app.getHttpServer())
      .put(`/v1/paths/${pathId}/items`)
      .set('Authorization', `Bearer ${teacherToken}`)
      .send({
        items: [
          { itemType: 'content', contentId: contentB, isRequired: true },
          { itemType: 'content', contentId: contentA, isRequired: true },
        ],
      });
    expect(reordered.status).toBe(200);
    expect(reordered.body.items.map((i: { contentId: string }) => i.contentId)).toEqual([
      contentB,
      contentA,
    ]);
    expect(reordered.body.items.map((i: { sortOrder: number }) => i.sortOrder)).toEqual([0, 1]);

    const db = createDbClient(process.env['DATABASE_URL']!);
    const rows = await db.db
      .select()
      .from(learning_path_items)
      .where(eq(learning_path_items.pathId, pathId));
    await closeDbClient(db);
    // Only asserting via the HTTP response above is enough for the constraint proof;
    // this extra row count sanity-checks no duplicate/stray rows were left behind.
    expect(rows).toHaveLength(2);
  });

  it('rejects an item referencing a content id that does not exist', async (context) => {
    if (!dockerAvailable) {
      context.skip();
    }
    const pathId = await createDraftPath('items-invalid-content');

    const res = await request(app.getHttpServer())
      .put(`/v1/paths/${pathId}/items`)
      .set('Authorization', `Bearer ${teacherToken}`)
      .send({
        items: [
          {
            itemType: 'content',
            contentId: '01927e1a-0000-7000-8000-00000000dead',
            isRequired: true,
          },
        ],
      });
    expect(res.status).toBe(400);
    const envelope = apiErrorEnvelopeSchema.safeParse(res.body);
    expect(envelope.success).toBe(true);
    expect(envelope.data?.error.code).toBe(ErrorCode.VALIDATION_FAILED);
  });

  it('full loop: submit -> reject -> reopen -> resubmit -> approve, then visible publicly', async (context) => {
    if (!dockerAvailable) {
      context.skip();
    }

    const pathId = await createDraftPath('full-loop');

    const submit = await request(app.getHttpServer())
      .patch(`/v1/paths/${pathId}`)
      .set('Authorization', `Bearer ${teacherToken}`)
      .send({ status: 'in_review' });
    expect(submit.status).toBe(200);
    expect(submit.body.status).toBe('in_review');

    const reject = await request(app.getHttpServer())
      .post(`/v1/moderation/path/${pathId}/reject`)
      .set('Authorization', `Bearer ${moderatorToken}`)
      .send({ decision: 'rejected', reason: 'Needs more detail in the description' });
    expect(reject.status).toBe(200);

    const afterReject = await request(app.getHttpServer())
      .get(`/v1/paths/full-loop`)
      .set('Authorization', `Bearer ${teacherToken}`);
    // Not published yet — detail route only serves published paths.
    expect(afterReject.status).toBe(404);

    // Teacher edits the rejected path — this must reopen it to `draft` (CRITICAL finding:
    // a moderated type stranded in `rejected` with no way back is a dead end).
    const reopen = await request(app.getHttpServer())
      .patch(`/v1/paths/${pathId}`)
      .set('Authorization', `Bearer ${teacherToken}`)
      .send({ categoryId });
    expect(reopen.status).toBe(200);
    expect(reopen.body.status).toBe('draft');

    const resubmit = await request(app.getHttpServer())
      .patch(`/v1/paths/${pathId}`)
      .set('Authorization', `Bearer ${teacherToken}`)
      .send({ status: 'in_review' });
    expect(resubmit.status).toBe(200);
    expect(resubmit.body.status).toBe('in_review');

    const approve = await request(app.getHttpServer())
      .post(`/v1/moderation/path/${pathId}/approve`)
      .set('Authorization', `Bearer ${moderatorToken}`)
      .send({});
    expect(approve.status).toBe(200);
    expect(approve.body.decision).toBe('approved');

    const published = await request(app.getHttpServer()).get('/v1/paths/full-loop');
    expect(published.status).toBe(200);
    expect(published.body.id).toBe(pathId);
  });

  it('GET /paths/{id}/progress computes percent from required-item completions only', async (context) => {
    if (!dockerAvailable) {
      context.skip();
    }

    const pathId = await createDraftPath('progress-compute');
    const contentA = await insertContentRow();
    const testA = await insertTestRow();

    const putItems = await request(app.getHttpServer())
      .put(`/v1/paths/${pathId}/items`)
      .set('Authorization', `Bearer ${teacherToken}`)
      .send({
        items: [
          { itemType: 'content', contentId: contentA, isRequired: true },
          { itemType: 'test', testId: testA, isRequired: false },
        ],
      });
    expect(putItems.status).toBe(200);
    const requiredItemId = putItems.body.items.find(
      (i: { contentId: string | null }) => i.contentId === contentA,
    ).id as string;

    await request(app.getHttpServer())
      .patch(`/v1/paths/${pathId}`)
      .set('Authorization', `Bearer ${teacherToken}`)
      .send({ status: 'in_review' });
    await request(app.getHttpServer())
      .post(`/v1/moderation/path/${pathId}/approve`)
      .set('Authorization', `Bearer ${moderatorToken}`)
      .send({});

    const beforeCompletion = await request(app.getHttpServer())
      .get(`/v1/paths/${pathId}/progress`)
      .set('Authorization', `Bearer ${teacherToken}`);
    expect(beforeCompletion.status).toBe(200);
    expect(beforeCompletion.body.requiredItems).toBe(1);
    expect(beforeCompletion.body.percent).toBe(0);

    // `learning_path_completions` has no documented writer anywhere in 05-API.md /
    // 03-ARCHITECTURE.md (flagged in the T9 report) — inserted directly here to prove the
    // READ/computation side of the endpoint against a real row, independent of how a
    // future writer will produce one.
    const db = createDbClient(process.env['DATABASE_URL']!);
    await db.db
      .insert(learning_path_completions)
      .values({ userId: teacherId, pathItemId: requiredItemId });
    await closeDbClient(db);

    const afterCompletion = await request(app.getHttpServer())
      .get(`/v1/paths/${pathId}/progress`)
      .set('Authorization', `Bearer ${teacherToken}`);
    expect(afterCompletion.status).toBe(200);
    expect(afterCompletion.body.percent).toBe(100);
  });
});
