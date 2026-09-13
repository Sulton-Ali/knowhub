import { randomUUID } from 'node:crypto';
import path from 'node:path';

import { getQueueToken } from '@nestjs/bullmq';
import { type INestApplication } from '@nestjs/common';
import { Test, type TestingModule } from '@nestjs/testing';
import { and, eq } from 'drizzle-orm';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import {
  ErrorCode,
  apiErrorEnvelopeSchema,
  contentDiffResponseSchema,
  moderationQueueResponseSchema,
  moderationReviewSchema,
} from '@knowhub/contracts';

import { AppModule } from '../app.module';
import { BETTER_AUTH } from '../auth/auth.constants';
import type { KnowHubAuth } from '../auth/create-better-auth';
import { AppConfigModule } from '../config/app-config.module';
import { validEnvFixture } from '../config/env.schema';
import { ContentRepository } from '../content/content.repository';
import { closeDbClient, createDbClient } from '../db/client';
import { seedDatabase } from '../db/seed';
import { audit_log } from '../db/schema/identity.schema';
import {
  content_items,
  content_revisions,
  content_translations,
} from '../db/schema/content.schema';
import { library_items } from '../db/schema/library.schema';
import { moderation_reviews } from '../db/schema/moderation.schema';
import { notifications } from '../db/schema/notifications.schema';
import { learning_paths } from '../db/schema/paths.schema';
import { tests } from '../db/schema/assessment.schema';
import { search_outbox } from '../db/schema/search.schema';
import { teacher_profiles, user_roles } from '../db/schema/identity.schema';
import { categories } from '../db/schema/taxonomy.schema';
import { routesOutsideV1Prefix } from '../http-routes-outside-v1';
import { ApiExceptionFilter } from '../http/api-exception.filter';
import { LibraryRepository } from '../library/library.repository';
import { MEDIA_PROCESS_QUEUE } from '../media/media-process.constants';
import { ModerationRepository } from './moderation.repository';
import { ModerationService } from './moderation.service';
import {
  isContainerRuntimeAvailable,
  startInfraTestContainers,
  type StartedInfraTestContainers,
} from '../testing/infra-containers';
import { IntegrationConfigModule } from '../testing/integration-config.module';

const VALID_DOC = {
  type: 'doc',
  content: [{ type: 'paragraph', content: [{ type: 'text', text: 'Moderation body' }] }],
};

