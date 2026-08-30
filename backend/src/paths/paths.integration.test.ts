import path from 'node:path';

import { getQueueToken } from '@nestjs/bullmq';
import { type INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { and, eq, inArray } from 'drizzle-orm';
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
import { moderation_reviews } from '../db/schema/moderation.schema';
import {
  learning_path_completions,
  learning_path_items,
  learning_paths,
} from '../db/schema/paths.schema';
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
import { PathsRepository } from './paths.repository';

describe('Learning paths HTTP (Testcontainers)', () => {
  let infra: StartedInfraTestContainers | undefined;
  let dockerAvailable = false;
  let app: INestApplication;
  let auth: KnowHubAuth;
  let teacherToken: string;
  let teacherId: string;
  let teacherBToken: string;
  let moderatorToken: string;
  let studentToken: string;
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

    const teacherB = await signUpVerifiedTeacher('paths-teacher-b@example.com', 'Paths Teacher B');
    teacherBToken = teacherB.token;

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

    // Plain student — no role beyond a session — proving `POST
    // /paths/{id}/items/{itemId}/complete`'s "auth: any authenticated user" claim for real,
    // not merely by omission of a role check on `teacherToken`/`moderatorToken`.
    await auth.api.signUpEmail({
      body: {
        name: 'Paths Student',
        email: 'paths-student@example.com',
        password: 'ValidPass123!',
      } as never,
      headers: new Headers(),
    });
    const studentSignIn = await auth.api.signInEmail({
      body: { email: 'paths-student@example.com', password: 'ValidPass123!' },
      headers: new Headers(),
    });
    studentToken = studentSignIn.token;
  }, 180_000);

  afterAll(async () => {
    await app?.close();
    await infra?.stop();
  });

  async function createDraftPath(slug: string, token: string = teacherToken): Promise<string> {
    const res = await request(app.getHttpServer())
      .post('/v1/paths')
      .set('Authorization', `Bearer ${token}`)
      .send({
        categoryId,
        accessLevel: 'public',
        translations: [{ locale: 'uz', title: `Path ${slug}`, slug }],
      });
    expect(res.status).toBe(201);
    return res.body.id as string;
  }

  /** P7-T9b: draft -> items -> submit -> approve, in one call — the boilerplate several
   * completions tests below need just to reach a PUBLISHED path with known item ids. */
  async function publishPathWithItems(
    slug: string,
    items: { itemType: 'content' | 'test'; contentId?: string; testId?: string }[],
  ): Promise<{ pathId: string; itemIds: string[] }> {
    const pathId = await createDraftPath(slug);
    const putItems = await request(app.getHttpServer())
      .put(`/v1/paths/${pathId}/items`)
      .set('Authorization', `Bearer ${teacherToken}`)
      .send({ items: items.map((item) => ({ ...item, isRequired: true })) });
    expect(putItems.status).toBe(200);
    const itemIds = putItems.body.items.map((i: { id: string }) => i.id) as string[];

    const submit = await request(app.getHttpServer())
      .patch(`/v1/paths/${pathId}`)
      .set('Authorization', `Bearer ${teacherToken}`)
      .send({ status: 'in_review' });
    expect(submit.status).toBe(200);
    const approve = await request(app.getHttpServer())
      .post(`/v1/moderation/path/${pathId}/approve`)
      .set('Authorization', `Bearer ${moderatorToken}`)
      .send({});
    expect(approve.status).toBe(200);

    return { pathId, itemIds };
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
    const publishedContentId = await insertContentRowWithTitle('published', 'Published Title ABC');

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

    // `learning_path_completions` now has two real writers (P7-T9b, `05-API.md`'s
    // "Completions" note) — inserted directly here anyway, to keep this test scoped to the
    // READ/computation side of the endpoint alone, independent of either writer (which get
    // their own coverage below and in `attempts-submit.service.integration.test.ts`).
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

  describe('POST /paths/{id}/items/{itemId}/complete (P7-T9b)', () => {
    it('completes a content item for any authenticated user, is idempotent on replay, rejects a test item, and 404s on an unpublished path or unknown item', async (context) => {
      if (!dockerAvailable) {
        context.skip();
        return;
      }

      const contentA = await insertContentRow();
      const testA = await insertTestRow();
      const { pathId, itemIds } = await publishPathWithItems('complete-endpoint', [
        { itemType: 'content', contentId: contentA },
        { itemType: 'test', testId: testA },
      ]);
      const [contentItemId, testItemId] = itemIds as [string, string];

      // Plain student — no teacher/moderator role — proves "auth: any authenticated user".
      const first = await request(app.getHttpServer())
        .post(`/v1/paths/${pathId}/items/${contentItemId}/complete`)
        .set('Authorization', `Bearer ${studentToken}`)
        .send({});
      expect(first.status).toBe(200);
      expect(first.body.pathItemId).toBe(contentItemId);
      expect(typeof first.body.completedAt).toBe('string');

      // Mutation pin: dropping `ON CONFLICT DO NOTHING` would make this replay a 500
      // (duplicate PK) instead of the same 200 with the SAME `completedAt`.
      const replay = await request(app.getHttpServer())
        .post(`/v1/paths/${pathId}/items/${contentItemId}/complete`)
        .set('Authorization', `Bearer ${studentToken}`)
        .send({});
      expect(replay.status).toBe(200);
      expect(replay.body.completedAt).toBe(first.body.completedAt);

      // Mutation pin: dropping the `itemType !== 'content'` check would let this succeed.
      const testItemAttempt = await request(app.getHttpServer())
        .post(`/v1/paths/${pathId}/items/${testItemId}/complete`)
        .set('Authorization', `Bearer ${studentToken}`)
        .send({});
      expect(testItemAttempt.status).toBe(400);
      const testItemEnvelope = apiErrorEnvelopeSchema.safeParse(testItemAttempt.body);
      expect(testItemEnvelope.success).toBe(true);
      expect(testItemEnvelope.data?.error.code).toBe(ErrorCode.VALIDATION_FAILED);

      // Mutation pin: dropping the published-path filter would let a draft path's item
      // complete too.
      const draftPathId = await createDraftPath('complete-endpoint-draft');
      const putDraftItems = await request(app.getHttpServer())
        .put(`/v1/paths/${draftPathId}/items`)
        .set('Authorization', `Bearer ${teacherToken}`)
        .send({ items: [{ itemType: 'content', contentId: contentA, isRequired: true }] });
      expect(putDraftItems.status).toBe(200);
      const draftItemId = putDraftItems.body.items[0].id as string;
      const draftAttempt = await request(app.getHttpServer())
        .post(`/v1/paths/${draftPathId}/items/${draftItemId}/complete`)
        .set('Authorization', `Bearer ${studentToken}`)
        .send({});
      expect(draftAttempt.status).toBe(404);

      // Unknown item id on the PUBLISHED path.
      const unknownItemAttempt = await request(app.getHttpServer())
        .post(`/v1/paths/${pathId}/items/01927e1a-0000-7000-8000-00000000dead/complete`)
        .set('Authorization', `Bearer ${studentToken}`)
        .send({});
      expect(unknownItemAttempt.status).toBe(404);
    });

    // Cascade-pair pinning test (P7-T9b task brief): a completion must never coexist with
    // a path `replaceItems` (`PUT /paths/{id}/items`) can still run against — proves the
    // guard holds even with a REAL completion row on the table, not just in the abstract.
    it('a published path with an existing completion still rejects PUT /paths/{id}/items, and the completion survives', async (context) => {
      if (!dockerAvailable) {
        context.skip();
        return;
      }

      const contentA = await insertContentRow();
      const { pathId, itemIds } = await publishPathWithItems('cascade-pin', [
        { itemType: 'content', contentId: contentA },
      ]);
      const [itemId] = itemIds as [string];

      const complete = await request(app.getHttpServer())
        .post(`/v1/paths/${pathId}/items/${itemId}/complete`)
        .set('Authorization', `Bearer ${studentToken}`)
        .send({});
      expect(complete.status).toBe(200);

      const contentB = await insertContentRow();
      const replaceAttempt = await request(app.getHttpServer())
        .put(`/v1/paths/${pathId}/items`)
        .set('Authorization', `Bearer ${teacherToken}`)
        .send({ items: [{ itemType: 'content', contentId: contentB, isRequired: true }] });
      expect(replaceAttempt.status).toBe(400);
      const envelope = apiErrorEnvelopeSchema.safeParse(replaceAttempt.body);
      expect(envelope.success).toBe(true);
      expect(envelope.data?.error.code).toBe(ErrorCode.VALIDATION_FAILED);

      const db = createDbClient(process.env['DATABASE_URL']!);
      const survivingRows = await db.db
        .select()
        .from(learning_path_completions)
        .where(eq(learning_path_completions.pathItemId, itemId));
      await closeDbClient(db);
      expect(survivingRows).toHaveLength(1);
    });
  });

  describe('PathsRepository.completePublishedTestItemsForUser (P7-T9b bulk writer)', () => {
    it('completes every PUBLISHED path item targeting the test, never a draft one, and a second call does not duplicate', async (context) => {
      if (!dockerAvailable) {
        context.skip();
        return;
      }

      const testA = await insertTestRow();
      const publishedOne = await publishPathWithItems('bulk-writer-a', [
        { itemType: 'test', testId: testA },
      ]);
      const publishedTwo = await publishPathWithItems('bulk-writer-b', [
        { itemType: 'test', testId: testA },
      ]);
      const draftPathId = await createDraftPath('bulk-writer-draft');
      const putDraftItems = await request(app.getHttpServer())
        .put(`/v1/paths/${draftPathId}/items`)
        .set('Authorization', `Bearer ${teacherToken}`)
        .send({ items: [{ itemType: 'test', testId: testA, isRequired: true }] });
      expect(putDraftItems.status).toBe(200);
      const draftItemId = putDraftItems.body.items[0].id as string;

      const db = createDbClient(process.env['DATABASE_URL']!);
      const repository = new PathsRepository(db);

      await repository.completePublishedTestItemsForUser(teacherId, testA);
      // Mutation pin: dropping `ON CONFLICT DO NOTHING` would make this SECOND call throw
      // a duplicate-PK error instead of a silent no-op.
      await repository.completePublishedTestItemsForUser(teacherId, testA);

      // Scoped to THIS test's three candidate item ids, not a blanket `userId = teacherId`
      // — `teacherId` is shared (and already has an unrelated completion row) across every
      // test in this file, so an unscoped query here would pick up stray rows.
      const candidateItemIds = [publishedOne.itemIds[0]!, publishedTwo.itemIds[0]!, draftItemId];
      const rows = await db.db
        .select({ pathItemId: learning_path_completions.pathItemId })
        .from(learning_path_completions)
        .where(
          and(
            eq(learning_path_completions.userId, teacherId),
            inArray(learning_path_completions.pathItemId, candidateItemIds),
          ),
        );
      await closeDbClient(db);

      const completedIds = rows.map((row) => row.pathItemId).sort();
      expect(completedIds).toEqual([publishedOne.itemIds[0], publishedTwo.itemIds[0]].sort());
      // Mutation pin: dropping the `status = 'published'` filter would include this.
      expect(completedIds).not.toContain(draftItemId);
    });
  });

  describe('GET /paths/mine (P7-T21b)', () => {
    /**
     * Owner-scoped, every reachable status, embedded `items`, `latestReview` keyed per
     * row — mirrors `library.integration.test.ts`'s own `GET /library/mine` proof
     * (P7-T16b) structurally. Also proves the soft-delete exclusion directly against the
     * DB column — `learning_paths` has no `DELETE /paths/{id}` writer today (unlike
     * `library`), so the soft-deleted row here is produced by a raw update, the same
     * technique `insertContentRowWithTitle`/`setContentPublished` above already use to
     * reach into tables this test file has no dedicated endpoint for.
     */
    it("returns only the caller's own paths, every status, latestReview keyed per row, and embedded items", async (context) => {
      if (!dockerAvailable) {
        context.skip();
        return;
      }

      const draftPathId = await createDraftPath('mine-draft');

      const inReviewPathId = await createDraftPath('mine-in-review');
      const submitInReview = await request(app.getHttpServer())
        .patch(`/v1/paths/${inReviewPathId}`)
        .set('Authorization', `Bearer ${teacherToken}`)
        .send({ status: 'in_review' });
      expect(submitInReview.status).toBe(200);

      const contentA = await insertContentRow();
      const { pathId: publishedPathId, itemIds } = await publishPathWithItems('mine-published', [
        { itemType: 'content', contentId: contentA },
      ]);

      const rejectedPathId = await createDraftPath('mine-rejected');
      const rejectedSubmit = await request(app.getHttpServer())
        .patch(`/v1/paths/${rejectedPathId}`)
        .set('Authorization', `Bearer ${teacherToken}`)
        .send({ status: 'in_review' });
      expect(rejectedSubmit.status).toBe(200);
      const rejectRes = await request(app.getHttpServer())
        .post(`/v1/moderation/path/${rejectedPathId}/reject`)
        .set('Authorization', `Bearer ${moderatorToken}`)
        .send({ decision: 'rejected', reason: 'Needs more detail in the description' });
      expect(rejectRes.status).toBe(200);

      const deletedPathId = await createDraftPath('mine-deleted');
      const softDeleteDb = createDbClient(process.env['DATABASE_URL']!);
      await softDeleteDb.db
        .update(learning_paths)
        .set({ deletedAt: new Date() })
        .where(eq(learning_paths.id, deletedPathId));
      await closeDbClient(softDeleteDb);

      const otherTeacherPathId = await createDraftPath('mine-other-teacher', teacherBToken);

      const mineRes = await request(app.getHttpServer())
        .get('/v1/paths/mine')
        .set('Authorization', `Bearer ${teacherToken}`);
      expect(mineRes.status).toBe(200);

      const byId = new Map<string, (typeof mineRes.body.data)[number]>(
        mineRes.body.data.map((row: { id: string }) => [row.id, row]),
      );

      // Every one of this teacher's own paths from THIS test is present, exactly once
      // each — not an exact `byId.size` check, since `teacherToken` is shared across every
      // test in this file (one `beforeAll` signs it up once) and earlier tests also create
      // paths under it that persist for the file's lifetime.
      expect(byId.has(draftPathId)).toBe(true);
      expect(byId.has(inReviewPathId)).toBe(true);
      expect(byId.has(publishedPathId)).toBe(true);
      expect(byId.has(rejectedPathId)).toBe(true);

      // Neither the soft-deleted path nor the other teacher's path ever appear.
      expect(byId.has(deletedPathId)).toBe(false);
      expect(byId.has(otherTeacherPathId)).toBe(false);

      expect(byId.get(draftPathId)).toMatchObject({
        status: 'draft',
        latestReview: null,
        items: [],
      });
      expect(byId.get(inReviewPathId)).toMatchObject({ status: 'in_review', latestReview: null });
      expect(byId.get(rejectedPathId)).toMatchObject({
        status: 'rejected',
        latestReview: { decision: 'rejected', reason: 'Needs more detail in the description' },
      });

      const publishedRow = byId.get(publishedPathId);
      expect(publishedRow).toMatchObject({
        status: 'published',
        latestReview: { decision: 'approved', reason: null },
      });
      expect(publishedRow.items.map((item: { id: string }) => item.id)).toEqual(itemIds);
      expect(publishedRow.items[0]).toMatchObject({
        contentId: contentA,
        testId: null,
        isRequired: true,
      });

      // The other teacher sees only their own path, never this teacher's four.
      const mineBRes = await request(app.getHttpServer())
        .get('/v1/paths/mine')
        .set('Authorization', `Bearer ${teacherBToken}`);
      expect(mineBRes.status).toBe(200);
      expect(mineBRes.body.data.map((row: { id: string }) => row.id)).toEqual([otherTeacherPathId]);
    });

    /**
     * `latestReview` must be the LATEST `moderation_reviews` row by `created_at`, not
     * merely the first one ever written for the path — same "latest-wins" property
     * `library.integration.test.ts`'s own `latestReview` test proves for library items,
     * and `assessment.integration.test.ts`'s proves for tests. A path can only ever be
     * decided once through the live API from `in_review` (no transition puts a
     * `rejected`/`published` path back at `in_review` here), so this seeds a SECOND
     * `moderation_reviews` row directly.
     */
    it('GET /paths/mine picks the LATEST moderation_reviews row, not the first, when two exist', async (context) => {
      if (!dockerAvailable) {
        context.skip();
        return;
      }

      const pathId = await createDraftPath('mine-latest-wins');
      const submit = await request(app.getHttpServer())
        .patch(`/v1/paths/${pathId}`)
        .set('Authorization', `Bearer ${teacherToken}`)
        .send({ status: 'in_review' });
      expect(submit.status).toBe(200);

      const rejectRes = await request(app.getHttpServer())
        .post(`/v1/moderation/path/${pathId}/reject`)
        .set('Authorization', `Bearer ${moderatorToken}`)
        .send({ decision: 'rejected', reason: 'First pass: missing detail' });
      expect(rejectRes.status).toBe(200);

      const modSession = await auth.api.getSession({
        headers: new Headers({ authorization: `Bearer ${moderatorToken}` }),
      });
      const reviewerId = modSession!.user!.id;

      const db = createDbClient(process.env['DATABASE_URL']!);
      await db.db.insert(moderation_reviews).values({
        targetType: 'path',
        targetId: pathId,
        reviewerId,
        decision: 'approved',
        reason: null,
        createdAt: new Date(Date.now() + 60_000),
      });
      const reviewRows = await db.db
        .select()
        .from(moderation_reviews)
        .where(eq(moderation_reviews.targetId, pathId));
      await closeDbClient(db);
      // Two decisions really exist for this path — the assertion below only proves
      // anything if picking the wrong one is actually possible.
      expect(reviewRows).toHaveLength(2);

      const mineRes = await request(app.getHttpServer())
        .get('/v1/paths/mine')
        .set('Authorization', `Bearer ${teacherToken}`);
      expect(mineRes.status).toBe(200);
      const row = mineRes.body.data.find((r: { id: string }) => r.id === pathId);
      expect(row?.latestReview).toEqual({
        decision: 'approved',
        reason: null,
        createdAt: expect.any(String),
      });
    });
  });
});
