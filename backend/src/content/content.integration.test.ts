import path from 'node:path';

import { getQueueToken } from '@nestjs/bullmq';
import { type INestApplication } from '@nestjs/common';
import { Test, type TestingModule } from '@nestjs/testing';
import { and, eq } from 'drizzle-orm';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { ErrorCode, apiErrorEnvelopeSchema, moderationReviewSchema } from '@knowhub/contracts';

import { contentMineResponseSchema } from './content.dto';
import { contentAuthoringDetailResponseSchema } from '@knowhub/contracts';

import { AppModule } from '../app.module';
import { parseContentRevisionSnapshot } from './content-revision-snapshot';
import { ContentRepository } from './content.repository';
import { BETTER_AUTH } from '../auth/auth.constants';
import type { KnowHubAuth } from '../auth/create-better-auth';
import { AppConfigModule } from '../config/app-config.module';
import { validEnvFixture } from '../config/env.schema';
import { closeDbClient, createDbClient } from '../db/client';
import { seedDatabase } from '../db/seed';
import { content_items, content_revisions } from '../db/schema/content.schema';
import { audit_log, teacher_profiles, user_roles } from '../db/schema/identity.schema';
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

const VALID_DOC = {
  type: 'doc',
  content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Integration body' }] }],
};

describe('Content authoring HTTP (Testcontainers)', () => {
  let infra: StartedInfraTestContainers | undefined;
  let dockerAvailable = false;
  let moduleRef: TestingModule;
  let app: INestApplication;
  let auth: KnowHubAuth;
  let contentRepository: ContentRepository;
  let teacherToken: string;
  let teacherId: string;
  let otherTeacherToken: string;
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

    moduleRef = await Test.createTestingModule({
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
    contentRepository = moduleRef.get(ContentRepository);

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
        .onConflictDoUpdate({
          target: teacher_profiles.userId,
          set: { status: 'verified' },
        });
      await closeDbClient(db);
      return { token: signIn.token, id: userId };
    }

    const teacher = await signUpAndVerifyTeacher('content-teacher@example.com', 'Content Teacher');
    teacherToken = teacher.token;
    teacherId = teacher.id;

    const other = await signUpAndVerifyTeacher('content-other@example.com', 'Other Teacher');
    otherTeacherToken = other.token;

    await auth.api.signUpEmail({
      body: {
        name: 'Moderator',
        email: 'content-mod@example.com',
        password: 'ValidPass123!',
      } as never,
      headers: new Headers(),
    });
    const modSignIn = await auth.api.signInEmail({
      body: { email: 'content-mod@example.com', password: 'ValidPass123!' },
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

  /** draft -> translate uz -> submit -> publish, via HTTP, returning the new contentId. */
  async function createPublishedContent(): Promise<string> {
    const createRes = await request(app.getHttpServer())
      .post('/v1/content')
      .set('Authorization', `Bearer ${teacherToken}`)
      .send({ type: 'post', categoryId, originalLocale: 'uz' });
    const contentId = createRes.body.id as string;

    await request(app.getHttpServer())
      .put(`/v1/content/${contentId}/translations/uz`)
      .set('Authorization', `Bearer ${teacherToken}`)
      .send({ title: `Race post ${contentId}`, bodyJson: VALID_DOC });

    await request(app.getHttpServer())
      .post(`/v1/content/${contentId}/submit`)
      .set('Authorization', `Bearer ${teacherToken}`);

    await request(app.getHttpServer())
      .post(`/v1/content/${contentId}/publish`)
      .set('Authorization', `Bearer ${moderatorToken}`);

    return contentId;
  }

  /** draft -> translate uz -> submit, via HTTP, stopping short of a decision — the item
   *  is left `in_review` with its OWN first-submission `content_revisions` row pending. */
  async function createSubmittedContent(): Promise<string> {
    const createRes = await request(app.getHttpServer())
      .post('/v1/content')
      .set('Authorization', `Bearer ${teacherToken}`)
      .send({ type: 'post', categoryId, originalLocale: 'uz' });
    const contentId = createRes.body.id as string;

    await request(app.getHttpServer())
      .put(`/v1/content/${contentId}/translations/uz`)
      .set('Authorization', `Bearer ${teacherToken}`)
      .send({ title: `Submitted post ${contentId}`, bodyJson: VALID_DOC });

    await request(app.getHttpServer())
      .post(`/v1/content/${contentId}/submit`)
      .set('Authorization', `Bearer ${teacherToken}`);

    return contentId;
  }

  it('draft → submit → publish happy path', async (context) => {
    if (!dockerAvailable) {
      context.skip();
    }

    const createRes = await request(app.getHttpServer())
      .post('/v1/content')
      .set('Authorization', `Bearer ${teacherToken}`)
      .send({
        type: 'post',
        categoryId,
        originalLocale: 'uz',
      });
    expect(createRes.status).toBe(201);
    const contentId = createRes.body.id as string;

    const trRes = await request(app.getHttpServer())
      .put(`/v1/content/${contentId}/translations/uz`)
      .set('Authorization', `Bearer ${teacherToken}`)
      .send({ title: 'My post', bodyJson: VALID_DOC });
    expect(trRes.status).toBe(200);

    const submitRes = await request(app.getHttpServer())
      .post(`/v1/content/${contentId}/submit`)
      .set('Authorization', `Bearer ${teacherToken}`);
    expect(submitRes.status).toBe(200);
    expect(submitRes.body.status).toBe('in_review');

    const client = createDbClient(process.env['DATABASE_URL']!);
    const revisions = await client.db
      .select()
      .from(content_revisions)
      .where(eq(content_revisions.contentId, contentId));
    await closeDbClient(client);
    expect(revisions).toHaveLength(1);
    expect(revisions[0]?.revisionNo).toBe(1);

    // `/content/{id}/publish` is an alias of the moderation decide flow (owner ruling,
    // 2026-08-29) — its response is `ModerationReview`, not the content item; the
    // updated item is read back via `GET /content/mine/{id}`.
    const publishRes = await request(app.getHttpServer())
      .post(`/v1/content/${contentId}/publish`)
      .set('Authorization', `Bearer ${moderatorToken}`);
    expect(publishRes.status).toBe(200);
    const review = moderationReviewSchema.parse(publishRes.body);
    expect(review.decision).toBe('approved');

    const detailRes = await request(app.getHttpServer())
      .get(`/v1/content/mine/${contentId}`)
      .set('Authorization', `Bearer ${teacherToken}`);
    expect(detailRes.body.status).toBe('published');
    expect(detailRes.body.publishedAt).toBeTruthy();
  });

  /**
   * Phase 7 T31 — `submit()` had no `@Audited` at all before this task, so a first
   * submission and a resubmission after rejection both wrote zero audit rows. Pins the
   * fix: `content.submitted` fires with the submitting teacher as actor on EVERY call,
   * so a submit → reject → resubmit chain leaves two rows, not one.
   */
  it('POST /content/{id}/submit writes a content.submitted audit row, once per submit including resubmission after rejection', async (context) => {
    if (!dockerAvailable) {
      context.skip();
    }

    const createRes = await request(app.getHttpServer())
      .post('/v1/content')
      .set('Authorization', `Bearer ${teacherToken}`)
      .send({ type: 'post', categoryId, originalLocale: 'uz' });
    const contentId = createRes.body.id as string;

    await request(app.getHttpServer())
      .put(`/v1/content/${contentId}/translations/uz`)
      .set('Authorization', `Bearer ${teacherToken}`)
      .send({ title: `Submit audit ${contentId}`, bodyJson: VALID_DOC });

    const firstSubmitRes = await request(app.getHttpServer())
      .post(`/v1/content/${contentId}/submit`)
      .set('Authorization', `Bearer ${teacherToken}`);
    expect(firstSubmitRes.status).toBe(200);

    const client = createDbClient(process.env['DATABASE_URL']!);
    const afterFirstSubmit = await client.db
      .select()
      .from(audit_log)
      .where(and(eq(audit_log.action, 'content.submitted'), eq(audit_log.targetId, contentId)));
    expect(afterFirstSubmit).toHaveLength(1);
    expect(afterFirstSubmit[0]?.actorId).toBe(teacherId);
    expect(afterFirstSubmit[0]?.targetType).toBe('content');

    const rejectRes = await request(app.getHttpServer())
      .post(`/v1/moderation/content/${contentId}/reject`)
      .set('Authorization', `Bearer ${moderatorToken}`)
      .send({ reason: 'Needs more detail before it can be published.' });
    expect(rejectRes.status).toBe(200);

    // `rejected --> draft: teacher edits` (docs/05-API.md § Content — authoring) — an
    // empty `PATCH` still reopens a `rejected` item to `draft`, since `patchContent`
    // forces `status: 'draft'` into the write whenever the loaded row is `rejected`,
    // independent of which (if any) other fields the body carries.
    const patchRes = await request(app.getHttpServer())
      .patch(`/v1/content/${contentId}`)
      .set('Authorization', `Bearer ${teacherToken}`)
      .send({});
    expect(patchRes.status).toBe(200);
    expect(patchRes.body.status).toBe('draft');

    const secondSubmitRes = await request(app.getHttpServer())
      .post(`/v1/content/${contentId}/submit`)
      .set('Authorization', `Bearer ${teacherToken}`);
    expect(secondSubmitRes.status).toBe(200);

    const afterResubmit = await client.db
      .select()
      .from(audit_log)
      .where(and(eq(audit_log.action, 'content.submitted'), eq(audit_log.targetId, contentId)));
    await closeDbClient(client);
    expect(afterResubmit).toHaveLength(2);
    expect(afterResubmit.every((row) => row.actorId === teacherId)).toBe(true);
  });

  it('GET /content/{id} returns translations with bodyJson for owner', async (context) => {
    if (!dockerAvailable) {
      context.skip();
    }

    const createRes = await request(app.getHttpServer())
      .post('/v1/content')
      .set('Authorization', `Bearer ${teacherToken}`)
      .send({ type: 'post', categoryId, originalLocale: 'uz' });
    const contentId = createRes.body.id as string;

    await request(app.getHttpServer())
      .put(`/v1/content/${contentId}/translations/uz`)
      .set('Authorization', `Bearer ${teacherToken}`)
      .send({ title: 'Hydrate me', bodyJson: VALID_DOC });

    const detailRes = await request(app.getHttpServer())
      .get(`/v1/content/mine/${contentId}`)
      .set('Authorization', `Bearer ${teacherToken}`);

    expect(detailRes.status).toBe(200);
    const parsed = contentAuthoringDetailResponseSchema.parse(detailRes.body);
    expect(parsed.translations[0]?.bodyJson).toEqual(VALID_DOC);
  });

  it('returns 400 INVALID_RICH_TEXT for disallowed ProseMirror', async (context) => {
    if (!dockerAvailable) {
      context.skip();
    }

    const createRes = await request(app.getHttpServer())
      .post('/v1/content')
      .set('Authorization', `Bearer ${teacherToken}`)
      .send({ type: 'post', categoryId, originalLocale: 'uz' });
    const contentId = createRes.body.id as string;

    const response = await request(app.getHttpServer())
      .put(`/v1/content/${contentId}/translations/uz`)
      .set('Authorization', `Bearer ${teacherToken}`)
      .send({
        title: 'Bad',
        bodyJson: { type: 'doc', content: [{ type: 'script' }] },
      });

    expect(response.status).toBe(400);
    const body = apiErrorEnvelopeSchema.parse(response.body);
    expect(body.error.code).toBe(ErrorCode.INVALID_RICH_TEXT);
  });

  it('returns 400 INVALID_VIDEO_URL for unrecognised video URL', async (context) => {
    if (!dockerAvailable) {
      context.skip();
    }

    const response = await request(app.getHttpServer())
      .post('/v1/content')
      .set('Authorization', `Bearer ${teacherToken}`)
      .send({
        type: 'video',
        categoryId,
        originalLocale: 'uz',
        videoUrl: 'https://example.com/not-a-video',
      });

    expect(response.status).toBe(400);
    const body = apiErrorEnvelopeSchema.parse(response.body);
    expect(body.error.code).toBe(ErrorCode.INVALID_VIDEO_URL);
  });

  it('returns 409 SLUG_TAKEN when slug collides in locale', async (context) => {
    if (!dockerAvailable) {
      context.skip();
    }

    const slug = 'shared-slug-test';

    const first = await request(app.getHttpServer())
      .post('/v1/content')
      .set('Authorization', `Bearer ${teacherToken}`)
      .send({ type: 'post', categoryId, originalLocale: 'uz' });
    await request(app.getHttpServer())
      .put(`/v1/content/${first.body.id}/translations/uz`)
      .set('Authorization', `Bearer ${teacherToken}`)
      .send({ title: 'First', slug, bodyJson: VALID_DOC });

    const second = await request(app.getHttpServer())
      .post('/v1/content')
      .set('Authorization', `Bearer ${teacherToken}`)
      .send({ type: 'post', categoryId, originalLocale: 'uz' });
    const clash = await request(app.getHttpServer())
      .put(`/v1/content/${second.body.id}/translations/uz`)
      .set('Authorization', `Bearer ${teacherToken}`)
      .send({ title: 'Second', slug, bodyJson: VALID_DOC });

    expect(clash.status).toBe(409);
    expect(apiErrorEnvelopeSchema.parse(clash.body).error.code).toBe(ErrorCode.SLUG_TAKEN);
  });

  it('returns validation error when PATCH videoUrl on post type', async (context) => {
    if (!dockerAvailable) {
      context.skip();
    }

    const createRes = await request(app.getHttpServer())
      .post('/v1/content')
      .set('Authorization', `Bearer ${teacherToken}`)
      .send({ type: 'post', categoryId, originalLocale: 'uz' });

    const response = await request(app.getHttpServer())
      .patch(`/v1/content/${createRes.body.id}`)
      .set('Authorization', `Bearer ${teacherToken}`)
      .send({ videoUrl: 'https://www.youtube.com/watch?v=dQw4w9WgXcQ' });

    expect(response.status).toBe(400);
    expect(apiErrorEnvelopeSchema.parse(response.body).error.code).toBe(
      ErrorCode.VALIDATION_FAILED,
    );
  });

  it('returns NOT_OWNER when another teacher mutates content', async (context) => {
    if (!dockerAvailable) {
      context.skip();
    }

    const createRes = await request(app.getHttpServer())
      .post('/v1/content')
      .set('Authorization', `Bearer ${teacherToken}`)
      .send({ type: 'post', categoryId, originalLocale: 'uz' });

    const response = await request(app.getHttpServer())
      .post(`/v1/content/${createRes.body.id}/submit`)
      .set('Authorization', `Bearer ${otherTeacherToken}`);

    expect(response.status).toBe(403);
    expect(apiErrorEnvelopeSchema.parse(response.body).error.code).toBe(ErrorCode.NOT_OWNER);
  });

  it('blocks DELETE on original_locale translation', async (context) => {
    if (!dockerAvailable) {
      context.skip();
    }

    const createRes = await request(app.getHttpServer())
      .post('/v1/content')
      .set('Authorization', `Bearer ${teacherToken}`)
      .send({ type: 'post', categoryId, originalLocale: 'uz' });
    const contentId = createRes.body.id as string;

    await request(app.getHttpServer())
      .put(`/v1/content/${contentId}/translations/uz`)
      .set('Authorization', `Bearer ${teacherToken}`)
      .send({ title: 'Keep uz', bodyJson: VALID_DOC });

    const response = await request(app.getHttpServer())
      .delete(`/v1/content/${contentId}/translations/uz`)
      .set('Authorization', `Bearer ${teacherToken}`);

    expect(response.status).toBe(400);
    expect(apiErrorEnvelopeSchema.parse(response.body).error.code).toBe(
      ErrorCode.VALIDATION_FAILED,
    );
  });

  it('returns MISSING_TRANSLATION when submit without original locale translation', async (context) => {
    if (!dockerAvailable) {
      context.skip();
    }

    const createRes = await request(app.getHttpServer())
      .post('/v1/content')
      .set('Authorization', `Bearer ${teacherToken}`)
      .send({ type: 'post', categoryId, originalLocale: 'uz' });

    const response = await request(app.getHttpServer())
      .post(`/v1/content/${createRes.body.id}/submit`)
      .set('Authorization', `Bearer ${teacherToken}`);

    expect(response.status).toBe(422);
    expect(apiErrorEnvelopeSchema.parse(response.body).error.code).toBe(
      ErrorCode.MISSING_TRANSLATION,
    );
  });

  it('paginates GET /content/mine with limit and cursor', async (context) => {
    if (!dockerAvailable) {
      context.skip();
    }

    const ids: string[] = [];
    for (let i = 0; i < 3; i += 1) {
      const createRes = await request(app.getHttpServer())
        .post('/v1/content')
        .set('Authorization', `Bearer ${teacherToken}`)
        .send({ type: 'post', categoryId, originalLocale: 'uz' });
      ids.push(createRes.body.id as string);
    }

    const page1 = await request(app.getHttpServer())
      .get('/v1/content/mine')
      .query({ limit: 2 })
      .set('Authorization', `Bearer ${teacherToken}`);

    expect(page1.status).toBe(200);
    const parsed1 = contentMineResponseSchema.parse(page1.body);
    expect(parsed1.data).toHaveLength(2);
    expect(parsed1.meta.hasMore).toBe(true);
    expect(parsed1.meta.nextCursor).toBeDefined();

    const page2 = await request(app.getHttpServer())
      .get('/v1/content/mine')
      .query({ limit: 2, cursor: parsed1.meta.nextCursor })
      .set('Authorization', `Bearer ${teacherToken}`);

    expect(page2.status).toBe(200);
    const parsed2 = contentMineResponseSchema.parse(page2.body);
    expect(parsed2.data.length).toBeGreaterThanOrEqual(1);

    const page1Ids = new Set(parsed1.data.map((row) => row.id));
    for (const row of parsed2.data) {
      expect(page1Ids.has(row.id)).toBe(false);
    }

    const fetched = new Set([...page1Ids, ...parsed2.data.map((row) => row.id)]);
    for (const id of ids) {
      expect(fetched.has(id)).toBe(true);
    }
  });

  // CRITICAL fix, 2026-08-30 — edit-vs-approve race (`ContentRepository
  // #upsertPendingRevisionSnapshot`'s update-in-place branch). Deterministic interleaving:
  // the moderator's approve is made to COMMIT before the teacher's stale write is attempted,
  // reproducing exactly what a real race leaves behind — a revision the teacher's browser
  // still believes is `in_review` but the database has already decided.
  it('CRITICAL fix: gated update-in-place refuses a revision the moderator already decided, leaving its snapshot byte-untouched', async (context) => {
    if (!dockerAvailable) {
      context.skip();
    }

    const contentId = await createPublishedContent();

    const patchRes = await request(app.getHttpServer())
      .patch(`/v1/content/${contentId}`)
      .set('Authorization', `Bearer ${teacherToken}`)
      .send({ accessLevel: 'registered' });
    expect(patchRes.status).toBe(200);
    // The response reflects the untouched LIVE row (still `public`) — the edit is staged,
    // not applied — `patchContent`'s own published-edit comment.
    expect(patchRes.body.accessLevel).toBe('public');

    const client = createDbClient(process.env['DATABASE_URL']!);
    const pendingRows = await client.db
      .select()
      .from(content_revisions)
      .where(
        and(eq(content_revisions.contentId, contentId), eq(content_revisions.status, 'in_review')),
      );
    expect(pendingRows).toHaveLength(1);
    const pending = pendingRows[0]!;

    // The moderator's concurrent approve — this is the "teacher read R1, then it got
    // decided" half of the interleaving, and it COMMITS here.
    const approveRes = await request(app.getHttpServer())
      .post(`/v1/content/${contentId}/publish`)
      .set('Authorization', `Bearer ${moderatorToken}`);
    expect(approveRes.status).toBe(200);

    const [decided] = await client.db
      .select()
      .from(content_revisions)
      .where(eq(content_revisions.id, pending.id));
    expect(decided?.status).toBe('published');
    const approvedSnapshot = parseContentRevisionSnapshot(decided!.snapshot);
    expect(approvedSnapshot.item.accessLevel).toBe('registered');

    const detailAfterApprove = await request(app.getHttpServer())
      .get(`/v1/content/mine/${contentId}`)
      .set('Authorization', `Bearer ${teacherToken}`);
    expect(detailAfterApprove.body.accessLevel).toBe('registered');

    // The teacher's OWN staged edit, built against the STALE `pending.id` read before the
    // approve — the gated update-in-place branch must refuse it: `WHERE id = … AND status
    // = 'in_review'` matches zero rows now, not the just-`published` row.
    const staleResult = await contentRepository.upsertPendingRevisionSnapshot({
      contentId,
      existingRevisionId: pending.id,
      snapshot: {
        item: { ...approvedSnapshot.item, accessLevel: 'public' },
        translations: approvedSnapshot.translations,
      },
      createdBy: teacherId,
    });
    expect(staleResult).toBeUndefined();

    const [untouched] = await client.db
      .select()
      .from(content_revisions)
      .where(eq(content_revisions.id, pending.id));
    expect(untouched?.status).toBe('published');
    // Byte-for-byte: the refused update never wrote its `accessLevel: 'public'` snapshot —
    // the approved revision's own historical record is exactly what it was right after
    // approval, not the teacher's stale merge.
    expect(untouched?.snapshot).toEqual(decided!.snapshot);

    // The live item stays exactly what the approve swapped in — the refused update never
    // touched it, and never reached the queue either (it never became `in_review`).
    const detailAfterStaleAttempt = await request(app.getHttpServer())
      .get(`/v1/content/mine/${contentId}`)
      .set('Authorization', `Bearer ${teacherToken}`);
    expect(detailAfterStaleAttempt.body.accessLevel).toBe('registered');
    expect(detailAfterStaleAttempt.body.status).toBe('published');

    await closeDbClient(client);
  });

  // MAJOR-2 fix, owner ruling 2026-08-30 — `05-API.md` § Content — authoring.
  it('MAJOR-2 fix: archive is blocked with 409 REVISION_PENDING while a revision is in_review, and succeeds once it is decided', async (context) => {
    if (!dockerAvailable) {
      context.skip();
    }

    const contentId = await createPublishedContent();

    await request(app.getHttpServer())
      .patch(`/v1/content/${contentId}`)
      .set('Authorization', `Bearer ${teacherToken}`)
      .send({ accessLevel: 'registered' });

    const blockedRes = await request(app.getHttpServer())
      .post(`/v1/content/${contentId}/archive`)
      .set('Authorization', `Bearer ${teacherToken}`);
    expect(blockedRes.status).toBe(409);
    expect(apiErrorEnvelopeSchema.parse(blockedRes.body).error.code).toBe(
      ErrorCode.REVISION_PENDING,
    );

    // Cheap race-shape check: the repository's own atomic gate refuses it too, directly —
    // not just the service-level status check above — and the item is genuinely NOT
    // archived, still `published`.
    const directResult = await contentRepository.archiveItem(contentId);
    expect(directResult).toBeUndefined();

    const stillPublished = await request(app.getHttpServer())
      .get(`/v1/content/mine/${contentId}`)
      .set('Authorization', `Bearer ${teacherToken}`);
    expect(stillPublished.body.status).toBe('published');

    // Once the revision is decided, the same archive request succeeds.
    await request(app.getHttpServer())
      .post(`/v1/content/${contentId}/publish`)
      .set('Authorization', `Bearer ${moderatorToken}`);

    const archivedRes = await request(app.getHttpServer())
      .post(`/v1/content/${contentId}/archive`)
      .set('Authorization', `Bearer ${teacherToken}`);
    expect(archivedRes.status).toBe(200);
    expect(archivedRes.body.status).toBe('archived');
  });

  // MAJOR-2 fix, 2026-08-30 Opus review round 2, finding 2 (edit-vs-edit lost update).
  // Two concurrent edits on the SAME published item — one an item-level patch, one a
  // translation write — dispatched via `Promise.all` so they genuinely race at the HTTP
  // layer, not just sequentially. `ContentRepository#stagePublishedEdit`'s `content_items`
  // row lock (finding 1) is what makes the outcome deterministic regardless of which one
  // reaches Postgres first: whichever wins the lock commits first; the other's own baseline
  // read then happens AFTER that commit (inside its own locked transaction), so it merges
  // onto the winner's already-staged snapshot instead of clobbering it with a
  // whole-snapshot replace built from a stale baseline.
  it('sequential-under-lock merging: two concurrent edits on the same published item both survive in the final pending snapshot', async (context) => {
    if (!dockerAvailable) {
      context.skip();
    }

    const contentId = await createPublishedContent();

    const [patchRes, translationRes] = await Promise.all([
      request(app.getHttpServer())
        .patch(`/v1/content/${contentId}`)
        .set('Authorization', `Bearer ${teacherToken}`)
        .send({ accessLevel: 'registered' }),
      request(app.getHttpServer())
        .put(`/v1/content/${contentId}/translations/uz`)
        .set('Authorization', `Bearer ${teacherToken}`)
        .send({ title: 'Concurrent edit title', bodyJson: VALID_DOC }),
    ]);
    expect(patchRes.status).toBe(200);
    expect(translationRes.status).toBe(200);

    const client = createDbClient(process.env['DATABASE_URL']!);
    const pendingRows = await client.db
      .select()
      .from(content_revisions)
      .where(
        and(eq(content_revisions.contentId, contentId), eq(content_revisions.status, 'in_review')),
      );
    // Exactly ONE pending revision — the content_items row lock serialized the two edits
    // into the SAME revision, never two separate ones racing the get-or-create (finding 1).
    expect(pendingRows).toHaveLength(1);

    const snapshot = parseContentRevisionSnapshot(pendingRows[0]!.snapshot);
    expect(snapshot.item.accessLevel).toBe('registered');
    const uzTranslation = snapshot.translations.find((tr) => tr.locale === 'uz');
    expect(uzTranslation?.title).toBe('Concurrent edit title');

    await closeDbClient(client);
  });

  /**
   * Deterministic, mutation-proof companion to the HTTP-level test above — the two
   * concurrent HTTP requests are a real, product-level proof of the fix, but their
   * ordering is not under the test's control, so a missing lock does not reliably fail
   * that test (queries this fast on localhost rarely interleave badly enough by accident).
   * This test uses `ContentRepository#setStagePublishedEditPostLockHookForTests` (an
   * `@internal` seam mirroring `transactionPostEnqueueHook`'s own pattern) to FORCE the
   * interleaving: call A is paused, still holding its `content_items` row lock inside an
   * open transaction, and the test proves call B — genuinely concurrent, no artificial
   * delay of its own — stays unsettled the whole time A holds the lock, then completes
   * (merging onto A's already-staged edit) only once A is released.
   *
   * Verified by hand: removing `.for('update')` from `stagePublishedEdit`'s lock query
   * makes `bSettled` become `true` before `releaseA()` runs (B no longer waits on
   * anything), failing the assertion below; reverting makes it pass again.
   */
  it('content_items row lock forces a genuinely concurrent second stagePublishedEdit call to wait for the first', async (context) => {
    if (!dockerAvailable) {
      context.skip();
    }

    const contentId = await createPublishedContent();

    let releaseA: (() => void) | undefined;
    const holdA = new Promise<void>((resolve) => {
      releaseA = resolve;
    });
    let aInsideHook = false;
    contentRepository.setStagePublishedEditPostLockHookForTests(async () => {
      aInsideHook = true;
      await holdA;
    });

    const callA = contentRepository.stagePublishedEdit(contentId, teacherId, (baseline) => ({
      item: { ...baseline.item, accessLevel: 'registered' as const },
      translations: baseline.translations,
    }));

    const deadline = Date.now() + 5000;
    while (!aInsideHook && Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 10));
    }
    expect(aInsideHook).toBe(true);

    // Only call A should pause on the hook — B must race the lock for real, not the hook.
    contentRepository.setStagePublishedEditPostLockHookForTests(undefined);

    let bSettled = false;
    const callB = contentRepository
      .stagePublishedEdit(contentId, teacherId, (baseline) => ({
        item: baseline.item,
        translations: [
          ...baseline.translations.filter((tr) => tr.locale !== 'uz'),
          {
            locale: 'uz' as const,
            title: 'From B while A holds the lock',
            slug: `from-b-${contentId}`,
            summary: null,
            bodyJson: VALID_DOC,
            bodyHtml: '<p>B</p>',
            bodyText: 'B',
          },
        ],
      }))
      .then((result) => {
        bSettled = true;
        return result;
      });

    // Give B every chance to finish if it were NOT actually blocked by A's row lock.
    await new Promise((resolve) => setTimeout(resolve, 400));
    expect(bSettled).toBe(false);

    releaseA!();
    const [resultA, resultB] = await Promise.all([callA, callB]);
    expect(resultA.outcome).toBe('staged');
    expect(resultB.outcome).toBe('staged');

    const client = createDbClient(process.env['DATABASE_URL']!);
    const pendingRows = await client.db
      .select()
      .from(content_revisions)
      .where(
        and(eq(content_revisions.contentId, contentId), eq(content_revisions.status, 'in_review')),
      );
    expect(pendingRows).toHaveLength(1);

    const snapshot = parseContentRevisionSnapshot(pendingRows[0]!.snapshot);
    expect(snapshot.item.accessLevel).toBe('registered');
    const uzTranslation = snapshot.translations.find((tr) => tr.locale === 'uz');
    expect(uzTranslation?.title).toBe('From B while A holds the lock');

    await closeDbClient(client);
    contentRepository.setStagePublishedEditPostLockHookForTests(undefined);
  });

  // Owner ruling, 2026-08-30, finding 5: soft delete gets the SAME "any in_review revision
  // blocks it" gate `archive` above uses. Direct analog of the archive test above.
  it('DELETE /content/{id} (soft delete) is blocked with 409 REVISION_PENDING while a revision is in_review, and succeeds once it is decided', async (context) => {
    if (!dockerAvailable) {
      context.skip();
    }

    const contentId = await createPublishedContent();

    await request(app.getHttpServer())
      .patch(`/v1/content/${contentId}`)
      .set('Authorization', `Bearer ${teacherToken}`)
      .send({ accessLevel: 'registered' });

    const blockedRes = await request(app.getHttpServer())
      .delete(`/v1/content/${contentId}`)
      .set('Authorization', `Bearer ${teacherToken}`);
    expect(blockedRes.status).toBe(409);
    expect(apiErrorEnvelopeSchema.parse(blockedRes.body).error.code).toBe(
      ErrorCode.REVISION_PENDING,
    );

    const stillThere = await request(app.getHttpServer())
      .get(`/v1/content/mine/${contentId}`)
      .set('Authorization', `Bearer ${teacherToken}`);
    expect(stillThere.status).toBe(200);
    expect(stillThere.body.status).toBe('published');

    await request(app.getHttpServer())
      .post(`/v1/content/${contentId}/publish`)
      .set('Authorization', `Bearer ${moderatorToken}`);

    const deletedRes = await request(app.getHttpServer())
      .delete(`/v1/content/${contentId}`)
      .set('Authorization', `Bearer ${teacherToken}`);
    expect(deletedRes.status).toBe(204);
  });

  // Owner ruling, 2026-08-30, finding 5: "block archive AND soft-delete while ANY review is
  // pending, first submissions included" — an `in_review` item's OWN first-submission
  // revision (created by `submitForReview`, never a published-edit) blocks both endpoints
  // too, not only a published-edit revision. The gate's `WHERE content_id = … AND status =
  // 'in_review'` never distinguishes the two sources (`ContentRepository#archiveItem`'s
  // own JSDoc), so this proves that holds in practice, not just by reading the SQL.
  it('archive AND soft-delete are both blocked while the item is itself in_review awaiting its first decision', async (context) => {
    if (!dockerAvailable) {
      context.skip();
    }

    const contentId = await createSubmittedContent();

    const archiveRes = await request(app.getHttpServer())
      .post(`/v1/content/${contentId}/archive`)
      .set('Authorization', `Bearer ${teacherToken}`);
    expect(archiveRes.status).toBe(409);
    expect(apiErrorEnvelopeSchema.parse(archiveRes.body).error.code).toBe(
      ErrorCode.REVISION_PENDING,
    );

    const deleteRes = await request(app.getHttpServer())
      .delete(`/v1/content/${contentId}`)
      .set('Authorization', `Bearer ${teacherToken}`);
    expect(deleteRes.status).toBe(409);
    expect(apiErrorEnvelopeSchema.parse(deleteRes.body).error.code).toBe(
      ErrorCode.REVISION_PENDING,
    );

    const stillInReview = await request(app.getHttpServer())
      .get(`/v1/content/mine/${contentId}`)
      .set('Authorization', `Bearer ${teacherToken}`);
    expect(stillInReview.body.status).toBe('in_review');
  });

  // Test-blind-spot closure, 2026-08-30 Opus review round 2, finding 11(b).
  // `claimPendingRevision`'s `WHERE content_id = …` predicate must scope the claim to the
  // TARGETED item only — a bug that dropped or widened that predicate would claim (and
  // silently decide) another item's unrelated pending revision too.
  it("claimPendingRevision only ever touches the targeted content — an unrelated item's pending revision is untouched", async (context) => {
    if (!dockerAvailable) {
      context.skip();
    }

    const contentIdA = await createPublishedContent();
    const contentIdB = await createPublishedContent();

    await request(app.getHttpServer())
      .patch(`/v1/content/${contentIdA}`)
      .set('Authorization', `Bearer ${teacherToken}`)
      .send({ accessLevel: 'registered' });
    await request(app.getHttpServer())
      .patch(`/v1/content/${contentIdB}`)
      .set('Authorization', `Bearer ${teacherToken}`)
      .send({ accessLevel: 'registered' });

    const claimed = await contentRepository.claimPendingRevision(contentIdA, 'published');
    expect(claimed?.contentId).toBe(contentIdA);
    expect(claimed?.status).toBe('published');

    // `createPublishedContent` itself leaves a DECIDED (`published`) `revisionNo: 1` row
    // behind (from the initial submit/publish) — filtering on `status = 'in_review'` here
    // targets the SAME row `findPendingRevision` would, not that unrelated older one.
    const client = createDbClient(process.env['DATABASE_URL']!);
    const [revisionB] = await client.db
      .select()
      .from(content_revisions)
      .where(
        and(eq(content_revisions.contentId, contentIdB), eq(content_revisions.status, 'in_review')),
      );
    // Untouched — still `in_review`, never flipped by the OTHER item's claim.
    expect(revisionB).toBeDefined();
    expect(revisionB?.status).toBe('in_review');
    await closeDbClient(client);
  });

  // Test-blind-spot closure, 2026-08-30 Opus review round 2, finding 11(c).
  // `applyRevisionSnapshot`'s `WHERE … AND status = 'published'` predicate is the ONLY
  // thing stopping a snapshot swap from landing on an item that left `published` between
  // claim and swap. `ContentRepository#claimAndApplyPendingRevision`'s `content_items` row
  // lock makes that window impossible through the app's own code path (see that method's
  // JSDoc) — this proves the predicate itself still holds directly, calling the method the
  // same way it would have been called before that lock existed.
  it('applyRevisionSnapshot refuses to swap onto an item that is no longer published (direct repository-level proof)', async (context) => {
    if (!dockerAvailable) {
      context.skip();
    }

    const contentId = await createPublishedContent();
    await request(app.getHttpServer())
      .patch(`/v1/content/${contentId}`)
      .set('Authorization', `Bearer ${teacherToken}`)
      .send({ accessLevel: 'registered' });

    const claimed = await contentRepository.claimPendingRevision(contentId, 'published');
    expect(claimed).toBeDefined();
    const snapshot = parseContentRevisionSnapshot(claimed!.snapshot);

    const client = createDbClient(process.env['DATABASE_URL']!);
    await client.db
      .update(content_items)
      .set({ status: 'archived' })
      .where(eq(content_items.id, contentId));

    await expect(contentRepository.applyRevisionSnapshot(contentId, snapshot)).rejects.toThrow();

    await closeDbClient(client);
  });
});