describe('Moderation queue + decisions HTTP (Testcontainers)', () => {
  let infra: StartedInfraTestContainers | undefined;
  let dockerAvailable = false;
  let app: INestApplication;
  let auth: KnowHubAuth;
  let teacherToken: string;
  let moderatorToken: string;
  let moderatorId: string;
  let moderationService: ModerationService;
  let contentRepository: ContentRepository;
  let libraryRepository: LibraryRepository;
  let moderationRepository: ModerationRepository;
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

    const moduleRef: TestingModule = await Test.createTestingModule({
      imports: [AppModule],
    })
      .overrideModule(AppConfigModule)
      .useModule(IntegrationConfigModule.register())
      .overrideProvider(getQueueToken(MEDIA_PROCESS_QUEUE))
      .useValue({
        add: async () => undefined,
        getJob: async () => undefined,
      })
      .compile();

    app = moduleRef.createNestApplication();
    app.useGlobalFilters(new ApiExceptionFilter());
    app.setGlobalPrefix('v1', { exclude: [...routesOutsideV1Prefix] });
    await app.init();

    auth = moduleRef.get(BETTER_AUTH);
    moderationService = moduleRef.get(ModerationService);
    moderationRepository = moduleRef.get(ModerationRepository);
    contentRepository = moduleRef.get(ContentRepository);
    libraryRepository = moduleRef.get(LibraryRepository);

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

    const teacher = await signUpAndVerifyTeacher('moderation-teacher@example.com', 'Mod Teacher');
    teacherToken = teacher.token;

    await auth.api.signUpEmail({
      body: {
        name: 'Moderator',
        email: 'moderation-mod@example.com',
        password: 'ValidPass123!',
      } as never,
      headers: new Headers(),
    });
    const modSignIn = await auth.api.signInEmail({
      body: { email: 'moderation-mod@example.com', password: 'ValidPass123!' },
      headers: new Headers(),
    });
    moderatorToken = modSignIn.token;
    const modSession = await auth.api.getSession({
      headers: new Headers({ authorization: `Bearer ${moderatorToken}` }),
    });
    const modUserId = modSession!.user!.id;
    moderatorId = modUserId;
    const db = createDbClient(process.env['DATABASE_URL']!);
    await db.db.insert(user_roles).values({ userId: modUserId, role: 'moderator' });
    await closeDbClient(db);
  }, 180_000);

  afterAll(async () => {
    await app?.close();
    await infra?.stop();
  });

  async function createSubmittedContent(title: string): Promise<string> {
    const createRes = await request(app.getHttpServer())
      .post('/v1/content')
      .set('Authorization', `Bearer ${teacherToken}`)
      .send({ type: 'post', categoryId, originalLocale: 'uz' });
    expect(createRes.status).toBe(201);
    const contentId = createRes.body.id as string;

    const trRes = await request(app.getHttpServer())
      .put(`/v1/content/${contentId}/translations/uz`)
      .set('Authorization', `Bearer ${teacherToken}`)
      .send({ title, bodyJson: VALID_DOC });
    expect(trRes.status).toBe(200);

    const submitRes = await request(app.getHttpServer())
      .post(`/v1/content/${contentId}/submit`)
      .set('Authorization', `Bearer ${teacherToken}`);
    expect(submitRes.status).toBe(200);
    expect(submitRes.body.status).toBe('in_review');

    return contentId;
  }

  /** `createSubmittedContent` plus a moderator approve — a live, `published` item. */
  async function createPublishedContent(title: string): Promise<string> {
    const contentId = await createSubmittedContent(title);
    const approveRes = await request(app.getHttpServer())
      .post(`/v1/moderation/content/${contentId}/approve`)
      .set('Authorization', `Bearer ${moderatorToken}`)
      .send({});
    expect(approveRes.status).toBe(200);
    return contentId;
  }

  it(
    'the Done-when middle: submit → queue → reject (reason) → notify+audit → teacher edits ' +
      'rejected→draft → resubmit → approve → published + same-tx search_outbox row + notify+audit',
    async (context) => {
      if (!dockerAvailable) {
        return context.skip();
      }

      const contentId = await createSubmittedContent('Done-when flow post');

      const queueRes = await request(app.getHttpServer())
        .get('/v1/moderation/queue')
        .set('Authorization', `Bearer ${moderatorToken}`);
      expect(queueRes.status).toBe(200);
      const queue = moderationQueueResponseSchema.parse(queueRes.body);
      const queued = queue.data.find((item) => item.targetId === contentId);
      expect(queued).toBeDefined();
      expect(queued?.targetType).toBe('content');
      expect(queued?.title).toBe('Done-when flow post');
      expect(queued?.revisionNo).toBeNull();
      // `author` (`05-API.md` § Moderation "Person summaries", owner finding
      // 2026-09-13) — additive to `authorId`, resolved to the SAME `auth_user.name` the
      // teacher signed up with, not left as a raw id for the admin UI to render.
      expect(queued?.author).toEqual({ id: queued?.authorId, displayName: 'Mod Teacher' });

      const rejectRes = await request(app.getHttpServer())
        .post(`/v1/moderation/content/${contentId}/reject`)
        .set('Authorization', `Bearer ${moderatorToken}`)
        .send({ reason: 'Needs more sources for this claim' });
      expect(rejectRes.status).toBe(200);
      expect(rejectRes.body.decision).toBe('rejected');
      expect(rejectRes.body.targetType).toBe('content');
      expect(rejectRes.body.targetId).toBe(contentId);

      const client = createDbClient(process.env['DATABASE_URL']!);

      const reviewRows = await client.db
        .select()
        .from(moderation_reviews)
        .where(
          and(
            eq(moderation_reviews.targetType, 'content'),
            eq(moderation_reviews.targetId, contentId),
          ),
        );
      expect(reviewRows).toHaveLength(1);
      expect(reviewRows[0]?.decision).toBe('rejected');
      expect(reviewRows[0]?.reason).toBe('Needs more sources for this claim');

      const contentDetail = await request(app.getHttpServer())
        .get(`/v1/content/mine/${contentId}`)
        .set('Authorization', `Bearer ${teacherToken}`);
      expect(contentDetail.body.status).toBe('rejected');

      const teacherSession = await auth.api.getSession({
        headers: new Headers({ authorization: `Bearer ${teacherToken}` }),
      });
      const teacherId = teacherSession!.user!.id;

      const notifRows = await client.db
        .select()
        .from(notifications)
        .where(eq(notifications.userId, teacherId));
      const rejectNotif = notifRows.find((row) => row.type === 'content.rejected');
      expect(rejectNotif).toBeDefined();
      expect(rejectNotif?.payload).toMatchObject({ targetType: 'content', targetId: contentId });

      const modSession = await auth.api.getSession({
        headers: new Headers({ authorization: `Bearer ${moderatorToken}` }),
      });
      const moderatorId = modSession!.user!.id;

      const auditRows = await client.db
        .select()
        .from(audit_log)
        .where(and(eq(audit_log.action, 'moderation.reject'), eq(audit_log.targetId, contentId)));
      expect(auditRows).toHaveLength(1);
      expect(auditRows[0]?.actorId).toBe(moderatorId);

      // Teacher edits the rejected item — rejected → draft — then resubmits.
      const patchRes = await request(app.getHttpServer())
        .patch(`/v1/content/${contentId}`)
        .set('Authorization', `Bearer ${teacherToken}`)
        .send({ categoryId });
      expect(patchRes.status).toBe(200);
      expect(patchRes.body.status).toBe('draft');

      const resubmitRes = await request(app.getHttpServer())
        .post(`/v1/content/${contentId}/submit`)
        .set('Authorization', `Bearer ${teacherToken}`);
      expect(resubmitRes.status).toBe(200);
      expect(resubmitRes.body.status).toBe('in_review');

      const queueAfterResubmit = await request(app.getHttpServer())
        .get('/v1/moderation/queue')
        .set('Authorization', `Bearer ${moderatorToken}`);
      const parsedQueueAfter = moderationQueueResponseSchema.parse(queueAfterResubmit.body);
      const requeued = parsedQueueAfter.data.find((item) => item.targetId === contentId);
      expect(requeued).toBeDefined();
      // The prior REJECT decision's own revision_no (the content_revisions row it decided
      // on, revision 1 — the first submission) is what "most recent moderation_reviews
      // row" surfaces here, not a count of how many times this item has been resubmitted.
      expect(requeued?.revisionNo).toBe(1);

      const approveRes = await request(app.getHttpServer())
        .post(`/v1/moderation/content/${contentId}/approve`)
        .set('Authorization', `Bearer ${moderatorToken}`)
        .send({});
      expect(approveRes.status).toBe(200);
      expect(approveRes.body.decision).toBe('approved');

      const publishedDetail = await request(app.getHttpServer())
        .get(`/v1/content/mine/${contentId}`)
        .set('Authorization', `Bearer ${teacherToken}`);
      expect(publishedDetail.body.status).toBe('published');
      expect(publishedDetail.body.publishedAt).toBeTruthy();

      const outboxRows = await client.db
        .select()
        .from(search_outbox)
        .where(and(eq(search_outbox.entity, 'content'), eq(search_outbox.entityId, contentId)));
      expect(outboxRows.length).toBeGreaterThan(0);
      expect(outboxRows.some((row) => row.op === 'upsert')).toBe(true);

      const approveNotifRows = await client.db
        .select()
        .from(notifications)
        .where(eq(notifications.userId, teacherId));
      const approveNotif = approveNotifRows.find((row) => row.type === 'content.approved');
      expect(approveNotif).toBeDefined();

      const approveAuditRows = await client.db
        .select()
        .from(audit_log)
        .where(and(eq(audit_log.action, 'moderation.approve'), eq(audit_log.targetId, contentId)));
      expect(approveAuditRows).toHaveLength(1);
      expect(approveAuditRows[0]?.actorId).toBe(moderatorId);

      await closeDbClient(client);
    },
  );

  it('changes_requested: same rejected transition, decision label preserved', async (context) => {
    if (!dockerAvailable) {
      return context.skip();
    }

    const contentId = await createSubmittedContent('Changes requested post');

    const rejectRes = await request(app.getHttpServer())
      .post(`/v1/moderation/content/${contentId}/reject`)
      .set('Authorization', `Bearer ${moderatorToken}`)
      .send({ reason: 'Please cite a primary source', decision: 'changes_requested' });
    expect(rejectRes.status).toBe(200);
    expect(rejectRes.body.decision).toBe('changes_requested');

    const client = createDbClient(process.env['DATABASE_URL']!);
    const contentDetail = await request(app.getHttpServer())
      .get(`/v1/content/mine/${contentId}`)
      .set('Authorization', `Bearer ${teacherToken}`);
    expect(contentDetail.body.status).toBe('rejected');

    const reviewRows = await client.db
      .select()
      .from(moderation_reviews)
      .where(
        and(
          eq(moderation_reviews.targetType, 'content'),
          eq(moderation_reviews.targetId, contentId),
        ),
      );
    expect(reviewRows).toHaveLength(1);
    expect(reviewRows[0]?.decision).toBe('changes_requested');
    await closeDbClient(client);
  });

  it('returns 400 VALIDATION_FAILED for a reject reason under 10 chars', async (context) => {
    if (!dockerAvailable) {
      return context.skip();
    }

    const contentId = await createSubmittedContent('Short reason post');

    const rejectRes = await request(app.getHttpServer())
      .post(`/v1/moderation/content/${contentId}/reject`)
      .set('Authorization', `Bearer ${moderatorToken}`)
      .send({ reason: 'too short' });
    expect(rejectRes.status).toBe(400);
    expect(apiErrorEnvelopeSchema.parse(rejectRes.body).error.code).toBe(
      ErrorCode.VALIDATION_FAILED,
    );
  });

  it('returns 400 VALIDATION_FAILED, fields=[{path:"targetType"}], for a targetType outside the four unified tables', async (context) => {
    if (!dockerAvailable) {
      return context.skip();
    }

    // `teacher_application` writes `moderation_reviews.target_type` too (`moderation.ts`'s
    // own JSDoc) but is deliberately NOT a member of `MODERATION_TARGET_TYPES` — this pins
    // `ModerationController#parseTargetType` actually rejecting it, not merely happening to
    // 404 downstream. Deleting that guard would let this fall through to a repository call
    // with an unrecognised `targetType` instead of a clean 400.
    const res = await request(app.getHttpServer())
      .get(`/v1/moderation/teacher_application/${randomUUID()}`)
      .set('Authorization', `Bearer ${moderatorToken}`);
    expect(res.status).toBe(400);
    const envelope = apiErrorEnvelopeSchema.parse(res.body);
    expect(envelope.error.code).toBe(ErrorCode.VALIDATION_FAILED);
    expect(envelope.error.details?.fields).toEqual([
      { path: 'targetType', code: 'INVALID_ENUM_VALUE' },
    ]);
  });

  it('returns 400 for a malformed (non-UUID) {id} — ParseUUIDPipe, same house precedent as GET /admin/users/{id}/roles', async (context) => {
    if (!dockerAvailable) {
      return context.skip();
    }

    const res = await request(app.getHttpServer())
      .get('/v1/moderation/content/not-a-uuid')
      .set('Authorization', `Bearer ${moderatorToken}`);
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('VALIDATION_FAILED');
  });

  it('queue is moderator-only — 403 for a teacher', async (context) => {
    if (!dockerAvailable) {
      return context.skip();
    }

    const res = await request(app.getHttpServer())
      .get('/v1/moderation/queue')
      .set('Authorization', `Bearer ${teacherToken}`);
    expect(res.status).toBe(403);
    expect(apiErrorEnvelopeSchema.parse(res.body).error.code).toBe(ErrorCode.ACCESS_DENIED);
  });

  it('a second decision on the same target returns ALREADY_DECIDED, no duplicate review row', async (context) => {
    if (!dockerAvailable) {
      return context.skip();
    }

    const contentId = await createSubmittedContent('Double decision post');

    const first = await request(app.getHttpServer())
      .post(`/v1/moderation/content/${contentId}/approve`)
      .set('Authorization', `Bearer ${moderatorToken}`)
      .send({});
    expect(first.status).toBe(200);

    const second = await request(app.getHttpServer())
      .post(`/v1/moderation/content/${contentId}/approve`)
      .set('Authorization', `Bearer ${moderatorToken}`)
      .send({});
    expect(second.status).toBe(409);
    expect(apiErrorEnvelopeSchema.parse(second.body).error.code).toBe(ErrorCode.ALREADY_DECIDED);

    const client = createDbClient(process.env['DATABASE_URL']!);
    const reviewRows = await client.db
      .select()
      .from(moderation_reviews)
      .where(
        and(
          eq(moderation_reviews.targetType, 'content'),
          eq(moderation_reviews.targetId, contentId),
        ),
      );
    expect(reviewRows).toHaveLength(1);
    await closeDbClient(client);
  });

  async function createSubmittedLibraryItem(title: string): Promise<string> {
    const libraryRes = await request(app.getHttpServer())
      .post('/v1/library')
      .set('Authorization', `Bearer ${teacherToken}`)
      .send({
        itemType: 'article',
        categoryId,
        url: `https://example.com/moderation-concurrent-${randomUUID()}`,
        contentLocale: 'uz',
        translations: { uz: { title, description: 'desc' } },
      });
    expect(libraryRes.status).toBe(201);
    return libraryRes.body.id as string;
  }

  /**
   * Drives the race through `ModerationService` directly rather than two HTTP round
   * trips. Two full `supertest` requests each pay for their own `getSession` +
   * `satisfiesRoleRequirement` DB reads before ever reaching `decide()`, which in this
   * harness (fast local Testcontainers Postgres, one process) reliably lets the first
   * request's transaction commit before the second's read-then-write section starts —
   * masking the TOCTOU window this test exists to catch. Calling the service directly
   * still exercises the exact same `decide()` → `applyApprove`/`applyReject` → atomic
   * `UPDATE ... WHERE status = 'in_review'` path a request would, with the same shared
   * connection pool and DB, just without the auth middleware's head start.
   */
  it('concurrent approve+reject on the same content: exactly one settles, one gets ALREADY_DECIDED, one review row, one notification, deterministic status', async (context) => {
    if (!dockerAvailable) {
      return context.skip();
    }

    const contentId = await createSubmittedContent('Concurrent decision content post');

    const [approveResult, rejectResult] = await Promise.allSettled([
      moderationService.approve(moderatorId, 'content', contentId),
      moderationService.reject(
        moderatorId,
        'content',
        contentId,
        'rejected',
        'Concurrent reject reason text',
      ),
    ]);

    const outcomes = [approveResult.status, rejectResult.status].sort();
    expect(outcomes).toEqual(['fulfilled', 'rejected']);

    const winnerIsApprove = approveResult.status === 'fulfilled';
    const loserResult = winnerIsApprove ? rejectResult : approveResult;
    if (loserResult.status !== 'rejected') {
      throw new Error('expected the losing decide() call to reject');
    }
    expect(loserResult.reason).toMatchObject({ code: ErrorCode.ALREADY_DECIDED });

    const client = createDbClient(process.env['DATABASE_URL']!);

    const reviewRows = await client.db
      .select()
      .from(moderation_reviews)
      .where(
        and(
          eq(moderation_reviews.targetType, 'content'),
          eq(moderation_reviews.targetId, contentId),
        ),
      );
    expect(reviewRows).toHaveLength(1);
    expect(reviewRows[0]?.decision).toBe(winnerIsApprove ? 'approved' : 'rejected');

    const contentDetail = await request(app.getHttpServer())
      .get(`/v1/content/mine/${contentId}`)
      .set('Authorization', `Bearer ${teacherToken}`);
    expect(contentDetail.body.status).toBe(winnerIsApprove ? 'published' : 'rejected');

    const teacherSession = await auth.api.getSession({
      headers: new Headers({ authorization: `Bearer ${teacherToken}` }),
    });
    const teacherId = teacherSession!.user!.id;

    const notifRows = await client.db
      .select()
      .from(notifications)
      .where(eq(notifications.userId, teacherId));
    const relevantNotifs = notifRows.filter(
      (row) => (row.payload as { targetId?: string })?.targetId === contentId,
    );
    expect(relevantNotifs).toHaveLength(1);
    expect(relevantNotifs[0]?.type).toBe(winnerIsApprove ? 'content.approved' : 'content.rejected');

    await closeDbClient(client);
  });

  it('concurrent approve+reject on the same library_item: exactly one settles, one gets ALREADY_DECIDED, one review row, one notification to the submitter, deterministic status', async (context) => {
    if (!dockerAvailable) {
      return context.skip();
    }

    const libraryId = await createSubmittedLibraryItem('Concurrent decision library item');

    const [approveResult, rejectResult] = await Promise.allSettled([
      moderationService.approve(moderatorId, 'library_item', libraryId),
      moderationService.reject(
        moderatorId,
        'library_item',
        libraryId,
        'rejected',
        'Concurrent reject reason text',
      ),
    ]);

    const outcomes = [approveResult.status, rejectResult.status].sort();
    expect(outcomes).toEqual(['fulfilled', 'rejected']);

    const winnerIsApprove = approveResult.status === 'fulfilled';
    const loserResult = winnerIsApprove ? rejectResult : approveResult;
    if (loserResult.status !== 'rejected') {
      throw new Error('expected the losing decide() call to reject');
    }
    expect(loserResult.reason).toMatchObject({ code: ErrorCode.ALREADY_DECIDED });

    const client = createDbClient(process.env['DATABASE_URL']!);

    const reviewRows = await client.db
      .select()
      .from(moderation_reviews)
      .where(
        and(
          eq(moderation_reviews.targetType, 'library_item'),
          eq(moderation_reviews.targetId, libraryId),
        ),
      );
    expect(reviewRows).toHaveLength(1);
    expect(reviewRows[0]?.decision).toBe(winnerIsApprove ? 'approved' : 'rejected');

    const [libraryRow] = await client.db
      .select({ status: library_items.status, submittedBy: library_items.submittedBy })
      .from(library_items)
      .where(eq(library_items.id, libraryId));
    expect(libraryRow?.status).toBe(winnerIsApprove ? 'published' : 'rejected');

    // MINOR 5 — library_item is the odd one out: the recipient comes from `submitted_by`,
    // not an `author_id` column, so this asserts the queue/notification machinery reads
    // the right column for this target type specifically.
    const teacherSession = await auth.api.getSession({
      headers: new Headers({ authorization: `Bearer ${teacherToken}` }),
    });
    const teacherId = teacherSession!.user!.id;
    expect(libraryRow?.submittedBy).toBe(teacherId);

    const notifRows = await client.db
      .select()
      .from(notifications)
      .where(eq(notifications.userId, teacherId));
    const relevantNotifs = notifRows.filter(
      (row) => (row.payload as { targetId?: string })?.targetId === libraryId,
    );
    expect(relevantNotifs).toHaveLength(1);
    expect(relevantNotifs[0]?.type).toBe(winnerIsApprove ? 'content.approved' : 'content.rejected');

    await closeDbClient(client);
  });

  /**
   * The two `decide()`-level tests above prove the end-to-end contract, but `decide()`'s
   * own `loadTargetMeta` pre-check can, in a fast single-process Testcontainers run,
   * resolve the whole race before either target-table `UPDATE` fires — a real but
   * incidental defense-in-depth effect, not the gate itself, so it is not something this
   * suite can rely on to catch a regression in the gate. (`ContentService#publish` no
   * longer has a re-check of its own to add to that defense-in-depth — MAJOR-2 fix,
   * 2026-08-29 — one gate, one landing zone: `ALREADY_DECIDED` from the atomic predicate
   * only.) These two tests instead race the target-table `UPDATE`s directly — no
   * intervening pre-check read to absorb the timing gap — so the atomic `WHERE status =
   * 'in_review'` predicate is the ONLY thing that can produce the "exactly one wins"
   * outcome. Mutation-prove: drop that predicate from `ContentRepository.publishItem`/
   * `rejectItem` (or `LibraryRepository.transitionFromInReview`) and one of these two
   * tests fails — both calls return a row.
   */
  it('ContentRepository.publishItem vs rejectItem racing the same row: exactly one returns a row', async (context) => {
    if (!dockerAvailable) {
      return context.skip();
    }

    const contentId = await createSubmittedContent('Repository-level race content post');

    const [published, rejected] = await Promise.all([
      contentRepository.publishItem(contentId, new Date()),
      contentRepository.rejectItem(contentId),
    ]);

    const winners = [published, rejected].filter((row) => row !== undefined);
    expect(winners).toHaveLength(1);
  });

  it('LibraryRepository.transitionFromInReview racing published vs rejected on the same row: exactly one returns a row', async (context) => {
    if (!dockerAvailable) {
      return context.skip();
    }

    const libraryId = await createSubmittedLibraryItem('Repository-level race library item');

    const [published, rejected] = await Promise.all([
      libraryRepository.transitionFromInReview(libraryId, 'published'),
      libraryRepository.transitionFromInReview(libraryId, 'rejected'),
    ]);

    const winners = [published, rejected].filter((row) => row !== undefined);
    expect(winners).toHaveLength(1);
  });

  it('unifies content and library items in the queue, cursor-walked', async (context) => {
    if (!dockerAvailable) {
      return context.skip();
    }

    const contentId = await createSubmittedContent('Cursor walk content post');

    const libraryRes = await request(app.getHttpServer())
      .post('/v1/library')
      .set('Authorization', `Bearer ${teacherToken}`)
      .send({
        itemType: 'article',
        categoryId,
        url: `https://example.com/moderation-cursor-${contentId}`,
        contentLocale: 'uz',
        translations: { uz: { title: 'Cursor walk library item', description: 'desc' } },
      });
    expect(libraryRes.status).toBe(201);
    const libraryId = libraryRes.body.id as string;

    const fullQueue = await request(app.getHttpServer())
      .get('/v1/moderation/queue')
      .set('Authorization', `Bearer ${moderatorToken}`);
    const parsedFull = moderationQueueResponseSchema.parse(fullQueue.body);
    expect(
      parsedFull.data.some((item) => item.targetId === contentId && item.targetType === 'content'),
    ).toBe(true);
    expect(
      parsedFull.data.some(
        (item) => item.targetId === libraryId && item.targetType === 'library_item',
      ),
    ).toBe(true);

    // Walk the queue one item at a time and confirm every prior item is eventually seen,
    // with no repeats — proves the cursor advances rather than looping.
    const seen = new Set<string>();
    let cursor: string | undefined;
    let guard = 0;
    do {
      const page = await request(app.getHttpServer())
        .get('/v1/moderation/queue')
        .query({ limit: 1, ...(cursor ? { cursor } : {}) })
        .set('Authorization', `Bearer ${moderatorToken}`);
      const parsed = moderationQueueResponseSchema.parse(page.body);
      expect(parsed.data.length).toBeLessThanOrEqual(1);
      for (const item of parsed.data) {
        expect(seen.has(item.targetId)).toBe(false);
        seen.add(item.targetId);
      }
      cursor = parsed.meta.nextCursor;
      guard += 1;
    } while (cursor !== undefined && guard < 50);

    expect(seen.has(contentId)).toBe(true);
    expect(seen.has(libraryId)).toBe(true);
  });

  /**
   * Owner ruling, 2026-08-29 — "decide() owns ONE transaction". Forces `insertReview` to
   * throw mid-transaction and proves the whole thing rolled back: the target-table
   * `UPDATE` (`content_items.status`) and its same-tx `search_outbox` write both come
   * back out with it — not just the `moderation_reviews` insert. Mutation-proof: remove
   * the shared transaction `decide()` opens (revert to the pre-fix design where
   * `applyApprove` and `insertReview` each ran their own separate transaction) and this
   * test fails — `content_items.status` would show `published` and a `search_outbox` row
   * would exist despite `insertReview` having thrown.
   */
  it('crash-simulation: insertReview throwing rolls back the whole decide() transaction', async (context) => {
    if (!dockerAvailable) {
      return context.skip();
    }

    const contentId = await createSubmittedContent('Crash simulation content post');

    const insertReviewSpy = vi
      .spyOn(moderationRepository, 'insertReview')
      .mockRejectedValueOnce(new Error('simulated crash inside decide()'));

    await expect(moderationService.approve(moderatorId, 'content', contentId)).rejects.toThrow(
      'simulated crash inside decide()',
    );

    insertReviewSpy.mockRestore();

    const client = createDbClient(process.env['DATABASE_URL']!);

    const [contentRow] = await client.db
      .select({ status: content_items.status, publishedAt: content_items.publishedAt })
      .from(content_items)
      .where(eq(content_items.id, contentId));
    expect(contentRow?.status).toBe('in_review');
    expect(contentRow?.publishedAt).toBeNull();

    const reviewRows = await client.db
      .select()
      .from(moderation_reviews)
      .where(
        and(
          eq(moderation_reviews.targetType, 'content'),
          eq(moderation_reviews.targetId, contentId),
        ),
      );
    expect(reviewRows).toHaveLength(0);

    const outboxRows = await client.db
      .select()
      .from(search_outbox)
      .where(and(eq(search_outbox.entity, 'content'), eq(search_outbox.entityId, contentId)));
    expect(outboxRows).toHaveLength(0);

    await closeDbClient(client);
  });

  /**
   * Owner ruling, 2026-08-29 — "direct publish routes DELEGATE": `POST
   * /content/{id}/publish` now routes through the same decide flow as `POST
   * /moderation/content/{id}/approve` — asserts the three side effects that flow writes
   * (review row, notification, audit row), not just the status transition, which the
   * assessment/tests.controller equivalent's own test (`assessment.integration.test.ts`)
   * covers for `POST /tests/{id}/publish`.
   */
  it('POST /content/{id}/publish is an alias of the moderation decide flow — writes review + notification + audit', async (context) => {
    if (!dockerAvailable) {
      return context.skip();
    }

    const contentId = await createSubmittedContent('Direct publish route post');

    const publishRes = await request(app.getHttpServer())
      .post(`/v1/content/${contentId}/publish`)
      .set('Authorization', `Bearer ${moderatorToken}`);
    expect(publishRes.status).toBe(200);
    const review = moderationReviewSchema.parse(publishRes.body);
    expect(review.decision).toBe('approved');
    expect(review.targetType).toBe('content');
    expect(review.targetId).toBe(contentId);

    const contentDetail = await request(app.getHttpServer())
      .get(`/v1/content/mine/${contentId}`)
      .set('Authorization', `Bearer ${teacherToken}`);
    expect(contentDetail.body.status).toBe('published');
    expect(contentDetail.body.latestReview).toMatchObject({ decision: 'approved', reason: null });

    const client = createDbClient(process.env['DATABASE_URL']!);

    const reviewRows = await client.db
      .select()
      .from(moderation_reviews)
      .where(
        and(
          eq(moderation_reviews.targetType, 'content'),
          eq(moderation_reviews.targetId, contentId),
        ),
      );
    expect(reviewRows).toHaveLength(1);
    expect(reviewRows[0]?.decision).toBe('approved');

    const teacherSession = await auth.api.getSession({
      headers: new Headers({ authorization: `Bearer ${teacherToken}` }),
    });
    const teacherId = teacherSession!.user!.id;
    const notifRows = await client.db
      .select()
      .from(notifications)
      .where(eq(notifications.userId, teacherId));
    const approveNotif = notifRows.find(
      (row) =>
        row.type === 'content.approved' &&
        (row.payload as { targetId?: string }).targetId === contentId,
    );
    expect(approveNotif).toBeDefined();

    const auditRows = await client.db
      .select()
      .from(audit_log)
      .where(and(eq(audit_log.action, 'moderation.approve'), eq(audit_log.targetId, contentId)));
    expect(auditRows).toHaveLength(1);
    expect(auditRows[0]?.actorId).toBe(moderatorId);

    await closeDbClient(client);
  });

  /**
   * Owner ruling, 2026-08-29 — the library moderator status-PATCH path delegates too.
   * `reason` is required for the `rejected` direction (mirrors `POST
   * /moderation/library_item/{id}/reject`'s own validation) and the flow writes the same
   * three records as the dedicated moderation endpoint would.
   */
  it('PATCH /library/{id} status=rejected by a moderator on an in_review item routes through the moderation decide flow, with a required reason', async (context) => {
    if (!dockerAvailable) {
      return context.skip();
    }

    const libraryId = await createSubmittedLibraryItem('PATCH-delegated library item');

    const missingReasonRes = await request(app.getHttpServer())
      .patch(`/v1/library/${libraryId}`)
      .set('Authorization', `Bearer ${moderatorToken}`)
      .send({ status: 'rejected' });
    expect(missingReasonRes.status).toBe(400);
    expect(apiErrorEnvelopeSchema.parse(missingReasonRes.body).error.code).toBe(
      ErrorCode.VALIDATION_FAILED,
    );

    const rejectRes = await request(app.getHttpServer())
      .patch(`/v1/library/${libraryId}`)
      .set('Authorization', `Bearer ${moderatorToken}`)
      .send({ status: 'rejected', reason: 'Source URL is unreachable' });
    expect(rejectRes.status).toBe(200);

    const client = createDbClient(process.env['DATABASE_URL']!);

    // `libraryDetailResponseSchema` never carries `status` at all (checked before
    // writing this test — `mapDetail`/`mapListItem` do not map it), so the transition is
    // asserted from the row directly rather than the PATCH response body.
    const [libraryRow] = await client.db
      .select({ status: library_items.status })
      .from(library_items)
      .where(eq(library_items.id, libraryId));
    expect(libraryRow?.status).toBe('rejected');

    const reviewRows = await client.db
      .select()
      .from(moderation_reviews)
      .where(
        and(
          eq(moderation_reviews.targetType, 'library_item'),
          eq(moderation_reviews.targetId, libraryId),
        ),
      );
    expect(reviewRows).toHaveLength(1);
    expect(reviewRows[0]?.decision).toBe('rejected');
    expect(reviewRows[0]?.reason).toBe('Source URL is unreachable');

    const auditRows = await client.db
      .select()
      .from(audit_log)
      .where(and(eq(audit_log.action, 'moderation.reject'), eq(audit_log.targetId, libraryId)));
    expect(auditRows).toHaveLength(1);

    await closeDbClient(client);
  });

  /**
   * P7-T4b — published-edit revision flow (`03-ARCHITECTURE.md` § 2: "published -->
   * in_review: teacher edits published item"). `content_items`/`content_translations`
   * never change for this whole flow until a moderator approves; the pending edit lives
   * only in `content_revisions`. Mutation-proof: revert `ContentService#assertEditable`'s
   * `row.status !== 'published'` branch (blocking published edits again, as before this
   * task) and the first assertion below (`patchRes.status === 200`) fails with `400
   * VALIDATION_FAILED`.
   */
  it('editing published content stages a pending revision and leaves the live item + translations untouched — and surfaces in the queue', async (context) => {
    if (!dockerAvailable) {
      return context.skip();
    }

    const contentId = await createPublishedContent('Published edit source post');

    const client = createDbClient(process.env['DATABASE_URL']!);
    const [beforeRow] = await client.db
      .select()
      .from(content_items)
      .where(eq(content_items.id, contentId));
    expect(beforeRow?.status).toBe('published');
    expect(beforeRow?.accessLevel).toBe('public');

    const patchRes = await request(app.getHttpServer())
      .patch(`/v1/content/${contentId}`)
      .set('Authorization', `Bearer ${teacherToken}`)
      .send({ accessLevel: 'registered' });
    expect(patchRes.status).toBe(200);
    // The response is the UNCHANGED live value, not the just-submitted one — nothing on
    // `content_items` was written by this call.
    expect(patchRes.body.accessLevel).toBe('public');
    expect(patchRes.body.status).toBe('published');

    const trRes = await request(app.getHttpServer())
      .put(`/v1/content/${contentId}/translations/uz`)
      .set('Authorization', `Bearer ${teacherToken}`)
      .send({ title: 'Updated title pending review', bodyJson: VALID_DOC });
    expect(trRes.status).toBe(200);
    expect(trRes.body.translations[0]?.title).toBe('Published edit source post');

    const [afterRow] = await client.db
      .select()
      .from(content_items)
      .where(eq(content_items.id, contentId));
    expect(afterRow?.status).toBe('published');
    expect(afterRow?.accessLevel).toBe('public');

    const [liveTranslation] = await client.db
      .select()
      .from(content_translations)
      .where(
        and(eq(content_translations.contentId, contentId), eq(content_translations.locale, 'uz')),
      );
    expect(liveTranslation?.title).toBe('Published edit source post');

    const revisions = await client.db
      .select()
      .from(content_revisions)
      .where(eq(content_revisions.contentId, contentId));
    const pending = revisions.filter((row) => row.status === 'in_review');
    // The PATCH and the PUT translation above merged into ONE pending revision, not two.
    expect(pending).toHaveLength(1);
    const snapshot = pending[0]?.snapshot as {
      item: { accessLevel: string };
      translations: { locale: string; title: string }[];
    };
    expect(snapshot.item.accessLevel).toBe('registered');
    expect(snapshot.translations.find((tr) => tr.locale === 'uz')?.title).toBe(
      'Updated title pending review',
    );

    const queueRes = await request(app.getHttpServer())
      .get('/v1/moderation/queue')
      .set('Authorization', `Bearer ${moderatorToken}`);
    const queue = moderationQueueResponseSchema.parse(queueRes.body);
    const queued = queue.data.find(
      (item) => item.targetId === contentId && item.targetType === 'content',
    );
    expect(queued).toBeDefined();

    await closeDbClient(client);
  });

  it('approving a published-edit revision swaps the snapshot atomically, including a same-tx search_outbox row', async (context) => {
    if (!dockerAvailable) {
      return context.skip();
    }

    const contentId = await createPublishedContent('Approve swap source post');

    const patchRes = await request(app.getHttpServer())
      .patch(`/v1/content/${contentId}`)
      .set('Authorization', `Bearer ${teacherToken}`)
      .send({ accessLevel: 'registered' });
    expect(patchRes.status).toBe(200);

    const client = createDbClient(process.env['DATABASE_URL']!);
    const outboxBefore = await client.db
      .select()
      .from(search_outbox)
      .where(and(eq(search_outbox.entity, 'content'), eq(search_outbox.entityId, contentId)));

    const approveRes = await request(app.getHttpServer())
      .post(`/v1/moderation/content/${contentId}/approve`)
      .set('Authorization', `Bearer ${moderatorToken}`)
      .send({});
    expect(approveRes.status).toBe(200);
    expect(approveRes.body.decision).toBe('approved');

    const [afterRow] = await client.db
      .select()
      .from(content_items)
      .where(eq(content_items.id, contentId));
    expect(afterRow?.status).toBe('published');
    expect(afterRow?.accessLevel).toBe('registered');

    const revisions = await client.db
      .select()
      .from(content_revisions)
      .where(eq(content_revisions.contentId, contentId));
    const decided = revisions.find((row) => row.revisionNo === 2);
    expect(decided?.status).toBe('published');

    const outboxAfter = await client.db
      .select()
      .from(search_outbox)
      .where(and(eq(search_outbox.entity, 'content'), eq(search_outbox.entityId, contentId)));
    expect(outboxAfter.length).toBeGreaterThan(outboxBefore.length);
    expect(outboxAfter.some((row) => row.op === 'upsert')).toBe(true);

    await closeDbClient(client);
  });

  /**
   * Same crash-simulation pattern as the first-submission test above, exercised for the
   * PUBLISHED-EDIT swap path specifically. Mutation-proof: if
   * `ContentRepository#applyRevisionSnapshot`/`claimPendingRevision` ran outside
   * `ModerationService#decide()`'s shared transaction (e.g. each opened its own top-level
   * transaction instead of joining the caller's), this test fails — `content_items
   * .accessLevel` would show `'registered'` (the swap survives) despite `insertReview`
   * having thrown.
   */
  it('crash-simulation: insertReview throwing rolls back a published-edit approve — swap AND search_outbox both undone', async (context) => {
    if (!dockerAvailable) {
      return context.skip();
    }

    const contentId = await createPublishedContent('Crash simulation published-edit post');

    const patchRes = await request(app.getHttpServer())
      .patch(`/v1/content/${contentId}`)
      .set('Authorization', `Bearer ${teacherToken}`)
      .send({ accessLevel: 'registered' });
    expect(patchRes.status).toBe(200);

    const client = createDbClient(process.env['DATABASE_URL']!);
    const outboxBefore = await client.db
      .select()
      .from(search_outbox)
      .where(and(eq(search_outbox.entity, 'content'), eq(search_outbox.entityId, contentId)));
    // `createPublishedContent` already made ONE decision (the initial approve) — this
    // baseline captures that, so the assertion below proves no SECOND row was added by the
    // crash-simulated attempt, not that zero rows exist.
    const reviewRowsBefore = await client.db
      .select()
      .from(moderation_reviews)
      .where(
        and(
          eq(moderation_reviews.targetType, 'content'),
          eq(moderation_reviews.targetId, contentId),
        ),
      );

    const insertReviewSpy = vi
      .spyOn(moderationRepository, 'insertReview')
      .mockRejectedValueOnce(new Error('simulated crash inside decide() (published-edit)'));

    await expect(moderationService.approve(moderatorId, 'content', contentId)).rejects.toThrow(
      'simulated crash inside decide() (published-edit)',
    );

    insertReviewSpy.mockRestore();

    const [row] = await client.db
      .select({ status: content_items.status, accessLevel: content_items.accessLevel })
      .from(content_items)
      .where(eq(content_items.id, contentId));
    expect(row?.status).toBe('published');
    expect(row?.accessLevel).toBe('public');

    const revisions = await client.db
      .select()
      .from(content_revisions)
      .where(eq(content_revisions.contentId, contentId));
    const pending = revisions.filter((r) => r.status === 'in_review');
    expect(pending).toHaveLength(1);

    const reviewRowsAfter = await client.db
      .select()
      .from(moderation_reviews)
      .where(
        and(
          eq(moderation_reviews.targetType, 'content'),
          eq(moderation_reviews.targetId, contentId),
        ),
      );
    expect(reviewRowsAfter).toHaveLength(reviewRowsBefore.length);

    const outboxAfter = await client.db
      .select()
      .from(search_outbox)
      .where(and(eq(search_outbox.entity, 'content'), eq(search_outbox.entityId, contentId)));
    expect(outboxAfter).toHaveLength(outboxBefore.length);

    await closeDbClient(client);
  });

  it('rejecting a published-edit revision leaves the live item published and untouched, marks the revision rejected', async (context) => {
    if (!dockerAvailable) {
      return context.skip();
    }

    const contentId = await createPublishedContent('Reject published-edit post');

    const patchRes = await request(app.getHttpServer())
      .patch(`/v1/content/${contentId}`)
      .set('Authorization', `Bearer ${teacherToken}`)
      .send({ accessLevel: 'registered' });
    expect(patchRes.status).toBe(200);

    const rejectRes = await request(app.getHttpServer())
      .post(`/v1/moderation/content/${contentId}/reject`)
      .set('Authorization', `Bearer ${moderatorToken}`)
      .send({ reason: 'Please clarify the new access level rationale' });
    expect(rejectRes.status).toBe(200);
    expect(rejectRes.body.decision).toBe('rejected');

    const client = createDbClient(process.env['DATABASE_URL']!);
    const [row] = await client.db
      .select({ status: content_items.status, accessLevel: content_items.accessLevel })
      .from(content_items)
      .where(eq(content_items.id, contentId));
    expect(row?.status).toBe('published');
    expect(row?.accessLevel).toBe('public');

    const revisions = await client.db
      .select()
      .from(content_revisions)
      .where(eq(content_revisions.contentId, contentId));
    const rejected = revisions.find((r) => r.revisionNo === 2);
    expect(rejected?.status).toBe('rejected');

    await closeDbClient(client);
  });

  /**
   * `rejected --> draft: teacher edits` (`03-ARCHITECTURE.md` § 2) exercised together
   * with the revision-status wiring (item 3): the FIRST submission's revision is marked
   * `rejected` on reject, the teacher's edit reopens `content_items` to `draft` exactly as
   * before this task, resubmitting creates a SECOND `content_revisions` row rather than
   * resurrecting the first, and approving marks only that second row `published` — the
   * first stays `rejected`, untouched, as the historical record.
   */
  it('rejected->draft reopen: first revision stays rejected, resubmission creates and decides a new one', async (context) => {
    if (!dockerAvailable) {
      return context.skip();
    }

    const contentId = await createSubmittedContent('Revision status wiring post');

    const rejectRes = await request(app.getHttpServer())
      .post(`/v1/moderation/content/${contentId}/reject`)
      .set('Authorization', `Bearer ${moderatorToken}`)
      .send({ reason: 'Needs a citation before this can go live' });
    expect(rejectRes.status).toBe(200);

    const client = createDbClient(process.env['DATABASE_URL']!);
    const afterReject = await client.db
      .select()
      .from(content_revisions)
      .where(eq(content_revisions.contentId, contentId));
    expect(afterReject).toHaveLength(1);
    expect(afterReject[0]?.status).toBe('rejected');
    expect(afterReject[0]?.revisionNo).toBe(1);

    const patchRes = await request(app.getHttpServer())
      .patch(`/v1/content/${contentId}`)
      .set('Authorization', `Bearer ${teacherToken}`)
      .send({ categoryId });
    expect(patchRes.status).toBe(200);
    expect(patchRes.body.status).toBe('draft');

    const resubmitRes = await request(app.getHttpServer())
      .post(`/v1/content/${contentId}/submit`)
      .set('Authorization', `Bearer ${teacherToken}`);
    expect(resubmitRes.status).toBe(200);

    const afterResubmit = await client.db
      .select()
      .from(content_revisions)
      .where(eq(content_revisions.contentId, contentId));
    expect(afterResubmit).toHaveLength(2);
    expect(afterResubmit.find((row) => row.revisionNo === 2)?.status).toBe('in_review');

    const approveRes = await request(app.getHttpServer())
      .post(`/v1/moderation/content/${contentId}/approve`)
      .set('Authorization', `Bearer ${moderatorToken}`)
      .send({});
    expect(approveRes.status).toBe(200);

    const afterApprove = await client.db
      .select()
      .from(content_revisions)
      .where(eq(content_revisions.contentId, contentId));
    expect(afterApprove.find((row) => row.revisionNo === 1)?.status).toBe('rejected');
    expect(afterApprove.find((row) => row.revisionNo === 2)?.status).toBe('published');

    await closeDbClient(client);
  });

  /**
   * `GET /moderation/content/{id}/diff` (P7-T4b, owner ruling 2026-08-30). Both `live` and
   * `pending` describe the SAME item — identity fields (`id`/`authorId`/`status`/`type`)
   * agree — but the edited fields genuinely differ: `live` is what a moderator would see
   * without this endpoint (the untouched published row), `pending` is what approving would
   * publish.
   *
   * **Mutation-proof**: if `ModerationService#getContentDiff` fed `pending` from the SAME
   * source as `live` (e.g. `buildContentDiffPayload(row, liveItemFields(row),
   * liveTranslations)` called twice), `pending.accessLevel` would read `'public'` and this
   * test's second assertion would fail. Verified by hand: temporarily changing that call's
   * second/third arguments to `liveItemFields(row)`/`liveTranslations` makes this test fail
   * with `expected 'public' to be 'registered'`; reverting makes it pass again.
   */
  it('diff returns live and pending as the same item, differing exactly where the staged edit changed it', async (context) => {
    if (!dockerAvailable) {
      return context.skip();
    }

    const contentId = await createPublishedContent('Diff source post');

    const patchRes = await request(app.getHttpServer())
      .patch(`/v1/content/${contentId}`)
      .set('Authorization', `Bearer ${teacherToken}`)
      .send({ accessLevel: 'registered' });
    expect(patchRes.status).toBe(200);

    const trRes = await request(app.getHttpServer())
      .put(`/v1/content/${contentId}/translations/uz`)
      .set('Authorization', `Bearer ${teacherToken}`)
      .send({ title: 'Diff pending title', bodyJson: VALID_DOC });
    expect(trRes.status).toBe(200);

    const diffRes = await request(app.getHttpServer())
      .get(`/v1/moderation/content/${contentId}/diff`)
      .set('Authorization', `Bearer ${moderatorToken}`);
    expect(diffRes.status).toBe(200);
    const diff = contentDiffResponseSchema.parse(diffRes.body);

    // Identity — both sides describe the same content item.
    expect(diff.pending.id).toBe(diff.live.id);
    expect(diff.pending.authorId).toBe(diff.live.authorId);
    expect(diff.pending.status).toBe(diff.live.status);
    expect(diff.live.status).toBe('published');

    // The edited field genuinely differs.
    expect(diff.live.accessLevel).toBe('public');
    expect(diff.pending.accessLevel).toBe('registered');

    const liveUz = diff.live.translations.find((tr) => tr.locale === 'uz');
    const pendingUz = diff.pending.translations.find((tr) => tr.locale === 'uz');
    expect(liveUz?.title).toBe('Diff source post');
    expect(pendingUz?.title).toBe('Diff pending title');
    // bodyHtml comes from the stored snapshot, not re-rendered — still present on pending.
    expect(typeof pendingUz?.bodyHtml).toBe('string');
  });

  it('translations added AND removed in the pending revision appear correctly on the pending side only', async (context) => {
    if (!dockerAvailable) {
      return context.skip();
    }

    const createRes = await request(app.getHttpServer())
      .post('/v1/content')
      .set('Authorization', `Bearer ${teacherToken}`)
      .send({ type: 'post', categoryId, originalLocale: 'uz' });
    expect(createRes.status).toBe(201);
    const contentId = createRes.body.id as string;

    await request(app.getHttpServer())
      .put(`/v1/content/${contentId}/translations/uz`)
      .set('Authorization', `Bearer ${teacherToken}`)
      .send({ title: 'Multi-locale post', bodyJson: VALID_DOC })
      .expect(200);
    await request(app.getHttpServer())
      .put(`/v1/content/${contentId}/translations/ru`)
      .set('Authorization', `Bearer ${teacherToken}`)
      .send({ title: 'Multi-locale post RU', bodyJson: VALID_DOC })
      .expect(200);
    await request(app.getHttpServer())
      .post(`/v1/content/${contentId}/submit`)
      .set('Authorization', `Bearer ${teacherToken}`)
      .expect(200);
    await request(app.getHttpServer())
      .post(`/v1/moderation/content/${contentId}/approve`)
      .set('Authorization', `Bearer ${moderatorToken}`)
      .send({})
      .expect(200);

    // Stage ONE pending revision that both adds `en` and removes `ru`.
    await request(app.getHttpServer())
      .put(`/v1/content/${contentId}/translations/en`)
      .set('Authorization', `Bearer ${teacherToken}`)
      .send({ title: 'Added EN', bodyJson: VALID_DOC })
      .expect(200);
    await request(app.getHttpServer())
      .delete(`/v1/content/${contentId}/translations/ru`)
      .set('Authorization', `Bearer ${teacherToken}`)
      .expect(200);

    const diffRes = await request(app.getHttpServer())
      .get(`/v1/moderation/content/${contentId}/diff`)
      .set('Authorization', `Bearer ${moderatorToken}`);
    expect(diffRes.status).toBe(200);
    const diff = contentDiffResponseSchema.parse(diffRes.body);

    expect(diff.live.translations.map((tr) => tr.locale).sort()).toEqual(['ru', 'uz']);
    expect(diff.pending.translations.map((tr) => tr.locale).sort()).toEqual(['en', 'uz']);

    const pendingEn = diff.pending.translations.find((tr) => tr.locale === 'en');
    expect(pendingEn?.title).toBe('Added EN');
    const livePendingRu = diff.pending.translations.find((tr) => tr.locale === 'ru');
    expect(livePendingRu).toBeUndefined();
    const liveRu = diff.live.translations.find((tr) => tr.locale === 'ru');
    expect(liveRu?.title).toBe('Multi-locale post RU');
  });

  /**
   * MAJOR fix, 2026-08-30 Opus review round 2, finding 7. `applyRevisionSnapshot` deletes
   * the LIVE `ru` translation row on approve (the snapshot dropped it) but used to enqueue
   * only the `op: 'upsert', locale: null` re-index — which re-derives documents from the
   * translations still present AFTER the swap, never touching the vanished `ru` document.
   * Without a dedicated per-locale delete, that stale `ru` Meilisearch document would never
   * be removed for a still-`published` item. This proves the fix at the outbox-row level
   * (unit of what the drain worker actually consumes), not the Meilisearch index itself —
   * `search-drain.service.ts`'s own suite covers how a `delete` op is applied.
   */
  it('approving a revision that drops a locale enqueues a per-locale search_outbox delete for it', async (context) => {
    if (!dockerAvailable) {
      return context.skip();
    }

    const createRes = await request(app.getHttpServer())
      .post('/v1/content')
      .set('Authorization', `Bearer ${teacherToken}`)
      .send({ type: 'post', categoryId, originalLocale: 'uz' });
    expect(createRes.status).toBe(201);
    const contentId = createRes.body.id as string;

    await request(app.getHttpServer())
      .put(`/v1/content/${contentId}/translations/uz`)
      .set('Authorization', `Bearer ${teacherToken}`)
      .send({ title: 'Locale drop post', bodyJson: VALID_DOC })
      .expect(200);
    await request(app.getHttpServer())
      .put(`/v1/content/${contentId}/translations/ru`)
      .set('Authorization', `Bearer ${teacherToken}`)
      .send({ title: 'Locale drop post RU', bodyJson: VALID_DOC })
      .expect(200);
    await request(app.getHttpServer())
      .post(`/v1/content/${contentId}/submit`)
      .set('Authorization', `Bearer ${teacherToken}`)
      .expect(200);
    await request(app.getHttpServer())
      .post(`/v1/moderation/content/${contentId}/approve`)
      .set('Authorization', `Bearer ${moderatorToken}`)
      .send({})
      .expect(200);

    // Stage a published-edit revision that drops `ru`.
    await request(app.getHttpServer())
      .delete(`/v1/content/${contentId}/translations/ru`)
      .set('Authorization', `Bearer ${teacherToken}`)
      .expect(200);

    const client = createDbClient(process.env['DATABASE_URL']!);
    await client.db
      .delete(search_outbox)
      .where(and(eq(search_outbox.entity, 'content'), eq(search_outbox.entityId, contentId)));

    const approveRes = await request(app.getHttpServer())
      .post(`/v1/moderation/content/${contentId}/approve`)
      .set('Authorization', `Bearer ${moderatorToken}`)
      .send({});
    expect(approveRes.status).toBe(200);

    const outboxRows = await client.db
      .select()
      .from(search_outbox)
      .where(and(eq(search_outbox.entity, 'content'), eq(search_outbox.entityId, contentId)));

    // The whole-item re-index (locale: null) for what is still live, AND a dedicated
    // per-locale delete for the dropped `ru` — not just the former.
    const nullLocaleUpsert = outboxRows.find((row) => row.op === 'upsert' && row.locale === null);
    expect(nullLocaleUpsert).toBeDefined();
    const ruDelete = outboxRows.find((row) => row.op === 'delete' && row.locale === 'ru');
    expect(ruDelete).toBeDefined();

    await closeDbClient(client);
  });

  it('no pending revision — 404 NOT_FOUND, the documented "nothing to diff" case', async (context) => {
    if (!dockerAvailable) {
      return context.skip();
    }

    const contentId = await createPublishedContent('No pending edit post');

    const diffRes = await request(app.getHttpServer())
      .get(`/v1/moderation/content/${contentId}/diff`)
      .set('Authorization', `Bearer ${moderatorToken}`);
    expect(diffRes.status).toBe(404);
    expect(apiErrorEnvelopeSchema.parse(diffRes.body).error.code).toBe(ErrorCode.NOT_FOUND);
  });

  // MINOR fix, 2026-08-30 Opus review round 2, finding 10: the diff endpoint is
  // documented (`05-API.md` § Content — authoring, "moderator-only") to cover ONLY the
  // published-edit case — a first-submission `in_review` item has its own
  // `content_revisions` row (from `submitForReview`) that `findPendingRevision` would
  // happily return if `getContentDiff` did not first check `row.status === 'published'`.
  it('first-submission in_review item — 404 NOT_FOUND, not the published-edit diff', async (context) => {
    if (!dockerAvailable) {
      return context.skip();
    }

    const contentId = await createSubmittedContent('First submission, not a published edit');

    const diffRes = await request(app.getHttpServer())
      .get(`/v1/moderation/content/${contentId}/diff`)
      .set('Authorization', `Bearer ${moderatorToken}`);
    expect(diffRes.status).toBe(404);
    expect(apiErrorEnvelopeSchema.parse(diffRes.body).error.code).toBe(ErrorCode.NOT_FOUND);
  });

  it('content id does not exist — same 404 NOT_FOUND as no pending revision', async (context) => {
    if (!dockerAvailable) {
      return context.skip();
    }

    const diffRes = await request(app.getHttpServer())
      .get(`/v1/moderation/content/${randomUUID()}/diff`)
      .set('Authorization', `Bearer ${moderatorToken}`);
    expect(diffRes.status).toBe(404);
    expect(apiErrorEnvelopeSchema.parse(diffRes.body).error.code).toBe(ErrorCode.NOT_FOUND);
  });

  it('diff is moderator-only — 403 for a teacher', async (context) => {
    if (!dockerAvailable) {
      return context.skip();
    }

    const contentId = await createPublishedContent('Diff auth post');
    await request(app.getHttpServer())
      .patch(`/v1/content/${contentId}`)
      .set('Authorization', `Bearer ${teacherToken}`)
      .send({ accessLevel: 'registered' })
      .expect(200);

    const diffRes = await request(app.getHttpServer())
      .get(`/v1/moderation/content/${contentId}/diff`)
      .set('Authorization', `Bearer ${teacherToken}`);
    expect(diffRes.status).toBe(403);
    expect(apiErrorEnvelopeSchema.parse(diffRes.body).error.code).toBe(ErrorCode.ACCESS_DENIED);
  });

  describe('GET /moderation/{targetType}/{id}', () => {
    /**
     * `authToken` defaults to the shared `teacherToken` (every existing caller). The path
     * secrecy test below passes a FRESH, dedicated teacher token instead — that test's
     * own bank+questions+test+submit+approve+path+items sequence, stacked on top of every
     * other test in this file already sharing `teacherToken`'s per-minute request budget
     * (`RATE_LIMIT_DEFAULT.authenticatedPerMinute`, `rate-limit.constants.ts`), was enough
     * to trip a `429` when it also shared that account.
     */
    async function createDraftTestWithSecretQuestions(authToken: string = teacherToken): Promise<{
      testId: string;
      questionIds: string[];
    }> {
      const bankRes = await request(app.getHttpServer())
        .post('/v1/question-banks')
        .set('Authorization', `Bearer ${authToken}`)
        .send({ categoryId, name: `T4c detail bank ${randomUUID()}` });
      expect(bankRes.status).toBe(201);
      const bankId = bankRes.body.id as string;

      const choiceQ = await request(app.getHttpServer())
        .post(`/v1/question-banks/${bankId}/questions`)
        .set('Authorization', `Bearer ${authToken}`)
        .send({
          type: 'single_choice',
          translations: [
            { locale: 'uz', prompt: 'Detail secrecy Q1?', explanation: 'SECRET_EXPLANATION_TEXT' },
          ],
          options: [
            { sortOrder: 0, isCorrect: true, translations: [{ locale: 'uz', text: 'A' }] },
            { sortOrder: 1, isCorrect: false, translations: [{ locale: 'uz', text: 'B' }] },
          ],
        });
      expect(choiceQ.status).toBe(201);

      const shortAnswerQ = await request(app.getHttpServer())
        .post(`/v1/question-banks/${bankId}/questions`)
        .set('Authorization', `Bearer ${authToken}`)
        .send({
          type: 'short_answer',
          translations: [{ locale: 'uz', prompt: 'Detail secrecy Q2?' }],
          shortAnswerKeys: [{ matchMode: 'exact', key: 'SECRET_ANSWER_KEY_TEXT' }],
        });
      expect(shortAnswerQ.status).toBe(201);

      const testRes = await request(app.getHttpServer())
        .post('/v1/tests')
        .set('Authorization', `Bearer ${authToken}`)
        .send({
          categoryId,
          originalLocale: 'uz',
          questionCount: 2,
          translations: [
            { locale: 'uz', title: 'Detail secrecy test', slug: `detail-secrecy-${Date.now()}` },
          ],
        });
      expect(testRes.status).toBe(201);
      const testId = testRes.body.id as string;

      const questionIds = [choiceQ.body.id as string, shortAnswerQ.body.id as string];
      const poolRes = await request(app.getHttpServer())
        .put(`/v1/tests/${testId}/questions`)
        .set('Authorization', `Bearer ${authToken}`)
        .send({ questionIds });
      expect(poolRes.status).toBe(200);

      return { testId, questionIds };
    }

    it('content — reads a DRAFT item (not just what the queue shows), gallery composed in', async (context) => {
      if (!dockerAvailable) {
        return context.skip();
      }

      const createRes = await request(app.getHttpServer())
        .post('/v1/content')
        .set('Authorization', `Bearer ${teacherToken}`)
        .send({ type: 'post', categoryId, originalLocale: 'uz' });
      expect(createRes.status).toBe(201);
      const contentId = createRes.body.id as string;

      const detailRes = await request(app.getHttpServer())
        .get(`/v1/moderation/content/${contentId}`)
        .set('Authorization', `Bearer ${moderatorToken}`);
      expect(detailRes.status).toBe(200);
      expect(detailRes.body.targetType).toBe('content');
      expect(detailRes.body.item.id).toBe(contentId);
      expect(detailRes.body.item.status).toBe('draft');
      expect(detailRes.body.item.gallery).toEqual([]);
      // `author` — top-level sibling of `item`, additive (`05-API.md` § Moderation
      // "Person summaries", owner finding 2026-09-13).
      expect(detailRes.body.author).toEqual({
        id: detailRes.body.item.authorId,
        displayName: 'Mod Teacher',
      });
    });

    it('content — 404 NOT_FOUND for a soft-deleted item', async (context) => {
      if (!dockerAvailable) {
        return context.skip();
      }

      const contentId = await createSubmittedContent('Detail soft-delete post');
      // `rejected` first — `DELETE /content/{id}` is only reachable from an editable status.
      await request(app.getHttpServer())
        .post(`/v1/moderation/content/${contentId}/reject`)
        .set('Authorization', `Bearer ${moderatorToken}`)
        .send({ reason: 'Soft-delete fixture setup' })
        .expect(200);
      await request(app.getHttpServer())
        .delete(`/v1/content/${contentId}`)
        .set('Authorization', `Bearer ${teacherToken}`)
        .expect(204);

      const detailRes = await request(app.getHttpServer())
        .get(`/v1/moderation/content/${contentId}`)
        .set('Authorization', `Bearer ${moderatorToken}`);
      expect(detailRes.status).toBe(404);
      expect(apiErrorEnvelopeSchema.parse(detailRes.body).error.code).toBe(ErrorCode.NOT_FOUND);
    });

    it('content — 404 NOT_FOUND for a nonexistent id', async (context) => {
      if (!dockerAvailable) {
        return context.skip();
      }
      const res = await request(app.getHttpServer())
        .get(`/v1/moderation/content/${randomUUID()}`)
        .set('Authorization', `Bearer ${moderatorToken}`);
      expect(res.status).toBe(404);
      expect(apiErrorEnvelopeSchema.parse(res.body).error.code).toBe(ErrorCode.NOT_FOUND);
    });

    it('content — 403 for a non-moderator (teacher)', async (context) => {
      if (!dockerAvailable) {
        return context.skip();
      }
      const contentId = await createSubmittedContent('Detail auth post');
      const res = await request(app.getHttpServer())
        .get(`/v1/moderation/content/${contentId}`)
        .set('Authorization', `Bearer ${teacherToken}`);
      expect(res.status).toBe(403);
      expect(apiErrorEnvelopeSchema.parse(res.body).error.code).toBe(ErrorCode.ACCESS_DENIED);
    });

    it(
      'test — pool carries only { questionId, sortOrder, pointsOverride }; the serialized ' +
        'response contains NO isCorrect/shortAnswerKeys/explanation and NO secret text',
      async (context) => {
        if (!dockerAvailable) {
          return context.skip();
        }

        const { testId, questionIds } = await createDraftTestWithSecretQuestions();

        const detailRes = await request(app.getHttpServer())
          .get(`/v1/moderation/test/${testId}`)
          .set('Authorization', `Bearer ${moderatorToken}`);
        expect(detailRes.status).toBe(200);
        expect(detailRes.body.targetType).toBe('test');
        expect(detailRes.body.item.status).toBe('draft');
        expect(detailRes.body.item.pool).toHaveLength(2);
        expect(
          new Set(detailRes.body.item.pool.map((p: { questionId: string }) => p.questionId)),
        ).toEqual(new Set(questionIds));
        for (const entry of detailRes.body.item.pool) {
          expect(Object.keys(entry).sort()).toEqual(['pointsOverride', 'questionId', 'sortOrder']);
        }
        expect(detailRes.body.author).toEqual({
          id: detailRes.body.item.authorId,
          displayName: 'Mod Teacher',
        });

        const serialized = JSON.stringify(detailRes.body);
        expect(serialized).not.toMatch(/isCorrect/i);
        expect(serialized).not.toMatch(/shortAnswerKey/i);
        expect(serialized).not.toMatch(/explanation/i);
        expect(serialized).not.toContain('SECRET_EXPLANATION_TEXT');
        expect(serialized).not.toContain('SECRET_ANSWER_KEY_TEXT');
      },
    );

    it('test — 404 NOT_FOUND for a nonexistent id', async (context) => {
      if (!dockerAvailable) {
        return context.skip();
      }
      const res = await request(app.getHttpServer())
        .get(`/v1/moderation/test/${randomUUID()}`)
        .set('Authorization', `Bearer ${moderatorToken}`);
      expect(res.status).toBe(404);
      expect(apiErrorEnvelopeSchema.parse(res.body).error.code).toBe(ErrorCode.NOT_FOUND);
    });

    it('test — 403 for a non-moderator (teacher)', async (context) => {
      if (!dockerAvailable) {
        return context.skip();
      }
      const { testId } = await createDraftTestWithSecretQuestions();
      const res = await request(app.getHttpServer())
        .get(`/v1/moderation/test/${testId}`)
        .set('Authorization', `Bearer ${teacherToken}`);
      expect(res.status).toBe(403);
      expect(apiErrorEnvelopeSchema.parse(res.body).error.code).toBe(ErrorCode.ACCESS_DENIED);
    });

    it('test — 404 NOT_FOUND for a soft-deleted test', async (context) => {
      if (!dockerAvailable) {
        return context.skip();
      }
      const { testId } = await createDraftTestWithSecretQuestions();
      // `tests.controller.ts` carries no `DELETE /tests/{id}` route (`AssessmentModule`'s
      // own doc comment on why `AssessmentRepository` stays unexported means this task
      // cannot add one either) — same direct-`deletedAt` update several other integration
      // suites already use (e.g. `attempts-sweep.integration.test.ts`) when no HTTP path
      // to a soft-delete exists.
      const client = createDbClient(process.env['DATABASE_URL']!);
      await client.db.update(tests).set({ deletedAt: new Date() }).where(eq(tests.id, testId));
      await closeDbClient(client);

      const detailRes = await request(app.getHttpServer())
        .get(`/v1/moderation/test/${testId}`)
        .set('Authorization', `Bearer ${moderatorToken}`);
      expect(detailRes.status).toBe(404);
      expect(apiErrorEnvelopeSchema.parse(detailRes.body).error.code).toBe(ErrorCode.NOT_FOUND);
    });

    it('library_item — reads a PUBLISHED item (not just what the in_review-only queue shows)', async (context) => {
      if (!dockerAvailable) {
        return context.skip();
      }
      const libraryId = await createSubmittedLibraryItem('Detail library post');
      await request(app.getHttpServer())
        .post(`/v1/moderation/library_item/${libraryId}/approve`)
        .set('Authorization', `Bearer ${moderatorToken}`)
        .send({})
        .expect(200);

      const detailRes = await request(app.getHttpServer())
        .get(`/v1/moderation/library_item/${libraryId}`)
        .set('Authorization', `Bearer ${moderatorToken}`);
      expect(detailRes.status).toBe(200);
      expect(detailRes.body.targetType).toBe('library_item');
      expect(detailRes.body.item.id).toBe(libraryId);
      expect(detailRes.body.item.title).toBe('Detail library post');
      // Moderation-only field (owner ruling, 2026-08-30) — proves the approve above
      // actually landed in the DB row this read pulls `status` from, not just the fixture.
      expect(detailRes.body.item.status).toBe('published');
      // `library_item`'s owning-user column is `submitted_by`, not `author_id` — `author`
      // still resolves to the same submitting teacher.
      expect(detailRes.body.author).toEqual({
        id: detailRes.body.item.submittedBy,
        displayName: 'Mod Teacher',
      });
    });

    it('library_item — 404 NOT_FOUND for a nonexistent id', async (context) => {
      if (!dockerAvailable) {
        return context.skip();
      }
      const res = await request(app.getHttpServer())
        .get(`/v1/moderation/library_item/${randomUUID()}`)
        .set('Authorization', `Bearer ${moderatorToken}`);
      expect(res.status).toBe(404);
      expect(apiErrorEnvelopeSchema.parse(res.body).error.code).toBe(ErrorCode.NOT_FOUND);
    });

    it('library_item — 403 for a non-moderator (teacher)', async (context) => {
      if (!dockerAvailable) {
        return context.skip();
      }
      const libraryId = await createSubmittedLibraryItem('Detail library auth post');
      const res = await request(app.getHttpServer())
        .get(`/v1/moderation/library_item/${libraryId}`)
        .set('Authorization', `Bearer ${teacherToken}`);
      expect(res.status).toBe(403);
      expect(apiErrorEnvelopeSchema.parse(res.body).error.code).toBe(ErrorCode.ACCESS_DENIED);
    });

    it('library_item — 404 NOT_FOUND for a soft-deleted item', async (context) => {
      if (!dockerAvailable) {
        return context.skip();
      }
      const libraryId = await createSubmittedLibraryItem('Detail library soft-delete post');
      await request(app.getHttpServer())
        .delete(`/v1/library/${libraryId}`)
        .set('Authorization', `Bearer ${teacherToken}`)
        .expect(204);

      const detailRes = await request(app.getHttpServer())
        .get(`/v1/moderation/library_item/${libraryId}`)
        .set('Authorization', `Bearer ${moderatorToken}`);
      expect(detailRes.status).toBe(404);
      expect(apiErrorEnvelopeSchema.parse(detailRes.body).error.code).toBe(ErrorCode.NOT_FOUND);
    });

    it('path — reads a DRAFT path (never submitted)', async (context) => {
      if (!dockerAvailable) {
        return context.skip();
      }
      const pathRes = await request(app.getHttpServer())
        .post('/v1/paths')
        .set('Authorization', `Bearer ${teacherToken}`)
        .send({
          categoryId,
          accessLevel: 'public',
          translations: [{ locale: 'uz', title: 'Detail path', slug: `detail-path-${Date.now()}` }],
        });
      expect(pathRes.status).toBe(201);
      const pathId = pathRes.body.id as string;

      const detailRes = await request(app.getHttpServer())
        .get(`/v1/moderation/path/${pathId}`)
        .set('Authorization', `Bearer ${moderatorToken}`);
      expect(detailRes.status).toBe(200);
      expect(detailRes.body.targetType).toBe('path');
      expect(detailRes.body.item.id).toBe(pathId);
      expect(detailRes.body.item.title).toBe('Detail path');
      expect(detailRes.body.item.items).toEqual([]);
      // Moderation-only field (owner ruling, 2026-08-30) — a never-submitted path is
      // `draft`, not the queue's `in_review` (this item was never even queued).
      expect(detailRes.body.item.status).toBe('draft');
      expect(detailRes.body.author).toEqual({
        id: detailRes.body.item.authorId,
        displayName: 'Mod Teacher',
      });
    });

    it('path — 404 NOT_FOUND for a nonexistent id', async (context) => {
      if (!dockerAvailable) {
        return context.skip();
      }
      const res = await request(app.getHttpServer())
        .get(`/v1/moderation/path/${randomUUID()}`)
        .set('Authorization', `Bearer ${moderatorToken}`);
      expect(res.status).toBe(404);
      expect(apiErrorEnvelopeSchema.parse(res.body).error.code).toBe(ErrorCode.NOT_FOUND);
    });

    it('path — 403 for a non-moderator (teacher)', async (context) => {
      if (!dockerAvailable) {
        return context.skip();
      }
      const pathRes = await request(app.getHttpServer())
        .post('/v1/paths')
        .set('Authorization', `Bearer ${teacherToken}`)
        .send({
          categoryId,
          accessLevel: 'public',
          translations: [
            { locale: 'uz', title: 'Detail path auth', slug: `detail-path-auth-${Date.now()}` },
          ],
        });
      expect(pathRes.status).toBe(201);
      const pathId = pathRes.body.id as string;

      const res = await request(app.getHttpServer())
        .get(`/v1/moderation/path/${pathId}`)
        .set('Authorization', `Bearer ${teacherToken}`);
      expect(res.status).toBe(403);
      expect(apiErrorEnvelopeSchema.parse(res.body).error.code).toBe(ErrorCode.ACCESS_DENIED);
    });

    it('path — 404 NOT_FOUND for a soft-deleted path', async (context) => {
      if (!dockerAvailable) {
        return context.skip();
      }
      const pathRes = await request(app.getHttpServer())
        .post('/v1/paths')
        .set('Authorization', `Bearer ${teacherToken}`)
        .send({
          categoryId,
          accessLevel: 'public',
          translations: [
            {
              locale: 'uz',
              title: 'Detail path soft-delete',
              slug: `detail-path-soft-delete-${Date.now()}`,
            },
          ],
        });
      expect(pathRes.status).toBe(201);
      const pathId = pathRes.body.id as string;

      // `paths.controller.ts` carries no `DELETE /paths/{id}` route — same direct
      // `deletedAt` update the `test` soft-delete fixture above uses, for the same reason
      // (no HTTP path to a soft-delete exists for this target type).
      const client = createDbClient(process.env['DATABASE_URL']!);
      await client.db
        .update(learning_paths)
        .set({ deletedAt: new Date() })
        .where(eq(learning_paths.id, pathId));
      await closeDbClient(client);

      const detailRes = await request(app.getHttpServer())
        .get(`/v1/moderation/path/${pathId}`)
        .set('Authorization', `Bearer ${moderatorToken}`);
      expect(detailRes.status).toBe(404);
      expect(apiErrorEnvelopeSchema.parse(detailRes.body).error.code).toBe(ErrorCode.NOT_FOUND);
    });

    /**
     * MAJOR fix (Sonnet review, 2026-08-30) — the "path — reads a DRAFT path" test above
     * asserts an EMPTY `items` array, so `hydratePathItems` → `PathsRepository
     * .listTestTitles` is never exercised against a test that actually carries graded
     * secrets. This test closes that gap: a path item pointing at a PUBLISHED test built
     * from `createDraftTestWithSecretQuestions()` (the same fixture the `test` target-type
     * secrecy test above uses), read through the PATH detail endpoint, not the test one —
     * proving the transitive path (`GET /moderation/path/{id}` → `PathsRepository
     * .listTestTitles` → `test_translations.title` only) never surfaces the
     * option-correctness flag, the short-answer key, or the question's explanation text
     * either. (P7-T14: stated in prose, not as qualified `table.column` identifiers —
     * this file is now scanned by `scripts/guards.sh`'s answer-secrecy guard and sits on
     * its `correctness_token_scoped_allowlist`, an exemption that is revoked the moment
     * the file names one of the protected tables anywhere, comments included.)
     */
    it(
      'path — an item referencing a secret-bearing test never leaks the test’s graded ' +
        'secrets through path item title hydration',
      async (context) => {
        if (!dockerAvailable) {
          return context.skip();
        }

        // A DEDICATED teacher account, not the shared `teacherToken` — this test's own
        // ~9-request sequence, stacked on every other test in this file already sharing
        // `teacherToken`'s per-minute request budget, trips a `429` on the shared account
        // (see `createDraftTestWithSecretQuestions`'s own doc comment).
        const freshEmail = `moderation-path-secret-teacher-${randomUUID()}@example.com`;
        await auth.api.signUpEmail({
          body: { name: 'Path Secret Teacher', email: freshEmail, password: 'ValidPass123!' },
          headers: new Headers(),
        });
        const freshSignIn = await auth.api.signInEmail({
          body: { email: freshEmail, password: 'ValidPass123!' },
          headers: new Headers(),
        });
        const freshSession = await auth.api.getSession({
          headers: new Headers({ authorization: `Bearer ${freshSignIn.token}` }),
        });
        const freshUserId = freshSession!.user!.id;
        const setupClient = createDbClient(process.env['DATABASE_URL']!);
        await setupClient.db
          .insert(teacher_profiles)
          .values({ userId: freshUserId, status: 'verified' });
        await closeDbClient(setupClient);
        const freshTeacherToken = freshSignIn.token;

        const { testId } = await createDraftTestWithSecretQuestions(freshTeacherToken);
        await request(app.getHttpServer())
          .post(`/v1/tests/${testId}/submit`)
          .set('Authorization', `Bearer ${freshTeacherToken}`)
          .expect(200);
        await request(app.getHttpServer())
          .post(`/v1/moderation/test/${testId}/approve`)
          .set('Authorization', `Bearer ${moderatorToken}`)
          .send({})
          .expect(200);

        const pathRes = await request(app.getHttpServer())
          .post('/v1/paths')
          .set('Authorization', `Bearer ${freshTeacherToken}`)
          .send({
            categoryId,
            accessLevel: 'public',
            translations: [
              {
                locale: 'uz',
                title: 'Path referencing a secret test',
                slug: `path-secret-test-${Date.now()}`,
              },
            ],
          });
        expect(pathRes.status).toBe(201);
        const pathId = pathRes.body.id as string;

        const itemsRes = await request(app.getHttpServer())
          .put(`/v1/paths/${pathId}/items`)
          .set('Authorization', `Bearer ${freshTeacherToken}`)
          .send({ items: [{ itemType: 'test', testId, isRequired: true }] });
        expect(itemsRes.status).toBe(200);

        const detailRes = await request(app.getHttpServer())
          .get(`/v1/moderation/path/${pathId}`)
          .set('Authorization', `Bearer ${moderatorToken}`);
        expect(detailRes.status).toBe(200);
        expect(detailRes.body.item.items).toHaveLength(1);
        // The title DID hydrate from the real test — this is not a vacuous "empty items"
        // pass; `listTestTitles` genuinely ran against the secret-bearing test row.
        expect(detailRes.body.item.items[0].title).toBe('Detail secrecy test');

        const serialized = JSON.stringify(detailRes.body);
        expect(serialized).not.toMatch(/isCorrect/i);
        expect(serialized).not.toMatch(/shortAnswerKey/i);
        expect(serialized).not.toMatch(/explanation/i);
        expect(serialized).not.toContain('SECRET_EXPLANATION_TEXT');
        expect(serialized).not.toContain('SECRET_ANSWER_KEY_TEXT');
      },
    );
  });

  /**
   * P7-T13 — `decide()` refuses when the acting moderator is also the target's own
   * author/submitter, for all four target types, checked before any state changes
   * (`03-ARCHITECTURE.md` § 2, `05-API.md` § Moderation, owner ruling 2026-08-30).
   *
   * `dualToken`/`dualId` hold BOTH `teacher` and `moderator` roles — one user reused by
   * every `it` below (`beforeAll`), moderator role granted at the end of each fixture
   * (idempotent, see `grantModeratorRole`'s own doc comment): submit as a teacher, get
   * promoted to moderator later, then land on your own old submission in the queue —
   * the same order a real account would go through. `content`/`test`/`library_item`
   * submit through their ordinary HTTP routes regardless of which role `dualId` already
   * holds by the time their fixture runs; `path` does not — see
   * `createInReviewPathAsDual`'s own doc comment for why it uses a direct DB update
   * instead.
   */
  describe('self-moderation ban (P7-T13)', () => {
    let dualToken: string;
    let dualId: string;

    beforeAll(async () => {
      if (!dockerAvailable) {
        return;
      }
      const email = `moderation-dual-role-${randomUUID()}@example.com`;
      await auth.api.signUpEmail({
        body: { name: 'Dual Role', email, password: 'ValidPass123!' } as never,
        headers: new Headers(),
      });
      const signIn = await auth.api.signInEmail({
        body: { email, password: 'ValidPass123!' },
        headers: new Headers(),
      });
      dualToken = signIn.token;
      const session = await auth.api.getSession({
        headers: new Headers({ authorization: `Bearer ${dualToken}` }),
      });
      dualId = session!.user!.id;

      const db = createDbClient(process.env['DATABASE_URL']!);
      await db.db
        .insert(teacher_profiles)
        .values({ userId: dualId, status: 'verified' })
        .onConflictDoUpdate({ target: teacher_profiles.userId, set: { status: 'verified' } });
      await closeDbClient(db);
    }, 60_000);

    /**
     * Grants `moderator` — called from each fixture only AFTER its own submit, see the
     * class-level doc comment above for why `path` in particular needs this ordering.
     * `dualId` is the SAME user across every `it` in this block (one `beforeAll`), so a
     * later fixture's grant is a repeat of an earlier one's — idempotent by design, not
     * an error.
     */
    async function grantModeratorRole(): Promise<void> {
      const db = createDbClient(process.env['DATABASE_URL']!);
      await db.db
        .insert(user_roles)
        .values({ userId: dualId, role: 'moderator' })
        .onConflictDoNothing({ target: [user_roles.userId, user_roles.role] });
      await closeDbClient(db);
    }

    async function createSubmittedContentAsDual(title: string): Promise<string> {
      const createRes = await request(app.getHttpServer())
        .post('/v1/content')
        .set('Authorization', `Bearer ${dualToken}`)
        .send({ type: 'post', categoryId, originalLocale: 'uz' });
      expect(createRes.status).toBe(201);
      const contentId = createRes.body.id as string;

      const trRes = await request(app.getHttpServer())
        .put(`/v1/content/${contentId}/translations/uz`)
        .set('Authorization', `Bearer ${dualToken}`)
        .send({ title, bodyJson: VALID_DOC });
      expect(trRes.status).toBe(200);

      const submitRes = await request(app.getHttpServer())
        .post(`/v1/content/${contentId}/submit`)
        .set('Authorization', `Bearer ${dualToken}`);
      expect(submitRes.status).toBe(200);

      await grantModeratorRole();
      return contentId;
    }

    async function createSubmittedTestAsDual(title: string): Promise<string> {
      const bankRes = await request(app.getHttpServer())
        .post('/v1/question-banks')
        .set('Authorization', `Bearer ${dualToken}`)
        .send({ categoryId, name: `Self-mod bank ${randomUUID()}` });
      expect(bankRes.status).toBe(201);
      const bankId = bankRes.body.id as string;

      const questionRes = await request(app.getHttpServer())
        .post(`/v1/question-banks/${bankId}/questions`)
        .set('Authorization', `Bearer ${dualToken}`)
        .send({
          type: 'single_choice',
          translations: [{ locale: 'uz', prompt: 'Self-mod Q1?' }],
          options: [
            { sortOrder: 0, isCorrect: true, translations: [{ locale: 'uz', text: 'A' }] },
            { sortOrder: 1, isCorrect: false, translations: [{ locale: 'uz', text: 'B' }] },
          ],
        });
      expect(questionRes.status).toBe(201);

      const testRes = await request(app.getHttpServer())
        .post('/v1/tests')
        .set('Authorization', `Bearer ${dualToken}`)
        .send({
          categoryId,
          originalLocale: 'uz',
          questionCount: 1,
          translations: [{ locale: 'uz', title, slug: `self-mod-test-${randomUUID()}` }],
        });
      expect(testRes.status).toBe(201);
      const testId = testRes.body.id as string;

      const poolRes = await request(app.getHttpServer())
        .put(`/v1/tests/${testId}/questions`)
        .set('Authorization', `Bearer ${dualToken}`)
        .send({ questionIds: [questionRes.body.id as string] });
      expect(poolRes.status).toBe(200);

      const submitRes = await request(app.getHttpServer())
        .post(`/v1/tests/${testId}/submit`)
        .set('Authorization', `Bearer ${dualToken}`);
      expect(submitRes.status).toBe(200);

      await grantModeratorRole();
      return testId;
    }

    async function createSubmittedLibraryItemAsDual(title: string): Promise<string> {
      const res = await request(app.getHttpServer())
        .post('/v1/library')
        .set('Authorization', `Bearer ${dualToken}`)
        .send({
          itemType: 'article',
          categoryId,
          url: `https://example.com/self-mod-${randomUUID()}`,
          contentLocale: 'uz',
          translations: { uz: { title, description: 'desc' } },
        });
      expect(res.status).toBe(201);

      await grantModeratorRole();
      return res.body.id as string;
    }

    async function createInReviewPathAsDual(title: string): Promise<string> {
      const createRes = await request(app.getHttpServer())
        .post('/v1/paths')
        .set('Authorization', `Bearer ${dualToken}`)
        .send({
          categoryId,
          accessLevel: 'public',
          translations: [{ locale: 'uz', title, slug: `self-mod-path-${randomUUID()}` }],
        });
      expect(createRes.status).toBe(201);
      const pathId = createRes.body.id as string;

      // `PATCH /paths/{id} { status: 'in_review' }` is the ordinary HTTP submit route,
      // but `dualId` may ALREADY hold `moderator` by the time this fixture runs (the
      // SAME user across every `it` in this describe, `grantModeratorRole` called from an
      // earlier fixture) — and `PathsService#patchPath`'s own `isModerator` branch
      // refuses that exact transition for a moderator, regardless of whose path it is
      // (`isModerator || body.status !== 'in_review'` → `VALIDATION_FAILED`). Direct DB
      // update sidesteps that unrelated restriction — same precedent the soft-delete path
      // fixture above already uses for a state no HTTP route can reach for every caller.
      const client = createDbClient(process.env['DATABASE_URL']!);
      await client.db
        .update(learning_paths)
        .set({ status: 'in_review' })
        .where(eq(learning_paths.id, pathId));
      await closeDbClient(client);

      await grantModeratorRole();
      return pathId;
    }

    it('content — self-approve and self-reject are both 403 SELF_MODERATION_FORBIDDEN, status unchanged, no review/notification/audit rows; a different moderator still succeeds', async (context) => {
      if (!dockerAvailable) {
        return context.skip();
      }
      const contentId = await createSubmittedContentAsDual('Self-mod content post');

      // `createSubmittedContentAsDual` itself calls `POST /content/{id}/submit`, which
      // (Phase 7 T31) now writes its own `content.submitted` audit row — so "no audit
      // rows" is no longer the right assertion for this target; "the FORBIDDEN
      // self-decision writes nothing NEW" is. Captured before either self-mod attempt so
      // the after-snapshot below can assert byte-for-byte equality, not just a count —
      // that also catches a mutated existing row, not only an appended one.
      const preClient = createDbClient(process.env['DATABASE_URL']!);
      const auditRowsBeforeSelfMod = await preClient.db
        .select()
        .from(audit_log)
        .where(eq(audit_log.targetId, contentId));
      await closeDbClient(preClient);

      const approveRes = await request(app.getHttpServer())
        .post(`/v1/moderation/content/${contentId}/approve`)
        .set('Authorization', `Bearer ${dualToken}`)
        .send({});
      expect(approveRes.status).toBe(403);
      expect(apiErrorEnvelopeSchema.parse(approveRes.body).error.code).toBe(
        ErrorCode.SELF_MODERATION_FORBIDDEN,
      );

      const rejectRes = await request(app.getHttpServer())
        .post(`/v1/moderation/content/${contentId}/reject`)
        .set('Authorization', `Bearer ${dualToken}`)
        .send({ reason: 'Self-reject attempt reason text' });
      expect(rejectRes.status).toBe(403);
      expect(apiErrorEnvelopeSchema.parse(rejectRes.body).error.code).toBe(
        ErrorCode.SELF_MODERATION_FORBIDDEN,
      );

      const client = createDbClient(process.env['DATABASE_URL']!);
      const [contentRow] = await client.db
        .select({ status: content_items.status })
        .from(content_items)
        .where(eq(content_items.id, contentId));
      expect(contentRow?.status).toBe('in_review');

      const reviewRows = await client.db
        .select()
        .from(moderation_reviews)
        .where(
          and(
            eq(moderation_reviews.targetType, 'content'),
            eq(moderation_reviews.targetId, contentId),
          ),
        );
      expect(reviewRows).toHaveLength(0);

      const notifRows = await client.db
        .select()
        .from(notifications)
        .where(eq(notifications.userId, dualId));
      expect(
        notifRows.filter((row) => (row.payload as { targetId?: string })?.targetId === contentId),
      ).toHaveLength(0);

      const auditRowsAfterSelfMod = await client.db
        .select()
        .from(audit_log)
        .where(eq(audit_log.targetId, contentId));
      expect(auditRowsAfterSelfMod).toEqual(auditRowsBeforeSelfMod);
      await closeDbClient(client);

      const otherModeratorRes = await request(app.getHttpServer())
        .post(`/v1/moderation/content/${contentId}/approve`)
        .set('Authorization', `Bearer ${moderatorToken}`)
        .send({});
      expect(otherModeratorRes.status).toBe(200);
    });

    /**
     * Opus review round 2 (2026-08-30), MINOR — the T4b published-edit case
     * (`03-ARCHITECTURE.md` § 2's `published --> in_review: teacher edits published
     * item`). `content_items.status` NEVER actually leaves `published` for this path —
     * `ModerationRepository#loadTargetMeta`'s content branch reports a VIRTUAL
     * `in_review` purely to satisfy `decide()`'s generic status gate (that method's own
     * doc comment). This test proves the self-moderation check fires on THAT branch too,
     * not just the plain `content_items.status = 'in_review'` case the test above covers
     * — the check reads `target.authorId`, which is `content_items.author_id` either way,
     * so there is no reason to expect a difference, but the virtual-status branch is
     * different enough code (`loadTargetMeta`'s own JSDoc) to earn its own assertion
     * rather than an inference from the plain case.
     */
    it('content — self-approve on a T4b published-edit revision (virtual in_review) is also 403 SELF_MODERATION_FORBIDDEN, revision stays in_review, live item untouched', async (context) => {
      if (!dockerAvailable) {
        return context.skip();
      }

      const createRes = await request(app.getHttpServer())
        .post('/v1/content')
        .set('Authorization', `Bearer ${dualToken}`)
        .send({ type: 'post', categoryId, originalLocale: 'uz' });
      expect(createRes.status).toBe(201);
      const contentId = createRes.body.id as string;

      const trRes = await request(app.getHttpServer())
        .put(`/v1/content/${contentId}/translations/uz`)
        .set('Authorization', `Bearer ${dualToken}`)
        .send({ title: 'Self-mod T4b source post', bodyJson: VALID_DOC });
      expect(trRes.status).toBe(200);

      const submitRes = await request(app.getHttpServer())
        .post(`/v1/content/${contentId}/submit`)
        .set('Authorization', `Bearer ${dualToken}`);
      expect(submitRes.status).toBe(200);

      // The FIRST submission must be approved by a DIFFERENT moderator — dual is the
      // author regardless of role, so dual could never legally approve this first
      // submission either. This step only exists to reach `published`.
      const firstApproveRes = await request(app.getHttpServer())
        .post(`/v1/moderation/content/${contentId}/approve`)
        .set('Authorization', `Bearer ${moderatorToken}`)
        .send({});
      expect(firstApproveRes.status).toBe(200);

      // Stage a published-edit revision — same two-call pattern the T4b fixture test
      // above ("editing published content stages a pending revision...") uses.
      const patchRes = await request(app.getHttpServer())
        .patch(`/v1/content/${contentId}`)
        .set('Authorization', `Bearer ${dualToken}`)
        .send({ accessLevel: 'registered' });
      expect(patchRes.status).toBe(200);
      expect(patchRes.body.status).toBe('published');

      const editTrRes = await request(app.getHttpServer())
        .put(`/v1/content/${contentId}/translations/uz`)
        .set('Authorization', `Bearer ${dualToken}`)
        .send({ title: 'Self-mod T4b staged edit title', bodyJson: VALID_DOC });
      expect(editTrRes.status).toBe(200);

      const setupClient = createDbClient(process.env['DATABASE_URL']!);
      const [pendingBefore] = await setupClient.db
        .select()
        .from(content_revisions)
        .where(
          and(
            eq(content_revisions.contentId, contentId),
            eq(content_revisions.status, 'in_review'),
          ),
        );
      expect(pendingBefore).toBeDefined();
      await closeDbClient(setupClient);

      const selfApproveRes = await request(app.getHttpServer())
        .post(`/v1/moderation/content/${contentId}/approve`)
        .set('Authorization', `Bearer ${dualToken}`)
        .send({});
      expect(selfApproveRes.status).toBe(403);
      expect(apiErrorEnvelopeSchema.parse(selfApproveRes.body).error.code).toBe(
        ErrorCode.SELF_MODERATION_FORBIDDEN,
      );

      const client = createDbClient(process.env['DATABASE_URL']!);
      const [liveRow] = await client.db
        .select({ status: content_items.status, accessLevel: content_items.accessLevel })
        .from(content_items)
        .where(eq(content_items.id, contentId));
      // The live item is untouched — the staged edit never merged in.
      expect(liveRow?.status).toBe('published');
      expect(liveRow?.accessLevel).toBe('public');

      const [pendingAfter] = await client.db
        .select()
        .from(content_revisions)
        .where(
          and(
            eq(content_revisions.contentId, contentId),
            eq(content_revisions.status, 'in_review'),
          ),
        );
      // The revision stays exactly as it was — same row, still in_review.
      expect(pendingAfter).toBeDefined();
      expect(pendingAfter?.id).toBe(pendingBefore?.id);

      const reviewRows = await client.db
        .select()
        .from(moderation_reviews)
        .where(
          and(
            eq(moderation_reviews.targetType, 'content'),
            eq(moderation_reviews.targetId, contentId),
          ),
        );
      // Exactly ONE review row, from the first (legitimate, different-moderator) approve
      // — the self-approve attempt on the pending edit added none.
      expect(reviewRows).toHaveLength(1);
      expect(reviewRows[0]?.decision).toBe('approved');

      await closeDbClient(client);
    });

    /**
     * Opus review round 2 (2026-08-30), MINOR — the HTTP-level ordering case: a
     * self-authored item that is no longer `in_review` (already decided) must still
     * surface `403 SELF_MODERATION_FORBIDDEN`, not `409 ALREADY_DECIDED` — pinning at the
     * HTTP layer the same ordering the unit test
     * ("checked before ALREADY_DECIDED", `moderation.service.test.ts`) already proves at
     * the service layer, so a real request through the full stack (auth, validation,
     * `ApiExceptionFilter`) cannot silently reorder the two checks somewhere above
     * `decide()`.
     */
    it('content — self-approve on an ALREADY-DECIDED self-authored item is still 403 SELF_MODERATION_FORBIDDEN, not 409 ALREADY_DECIDED', async (context) => {
      if (!dockerAvailable) {
        return context.skip();
      }

      const contentId = await createSubmittedContentAsDual('Self-mod already-decided post');

      // Decided by a DIFFERENT moderator first — dual is the author regardless of role,
      // so dual could never legally decide this one either; this step only exists to
      // move the item off `in_review`.
      const firstDecisionRes = await request(app.getHttpServer())
        .post(`/v1/moderation/content/${contentId}/approve`)
        .set('Authorization', `Bearer ${moderatorToken}`)
        .send({});
      expect(firstDecisionRes.status).toBe(200);

      const selfApproveRes = await request(app.getHttpServer())
        .post(`/v1/moderation/content/${contentId}/approve`)
        .set('Authorization', `Bearer ${dualToken}`)
        .send({});
      expect(selfApproveRes.status).toBe(403);
      expect(apiErrorEnvelopeSchema.parse(selfApproveRes.body).error.code).toBe(
        ErrorCode.SELF_MODERATION_FORBIDDEN,
      );
    });

    it('test — self-approve and self-reject are both 403 SELF_MODERATION_FORBIDDEN, status unchanged, no review/notification/audit rows; a different moderator still succeeds', async (context) => {
      if (!dockerAvailable) {
        return context.skip();
      }
      const testId = await createSubmittedTestAsDual('Self-mod test');

      const approveRes = await request(app.getHttpServer())
        .post(`/v1/moderation/test/${testId}/approve`)
        .set('Authorization', `Bearer ${dualToken}`)
        .send({});
      expect(approveRes.status).toBe(403);
      expect(apiErrorEnvelopeSchema.parse(approveRes.body).error.code).toBe(
        ErrorCode.SELF_MODERATION_FORBIDDEN,
      );

      const rejectRes = await request(app.getHttpServer())
        .post(`/v1/moderation/test/${testId}/reject`)
        .set('Authorization', `Bearer ${dualToken}`)
        .send({ reason: 'Self-reject attempt reason text' });
      expect(rejectRes.status).toBe(403);
      expect(apiErrorEnvelopeSchema.parse(rejectRes.body).error.code).toBe(
        ErrorCode.SELF_MODERATION_FORBIDDEN,
      );

      const client = createDbClient(process.env['DATABASE_URL']!);
      const [testRow] = await client.db
        .select({ status: tests.status })
        .from(tests)
        .where(eq(tests.id, testId));
      expect(testRow?.status).toBe('in_review');

      const reviewRows = await client.db
        .select()
        .from(moderation_reviews)
        .where(
          and(eq(moderation_reviews.targetType, 'test'), eq(moderation_reviews.targetId, testId)),
        );
      expect(reviewRows).toHaveLength(0);

      const notifRows = await client.db
        .select()
        .from(notifications)
        .where(eq(notifications.userId, dualId));
      expect(
        notifRows.filter((row) => (row.payload as { targetId?: string })?.targetId === testId),
      ).toHaveLength(0);

      const auditRows = await client.db
        .select()
        .from(audit_log)
        .where(eq(audit_log.targetId, testId));
      expect(auditRows).toHaveLength(0);
      await closeDbClient(client);

      const otherModeratorRes = await request(app.getHttpServer())
        .post(`/v1/moderation/test/${testId}/approve`)
        .set('Authorization', `Bearer ${moderatorToken}`)
        .send({});
      expect(otherModeratorRes.status).toBe(200);
    });

    it('library_item — self-approve and self-reject are both 403 SELF_MODERATION_FORBIDDEN, status unchanged, no review/notification/audit rows; a different moderator still succeeds', async (context) => {
      if (!dockerAvailable) {
        return context.skip();
      }
      const libraryId = await createSubmittedLibraryItemAsDual('Self-mod library item');

      const approveRes = await request(app.getHttpServer())
        .post(`/v1/moderation/library_item/${libraryId}/approve`)
        .set('Authorization', `Bearer ${dualToken}`)
        .send({});
      expect(approveRes.status).toBe(403);
      expect(apiErrorEnvelopeSchema.parse(approveRes.body).error.code).toBe(
        ErrorCode.SELF_MODERATION_FORBIDDEN,
      );

      const rejectRes = await request(app.getHttpServer())
        .post(`/v1/moderation/library_item/${libraryId}/reject`)
        .set('Authorization', `Bearer ${dualToken}`)
        .send({ reason: 'Self-reject attempt reason text' });
      expect(rejectRes.status).toBe(403);
      expect(apiErrorEnvelopeSchema.parse(rejectRes.body).error.code).toBe(
        ErrorCode.SELF_MODERATION_FORBIDDEN,
      );

      const client = createDbClient(process.env['DATABASE_URL']!);
      const [libraryRow] = await client.db
        .select({ status: library_items.status })
        .from(library_items)
        .where(eq(library_items.id, libraryId));
      expect(libraryRow?.status).toBe('in_review');

      const reviewRows = await client.db
        .select()
        .from(moderation_reviews)
        .where(
          and(
            eq(moderation_reviews.targetType, 'library_item'),
            eq(moderation_reviews.targetId, libraryId),
          ),
        );
      expect(reviewRows).toHaveLength(0);

      const notifRows = await client.db
        .select()
        .from(notifications)
        .where(eq(notifications.userId, dualId));
      expect(
        notifRows.filter((row) => (row.payload as { targetId?: string })?.targetId === libraryId),
      ).toHaveLength(0);

      const auditRows = await client.db
        .select()
        .from(audit_log)
        .where(eq(audit_log.targetId, libraryId));
      expect(auditRows).toHaveLength(0);
      await closeDbClient(client);

      const otherModeratorRes = await request(app.getHttpServer())
        .post(`/v1/moderation/library_item/${libraryId}/approve`)
        .set('Authorization', `Bearer ${moderatorToken}`)
        .send({});
      expect(otherModeratorRes.status).toBe(200);
    });

    it('path — self-approve and self-reject are both 403 SELF_MODERATION_FORBIDDEN, status unchanged, no review/notification/audit rows; a different moderator still succeeds', async (context) => {
      if (!dockerAvailable) {
        return context.skip();
      }
      const pathId = await createInReviewPathAsDual('Self-mod path');

      const approveRes = await request(app.getHttpServer())
        .post(`/v1/moderation/path/${pathId}/approve`)
        .set('Authorization', `Bearer ${dualToken}`)
        .send({});
      expect(approveRes.status).toBe(403);
      expect(apiErrorEnvelopeSchema.parse(approveRes.body).error.code).toBe(
        ErrorCode.SELF_MODERATION_FORBIDDEN,
      );

      const rejectRes = await request(app.getHttpServer())
        .post(`/v1/moderation/path/${pathId}/reject`)
        .set('Authorization', `Bearer ${dualToken}`)
        .send({ reason: 'Self-reject attempt reason text' });
      expect(rejectRes.status).toBe(403);
      expect(apiErrorEnvelopeSchema.parse(rejectRes.body).error.code).toBe(
        ErrorCode.SELF_MODERATION_FORBIDDEN,
      );

      const client = createDbClient(process.env['DATABASE_URL']!);
      const [pathRow] = await client.db
        .select({ status: learning_paths.status })
        .from(learning_paths)
        .where(eq(learning_paths.id, pathId));
      expect(pathRow?.status).toBe('in_review');

      const reviewRows = await client.db
        .select()
        .from(moderation_reviews)
        .where(
          and(eq(moderation_reviews.targetType, 'path'), eq(moderation_reviews.targetId, pathId)),
        );
      expect(reviewRows).toHaveLength(0);

      const notifRows = await client.db
        .select()
        .from(notifications)
        .where(eq(notifications.userId, dualId));
      expect(
        notifRows.filter((row) => (row.payload as { targetId?: string })?.targetId === pathId),
      ).toHaveLength(0);

      const auditRows = await client.db
        .select()
        .from(audit_log)
        .where(eq(audit_log.targetId, pathId));
      expect(auditRows).toHaveLength(0);
      await closeDbClient(client);

      const otherModeratorRes = await request(app.getHttpServer())
        .post(`/v1/moderation/path/${pathId}/approve`)
        .set('Authorization', `Bearer ${moderatorToken}`)
        .send({});
      expect(otherModeratorRes.status).toBe(200);
    });

    /**
     * Direct-route delegation — `PATCH /library/{id} { status: 'published' }` calls
     * `ModerationService#approve` internally (`LibraryService#patchItem`, "direct publish
     * routes DELEGATE"), so the same self-moderation check must fire through this surface
     * too, not just the four `/moderation/{targetType}/{id}/approve`\|`reject` routes.
     * `{ status: 'published' }` ALONE (no other body field) triggers NO separate
     * field/translation write before the delegate call (`patch` stays `{}` —
     * `LibraryService#patchItem`'s own `!isModerationDecision` guard on `patch.status`),
     * so a clean 403 here proves the ban fires before any write FOR THIS STATUS-ONLY
     * BODY — it does not generalise to a body that also edits another field; see the
     * dedicated field+status test below for what actually happens then (a field edit
     * commits, the decision is still refused).
     */
    it('direct route — PATCH /library/{id} status=published by the item’s own submitter (also a moderator) is 403 SELF_MODERATION_FORBIDDEN, status unchanged', async (context) => {
      if (!dockerAvailable) {
        return context.skip();
      }
      const libraryId = await createSubmittedLibraryItemAsDual(
        'Self-mod direct-route library item',
      );

      const patchRes = await request(app.getHttpServer())
        .patch(`/v1/library/${libraryId}`)
        .set('Authorization', `Bearer ${dualToken}`)
        .send({ status: 'published' });
      expect(patchRes.status).toBe(403);
      expect(apiErrorEnvelopeSchema.parse(patchRes.body).error.code).toBe(
        ErrorCode.SELF_MODERATION_FORBIDDEN,
      );

      const client = createDbClient(process.env['DATABASE_URL']!);
      const [libraryRow] = await client.db
        .select({ status: library_items.status })
        .from(library_items)
        .where(eq(library_items.id, libraryId));
      expect(libraryRow?.status).toBe('in_review');

      const reviewRows = await client.db
        .select()
        .from(moderation_reviews)
        .where(
          and(
            eq(moderation_reviews.targetType, 'library_item'),
            eq(moderation_reviews.targetId, libraryId),
          ),
        );
      expect(reviewRows).toHaveLength(0);
      await closeDbClient(client);
    });

    /**
     * Direct-route delegation, `path` side — `PATCH /paths/{id} { status: 'published' }`
     * on an `in_review` path calls `ModerationService#approve` internally
     * (`PathsService#patchPath`'s `isModerationApprove` branch). Same status-only-body
     * property as the library test above: no other body field means `patch` stays `{}`
     * (`body.categoryId`/`coverMediaId`/`accessLevel` all `undefined`, and the
     * `body.status !== undefined && !isModerationApprove` branch that would otherwise set
     * `patch.status` is skipped because `isModerationApprove` is true here) — no write
     * commits before the delegate call, so a clean 403 proves the ban fires on this fifth
     * surface too, for this body shape.
     */
    it('direct route — PATCH /paths/{id} status=published by the path’s own author (also a moderator) is 403 SELF_MODERATION_FORBIDDEN, status unchanged, no review/notification/audit rows', async (context) => {
      if (!dockerAvailable) {
        return context.skip();
      }
      const pathId = await createInReviewPathAsDual('Self-mod direct-route path');

      const patchRes = await request(app.getHttpServer())
        .patch(`/v1/paths/${pathId}`)
        .set('Authorization', `Bearer ${dualToken}`)
        .send({ status: 'published' });
      expect(patchRes.status).toBe(403);
      expect(apiErrorEnvelopeSchema.parse(patchRes.body).error.code).toBe(
        ErrorCode.SELF_MODERATION_FORBIDDEN,
      );

      const client = createDbClient(process.env['DATABASE_URL']!);
      const [pathRow] = await client.db
        .select({ status: learning_paths.status })
        .from(learning_paths)
        .where(eq(learning_paths.id, pathId));
      expect(pathRow?.status).toBe('in_review');

      const reviewRows = await client.db
        .select()
        .from(moderation_reviews)
        .where(
          and(eq(moderation_reviews.targetType, 'path'), eq(moderation_reviews.targetId, pathId)),
        );
      expect(reviewRows).toHaveLength(0);

      const notifRows = await client.db
        .select()
        .from(notifications)
        .where(eq(notifications.userId, dualId));
      expect(
        notifRows.filter((row) => (row.payload as { targetId?: string })?.targetId === pathId),
      ).toHaveLength(0);

      const auditRows = await client.db
        .select()
        .from(audit_log)
        .where(eq(audit_log.targetId, pathId));
      expect(auditRows).toHaveLength(0);
      await closeDbClient(client);
    });

    /**
     * The residual, pinned honestly (Sonnet review, 2026-08-30 — the earlier status-only
     * test's comment overgeneralised: "fires before ANY write" only held for a body with
     * no OTHER field). `LibraryService#patchItem` runs its own field/translation write
     * BEFORE calling into `decide()` — unchanged by this task, same "the write that can
     * fail runs before the step that cannot be undone" ordering `patchItem`'s own comment
     * already documents. So a self-moderating moderator PATCHing `{ status: 'published',
     * sourceName: '...' }` on their own item gets the field edit COMMITTED even though the
     * decision itself is refused. This is the pre-existing moderator-PATCH bypass, out of
     * this ruling's scope to close — this test exists so that scope boundary is asserted,
     * not just described in a comment.
     *
     * EXIT CONDITION — when a future task closes this residual (also gating an ordinary
     * field edit on a moderator's own submission, per `05-API.md`'s own "follow-up, out
     * of this ruling's scope" note), this test's assertion at
     * `expect(libraryRow?.sourceName).toBe(...)` must INVERT to assert the field edit did
     * NOT commit (or this test is deleted outright if the fixed behaviour is already
     * covered elsewhere) — leaving it as `toBe('Residual field edit committed')` after
     * that fix would silently start pinning a regression back in, not the fix.
     */
    it('direct route — PATCH /library/{id} status=published PLUS a field edit: the field edit commits even though the decision is refused (residual, out of scope)', async (context) => {
      if (!dockerAvailable) {
        return context.skip();
      }
      const libraryId = await createSubmittedLibraryItemAsDual(
        'Self-mod residual field-edit library item',
      );

      const patchRes = await request(app.getHttpServer())
        .patch(`/v1/library/${libraryId}`)
        .set('Authorization', `Bearer ${dualToken}`)
        .send({ status: 'published', sourceName: 'Residual field edit committed' });
      expect(patchRes.status).toBe(403);
      expect(apiErrorEnvelopeSchema.parse(patchRes.body).error.code).toBe(
        ErrorCode.SELF_MODERATION_FORBIDDEN,
      );

      const client = createDbClient(process.env['DATABASE_URL']!);
      const [libraryRow] = await client.db
        .select({ status: library_items.status, sourceName: library_items.sourceName })
        .from(library_items)
        .where(eq(library_items.id, libraryId));
      // The decision never landed — status is untouched.
      expect(libraryRow?.status).toBe('in_review');
      // But the field edit DID land — this is the residual, pinned as-is, not fixed here.
      expect(libraryRow?.sourceName).toBe('Residual field edit committed');

      const reviewRows = await client.db
        .select()
        .from(moderation_reviews)
        .where(
          and(
            eq(moderation_reviews.targetType, 'library_item'),
            eq(moderation_reviews.targetId, libraryId),
          ),
        );
      expect(reviewRows).toHaveLength(0);
      await closeDbClient(client);
    });

    /**
     * Owner ruling, 2026-08-30 — the laundering hole itself, exercised end-to-end through
     * this describe block's actual dual-role fixture, over the real HTTP route. Before
     * `isLegalDirectStatusTransition` (`library.service.ts`), a self-authoring moderator
     * could route around `SELF_MODERATION_FORBIDDEN` in two `PATCH` calls:
     * `{ status: 'archived' }` from `in_review` (skipped `decide()` entirely — no
     * transition check existed at all), then `{ status: 'published' }` from `archived` (a
     * LEGAL direct write even after the fix, since `archived --> published` is a real
     * diagram edge `decide()` never owned) — ending with their own item published, no
     * `moderation_reviews` row ever written. `library.service.test.ts`'s own unit
     * coverage proves the whitelist blocks the first step in isolation; this test proves
     * the same thing end-to-end, on an item this dual-role user actually authored.
     */
    it('direct route — the exact two-step laundering attempt (in_review -> archived -> published) is blocked at its first PATCH', async (context) => {
      if (!dockerAvailable) {
        return context.skip();
      }
      const libraryId = await createSubmittedLibraryItemAsDual('Self-mod laundering attempt item');

      const firstPatchRes = await request(app.getHttpServer())
        .patch(`/v1/library/${libraryId}`)
        .set('Authorization', `Bearer ${dualToken}`)
        .send({ status: 'archived' });
      expect(firstPatchRes.status).toBe(400);
      expect(apiErrorEnvelopeSchema.parse(firstPatchRes.body).error.code).toBe(
        ErrorCode.VALIDATION_FAILED,
      );

      const client = createDbClient(process.env['DATABASE_URL']!);
      const [libraryRow] = await client.db
        .select({ status: library_items.status })
        .from(library_items)
        .where(eq(library_items.id, libraryId));
      // The first step never landed — status is still `in_review`, so the second PATCH
      // (`{ status: 'published' }` from `archived`) is not even reachable: there is no
      // `archived` row to attempt it from. (Had the first step somehow landed, the
      // second would ALSO be blocked — `in_review --> published` is `decide()`'s own
      // pair, and dual is still the author — but that is a different guard, exercised by
      // the tests above, not this one.)
      expect(libraryRow?.status).toBe('in_review');

      const reviewRows = await client.db
        .select()
        .from(moderation_reviews)
        .where(
          and(
            eq(moderation_reviews.targetType, 'library_item'),
            eq(moderation_reviews.targetId, libraryId),
          ),
        );
      expect(reviewRows).toHaveLength(0);
      await closeDbClient(client);
    });
  });
});
