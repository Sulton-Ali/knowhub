import path from 'node:path';

import ExcelJS from 'exceljs';
import { getQueueToken } from '@nestjs/bullmq';
import { type INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { and, eq } from 'drizzle-orm';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
  ErrorCode,
  apiErrorEnvelopeSchema,
  moderationReviewSchema,
  questionAuthoringResponseSchema,
  questionBankImportReportSchema,
  QUESTION_IMPORT_TEMPLATE_COLUMNS,
  testAuthoringItemSchema,
} from '@knowhub/contracts';

import { AppModule } from '../app.module';
import { AssessmentAttemptSafeRepository } from '../assessment/assessment-attempt-safe.repository';
import { BETTER_AUTH } from '../auth/auth.constants';
import type { KnowHubAuth } from '../auth/create-better-auth';
import { AppConfigModule } from '../config/app-config.module';
import { validEnvFixture } from '../config/env.schema';
import { closeDbClient, createDbClient } from '../db/client';
import { seedDatabase } from '../db/seed';
import { short_answer_keys } from '../db/schema/assessment.schema';
import { audit_log, teacher_profiles, user_roles } from '../db/schema/identity.schema';
import { moderation_reviews } from '../db/schema/moderation.schema';
import { notifications } from '../db/schema/notifications.schema';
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

function choiceOptions(correctIndex: 0 | 1) {
  return [
    {
      sortOrder: 0,
      isCorrect: correctIndex === 0,
      translations: [
        { locale: 'uz', text: 'Variant A' },
        { locale: 'en', text: 'Option A' },
      ],
    },
    {
      sortOrder: 1,
      isCorrect: correctIndex === 1,
      translations: [
        { locale: 'uz', text: 'Variant B' },
        { locale: 'en', text: 'Option B' },
      ],
    },
  ];
}

describe('Assessment authoring HTTP (Testcontainers)', () => {
  let infra: StartedInfraTestContainers | undefined;
  let dockerAvailable = false;
  let app: INestApplication;
  let auth: KnowHubAuth;
  let assessmentAttemptSafeRepository: AssessmentAttemptSafeRepository;
  let teacherToken: string;
  let otherTeacherToken: string;
  let moderatorToken: string;
  let moderatorId: string;
  let teacherId: string;
  let categoryId: string;
  let bankId: string;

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
        add: async () => undefined,
        getJob: async () => undefined,
      })
      .compile();

    app = moduleRef.createNestApplication();
    app.useGlobalFilters(new ApiExceptionFilter());
    app.setGlobalPrefix('v1', { exclude: [...routesOutsideV1Prefix] });
    await app.init();

    auth = moduleRef.get(BETTER_AUTH);
    assessmentAttemptSafeRepository = moduleRef.get(AssessmentAttemptSafeRepository);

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

    teacherToken = await signUpVerifiedTeacher(
      'assessment-teacher@example.com',
      'Assessment Teacher',
    );
    const teacherSession = await auth.api.getSession({
      headers: new Headers({ authorization: `Bearer ${teacherToken}` }),
    });
    teacherId = teacherSession!.user!.id;
    otherTeacherToken = await signUpVerifiedTeacher(
      'assessment-other@example.com',
      'Other Assessment Teacher',
    );

    await auth.api.signUpEmail({
      body: {
        name: 'Assessment Mod',
        email: 'assessment-mod@example.com',
        password: 'ValidPass123!',
      } as never,
      headers: new Headers(),
    });
    const modSignIn = await auth.api.signInEmail({
      body: { email: 'assessment-mod@example.com', password: 'ValidPass123!' },
      headers: new Headers(),
    });
    moderatorToken = modSignIn.token;
    const modSession = await auth.api.getSession({
      headers: new Headers({ authorization: `Bearer ${moderatorToken}` }),
    });
    const modUserId = modSession!.user!.id;
    moderatorId = modUserId;
    const modDb = createDbClient(process.env['DATABASE_URL']!);
    await modDb.db.insert(user_roles).values({ userId: modUserId, role: 'moderator' });
    await closeDbClient(modDb);

    const bankRes = await request(app.getHttpServer())
      .post('/v1/question-banks')
      .set('Authorization', `Bearer ${teacherToken}`)
      .send({ categoryId, name: 'Phase 4 T3 bank' });
    expect(bankRes.status).toBe(201);
    bankId = bankRes.body.id as string;
  }, 180_000);

  afterAll(async () => {
    await app?.close();
    await infra?.stop();
  });

  it('returns NOT_OWNER when a non-owner creates a question in the bank', async (context) => {
    if (!dockerAvailable) {
      context.skip();
    }

    const res = await request(app.getHttpServer())
      .post(`/v1/question-banks/${bankId}/questions`)
      .set('Authorization', `Bearer ${otherTeacherToken}`)
      .send({
        type: 'single_choice',
        translations: [{ locale: 'uz', prompt: 'Forbidden?' }],
        options: choiceOptions(0),
      });

    expect(res.status).toBe(403);
    const envelope = apiErrorEnvelopeSchema.safeParse(res.body);
    expect(envelope.success).toBe(true);
    expect(envelope.data?.error.code).toBe(ErrorCode.NOT_OWNER);
  });

  it('returns NOT_OWNER when a non-owner patches or deletes a question', async (context) => {
    if (!dockerAvailable) {
      context.skip();
    }

    const owned = await request(app.getHttpServer())
      .post(`/v1/question-banks/${bankId}/questions`)
      .set('Authorization', `Bearer ${teacherToken}`)
      .send({
        type: 'single_choice',
        translations: [{ locale: 'uz', prompt: 'Owned?' }],
        options: choiceOptions(0),
      });
    expect(owned.status).toBe(201);
    const questionId = owned.body.id as string;

    const patchRes = await request(app.getHttpServer())
      .patch(`/v1/questions/${questionId}`)
      .set('Authorization', `Bearer ${otherTeacherToken}`)
      .send({ points: 5 });
    expect(patchRes.status).toBe(403);
    expect(apiErrorEnvelopeSchema.safeParse(patchRes.body).data?.error.code).toBe(
      ErrorCode.NOT_OWNER,
    );

    const deleteRes = await request(app.getHttpServer())
      .delete(`/v1/questions/${questionId}`)
      .set('Authorization', `Bearer ${otherTeacherToken}`);
    expect(deleteRes.status).toBe(403);
    expect(apiErrorEnvelopeSchema.safeParse(deleteRes.body).data?.error.code).toBe(
      ErrorCode.NOT_OWNER,
    );
  });

  it('rejects undersized option replace on PATCH', async (context) => {
    if (!dockerAvailable) {
      context.skip();
    }

    const created = await request(app.getHttpServer())
      .post(`/v1/question-banks/${bankId}/questions`)
      .set('Authorization', `Bearer ${teacherToken}`)
      .send({
        type: 'single_choice',
        translations: [{ locale: 'uz', prompt: 'Two opts?' }],
        options: choiceOptions(0),
      });
    expect(created.status).toBe(201);

    const patchRes = await request(app.getHttpServer())
      .patch(`/v1/questions/${created.body.id}`)
      .set('Authorization', `Bearer ${teacherToken}`)
      .send({
        options: [
          {
            sortOrder: 0,
            isCorrect: true,
            translations: [{ locale: 'uz', text: 'Only one' }],
          },
        ],
      });
    expect(patchRes.status).toBe(400);
    const envelope = apiErrorEnvelopeSchema.safeParse(patchRes.body);
    expect(envelope.success).toBe(true);
    expect(envelope.data?.error.code).toBe(ErrorCode.VALIDATION_FAILED);
  });

  it('owner CRUD covers all four question types', async (context) => {
    if (!dockerAvailable) {
      context.skip();
    }

    const createdIds: string[] = [];

    const single = await request(app.getHttpServer())
      .post(`/v1/question-banks/${bankId}/questions`)
      .set('Authorization', `Bearer ${teacherToken}`)
      .send({
        type: 'single_choice',
        difficulty: 'easy',
        points: 2,
        translations: [
          { locale: 'uz', prompt: 'Single?', explanation: 'Because one' },
          { locale: 'en', prompt: 'Single EN?' },
        ],
        options: choiceOptions(0),
      });
    expect(single.status).toBe(201);
    const singleParsed = questionAuthoringResponseSchema.safeParse(single.body);
    expect(singleParsed.success).toBe(true);
    expect(singleParsed.data?.options.some((opt) => opt.isCorrect)).toBe(true);
    createdIds.push(single.body.id as string);

    const multi = await request(app.getHttpServer())
      .post(`/v1/question-banks/${bankId}/questions`)
      .set('Authorization', `Bearer ${teacherToken}`)
      .send({
        type: 'multi_choice',
        translations: [{ locale: 'uz', prompt: 'Multi?' }],
        options: [
          {
            sortOrder: 0,
            isCorrect: true,
            translations: [{ locale: 'uz', text: 'One' }],
          },
          {
            sortOrder: 1,
            isCorrect: true,
            translations: [{ locale: 'uz', text: 'Two' }],
          },
          {
            sortOrder: 2,
            isCorrect: false,
            translations: [{ locale: 'uz', text: 'Three' }],
          },
        ],
      });
    expect(multi.status).toBe(201);
    createdIds.push(multi.body.id as string);

    const tf = await request(app.getHttpServer())
      .post(`/v1/question-banks/${bankId}/questions`)
      .set('Authorization', `Bearer ${teacherToken}`)
      .send({
        type: 'true_false',
        translations: [{ locale: 'uz', prompt: 'True?' }],
        options: [
          {
            sortOrder: 0,
            isCorrect: true,
            translations: [{ locale: 'uz', text: 'True' }],
          },
          {
            sortOrder: 1,
            isCorrect: false,
            translations: [{ locale: 'uz', text: 'False' }],
          },
        ],
      });
    expect(tf.status).toBe(201);
    createdIds.push(tf.body.id as string);

    const shortKey = '  ParIs  ';
    const short = await request(app.getHttpServer())
      .post(`/v1/question-banks/${bankId}/questions`)
      .set('Authorization', `Bearer ${teacherToken}`)
      .send({
        type: 'short_answer',
        translations: [{ locale: 'uz', prompt: 'Capital?' }],
        shortAnswerKeys: [{ matchMode: 'exact', key: shortKey }],
      });
    expect(short.status).toBe(201);
    const shortId = short.body.id as string;
    createdIds.push(shortId);
    expect(short.body.shortAnswerKeys[0]?.key).toBe(shortKey);

    const db = createDbClient(process.env['DATABASE_URL']!);
    const [storedKey] = await db.db
      .select({
        answerNorm: short_answer_keys.answerNorm,
        answerText: short_answer_keys.answerText,
      })
      .from(short_answer_keys)
      .where(eq(short_answer_keys.questionId, shortId))
      .limit(1);
    await closeDbClient(db);
    // THE POINT (T19): answer_norm stays the lowercased, unaccented marking key; answer_text
    // is trimmed but keeps the author's original case — "  ParIs  " in, "ParIs" out.
    expect(storedKey?.answerNorm).toBe('paris');
    expect(storedKey?.answerText).toBe('ParIs');

    const patchedShortKey = '  LoNdOn  ';
    const patchShortKeys = await request(app.getHttpServer())
      .patch(`/v1/questions/${shortId}`)
      .set('Authorization', `Bearer ${teacherToken}`)
      .send({
        shortAnswerKeys: [{ matchMode: 'contains', key: patchedShortKey }],
      });
    expect(patchShortKeys.status).toBe(200);
    const patchShortParsed = questionAuthoringResponseSchema.safeParse(patchShortKeys.body);
    expect(patchShortParsed.success).toBe(true);
    expect(patchShortKeys.body.shortAnswerKeys[0]?.key).toBe(patchedShortKey);
    expect(patchShortKeys.body.shortAnswerKeys[0]?.matchMode).toBe('contains');

    const dbAfterPatch = createDbClient(process.env['DATABASE_URL']!);
    const [storedAfterPatch] = await dbAfterPatch.db
      .select({
        answerNorm: short_answer_keys.answerNorm,
        answerText: short_answer_keys.answerText,
      })
      .from(short_answer_keys)
      .where(eq(short_answer_keys.questionId, shortId))
      .limit(1);
    await closeDbClient(dbAfterPatch);
    expect(storedAfterPatch?.answerNorm).toBe('london');
    expect(storedAfterPatch?.answerText).toBe('LoNdOn');

    const replaceOptions = await request(app.getHttpServer())
      .patch(`/v1/questions/${single.body.id}`)
      .set('Authorization', `Bearer ${teacherToken}`)
      .send({ options: choiceOptions(1) });
    expect(replaceOptions.status).toBe(200);
    expect(
      replaceOptions.body.options.find((opt: { isCorrect: boolean }) => opt.isCorrect)?.sortOrder,
    ).toBe(1);

    const list = await request(app.getHttpServer())
      .get(`/v1/question-banks/${bankId}/questions`)
      .set('Authorization', `Bearer ${teacherToken}`);
    expect(list.status).toBe(200);
    expect(list.body.data.length).toBeGreaterThanOrEqual(4);
    for (const item of list.body.data) {
      expect(item.options).toBeUndefined();
      expect(item.shortAnswerKeys).toBeUndefined();
    }

    const patched = await request(app.getHttpServer())
      .patch(`/v1/questions/${single.body.id}`)
      .set('Authorization', `Bearer ${teacherToken}`)
      .send({ points: 3, isActive: false });
    expect(patched.status).toBe(200);
    expect(patched.body.points).toBe(3);
    expect(patched.body.isActive).toBe(false);

    // Exact key-set match, not `not.toHaveProperty` — the latter only rules out the named
    // properties (and `not.toHaveProperty('shortAnswerKeys')` is tautological: nothing
    // here ever computes that key). `Object.keys(...).sort()` catches any unexpected key on
    // the object it is applied to, but that is not uniformly load-bearing against a widened
    // SQL projection in assessment-attempt-safe.repository.ts — the higher-blast-radius
    // file, read by T4 at every attempt start. The top-level question object there is
    // `{...row, ...}`, a spread: genuinely load-bearing, the same pattern as
    // attempts.repository.ts's options row. `translations`, `options` and each option's
    // `translations` are each rebuilt from an explicit literal instead — defence by
    // construction, not sensitive to a widened `questionOptionRows`/`translationRows`
    // select there. Concretely: widening `question_options`'s projection would pull
    // `isCorrect` into that method's memory, but the literal at its option-mapping step
    // never copies it across, so it would never reach `question.options[].isCorrect` here —
    // the assertion below stays green either way, and the grep guard is the backstop for
    // that specific select instead.
    const attemptSafeQuestionKeys = [
      'id',
      'bankId',
      'authorId',
      'type',
      'difficulty',
      'points',
      'isActive',
      'timesAnswered',
      'timesCorrect',
      'createdAt',
      'translations',
      'options',
    ].sort();
    const attemptSafeTranslationKeys = ['questionId', 'locale', 'prompt'].sort();
    const attemptSafeOptionKeys = ['id', 'questionId', 'sortOrder', 'translations'].sort();
    const attemptSafeOptionTranslationKeys = ['optionId', 'locale', 'text'].sort();

    const attemptSafe =
      await assessmentAttemptSafeRepository.findQuestionsForAttemptByIds(createdIds);
    expect(attemptSafe.length).toBe(4);
    for (const question of attemptSafe) {
      expect(Object.keys(question).sort()).toEqual(attemptSafeQuestionKeys);
      for (const translation of question.translations) {
        expect(Object.keys(translation).sort()).toEqual(attemptSafeTranslationKeys);
      }
      for (const opt of question.options) {
        expect(Object.keys(opt).sort()).toEqual(attemptSafeOptionKeys);
        for (const optTranslation of opt.translations) {
          expect(Object.keys(optTranslation).sort()).toEqual(attemptSafeOptionTranslationKeys);
        }
      }
    }

    const del = await request(app.getHttpServer())
      .delete(`/v1/questions/${multi.body.id}`)
      .set('Authorization', `Bearer ${teacherToken}`);
    expect(del.status).toBe(204);
  });

  it('short-answer key: answer_norm still folds accents and case (T19 acceptance #3); answer_text keeps them', async (context) => {
    if (!dockerAvailable) {
      context.skip();
      return;
    }

    // THE POINT: adding answer_text (T19) does not change marking. answer_norm still
    // lowercases and strips diacritics — a student answering "cafe" or "CAFE" must still
    // match "Café" — and that comparison only ever runs against answer_norm, never
    // answer_text.
    const created = await request(app.getHttpServer())
      .post(`/v1/question-banks/${bankId}/questions`)
      .set('Authorization', `Bearer ${teacherToken}`)
      .send({
        type: 'short_answer',
        translations: [{ locale: 'uz', prompt: 'Capital of France, accented?' }],
        shortAnswerKeys: [{ matchMode: 'exact', key: 'Café' }],
      });
    expect(created.status).toBe(201);
    const questionId = created.body.id as string;

    const db = createDbClient(process.env['DATABASE_URL']!);
    const [stored] = await db.db
      .select({
        answerNorm: short_answer_keys.answerNorm,
        answerText: short_answer_keys.answerText,
      })
      .from(short_answer_keys)
      .where(eq(short_answer_keys.questionId, questionId))
      .limit(1);
    await closeDbClient(db);
    expect(stored?.answerNorm).toBe('cafe');
    expect(stored?.answerText).toBe('Café');
  });

  async function createBankQuestion(prompt: string): Promise<string> {
    const res = await request(app.getHttpServer())
      .post(`/v1/question-banks/${bankId}/questions`)
      .set('Authorization', `Bearer ${teacherToken}`)
      .send({
        type: 'single_choice',
        translations: [{ locale: 'uz', prompt }],
        options: choiceOptions(0),
      });
    expect(res.status).toBe(201);
    return res.body.id as string;
  }

  async function createDraftTest(questionCount: number) {
    return request(app.getHttpServer())
      .post('/v1/tests')
      .set('Authorization', `Bearer ${teacherToken}`)
      .send({
        categoryId,
        originalLocale: 'uz',
        questionCount,
        timeLimitSeconds: 1800,
        passScorePercent: 70,
        translations: [{ locale: 'uz', title: 'Pool test', slug: `test-${Date.now()}` }],
      });
  }

  it('returns POOL_TOO_SMALL when submit with pool smaller than questionCount', async (context) => {
    if (!dockerAvailable) {
      context.skip();
    }

    const createRes = await createDraftTest(20);
    expect(createRes.status).toBe(201);
    const testId = createRes.body.id as string;

    const q1 = await createBankQuestion('Pool q1');
    await request(app.getHttpServer())
      .put(`/v1/tests/${testId}/questions`)
      .set('Authorization', `Bearer ${teacherToken}`)
      .send({ questionIds: [q1] });

    const submitRes = await request(app.getHttpServer())
      .post(`/v1/tests/${testId}/submit`)
      .set('Authorization', `Bearer ${teacherToken}`);

    expect(submitRes.status).toBe(422);
    expect(apiErrorEnvelopeSchema.parse(submitRes.body).error.code).toBe(ErrorCode.POOL_TOO_SMALL);
  });

  it('returns MISSING_TRANSLATION when submit without original locale translation', async (context) => {
    if (!dockerAvailable) {
      context.skip();
    }

    const createRes = await request(app.getHttpServer())
      .post('/v1/tests')
      .set('Authorization', `Bearer ${teacherToken}`)
      .send({
        categoryId,
        originalLocale: 'uz',
        questionCount: 1,
        translations: [{ locale: 'en', title: 'English only', slug: `en-only-${Date.now()}` }],
      });
    expect(createRes.status).toBe(201);
    const testId = createRes.body.id as string;

    const q1 = await createBankQuestion('Lonely q');
    await request(app.getHttpServer())
      .put(`/v1/tests/${testId}/questions`)
      .set('Authorization', `Bearer ${teacherToken}`)
      .send({ questionIds: [q1] });

    const submitRes = await request(app.getHttpServer())
      .post(`/v1/tests/${testId}/submit`)
      .set('Authorization', `Bearer ${teacherToken}`);

    expect(submitRes.status).toBe(422);
    expect(apiErrorEnvelopeSchema.parse(submitRes.body).error.code).toBe(
      ErrorCode.MISSING_TRANSLATION,
    );
  });

  /**
   * `POST /tests/{id}/publish` is an alias of `POST /moderation/test/{id}/approve` (owner
   * ruling, 2026-08-29 — "direct publish routes DELEGATE"): asserts all three side
   * effects the moderation decide flow writes, not just the `in_review` → `published`
   * transition — a `moderation_reviews` row, a `content.approved` notification, and an
   * audit-log row.
   */
  it('draft → submit → publish when pool and translations are valid, and publish writes review+notification+audit', async (context) => {
    if (!dockerAvailable) {
      context.skip();
    }

    const createRes = await createDraftTest(20);
    expect(createRes.status).toBe(201);
    const testId = createRes.body.id as string;

    const questionIds: string[] = [];
    for (let i = 0; i < 20; i += 1) {
      questionIds.push(await createBankQuestion(`Valid pool ${i}`));
    }

    const poolRes = await request(app.getHttpServer())
      .put(`/v1/tests/${testId}/questions`)
      .set('Authorization', `Bearer ${teacherToken}`)
      .send({ questionIds });
    expect(poolRes.status).toBe(200);
    expect(poolRes.body.pool).toHaveLength(20);

    const submitRes = await request(app.getHttpServer())
      .post(`/v1/tests/${testId}/submit`)
      .set('Authorization', `Bearer ${teacherToken}`);
    expect(submitRes.status).toBe(200);
    expect(submitRes.body.status).toBe('in_review');

    const publishRes = await request(app.getHttpServer())
      .post(`/v1/tests/${testId}/publish`)
      .set('Authorization', `Bearer ${moderatorToken}`);
    expect(publishRes.status).toBe(200);
    const review = moderationReviewSchema.parse(publishRes.body);
    expect(review.decision).toBe('approved');
    expect(review.targetType).toBe('test');
    expect(review.targetId).toBe(testId);

    const listRes = await request(app.getHttpServer())
      .get('/v1/tests')
      .set('Authorization', `Bearer ${teacherToken}`);
    const publishedTest = testAuthoringItemSchema.parse(
      listRes.body.data.find((item: { id: string }) => item.id === testId),
    );
    expect(publishedTest.status).toBe('published');
    expect(publishedTest.publishedAt).toBeTruthy();

    const db = createDbClient(process.env['DATABASE_URL']!);

    const reviewRows = await db.db
      .select()
      .from(moderation_reviews)
      .where(
        and(eq(moderation_reviews.targetType, 'test'), eq(moderation_reviews.targetId, testId)),
      );
    expect(reviewRows).toHaveLength(1);
    expect(reviewRows[0]?.decision).toBe('approved');

    const notifRows = await db.db
      .select()
      .from(notifications)
      .where(eq(notifications.userId, teacherId));
    const approveNotif = notifRows.find(
      (row) =>
        row.type === 'content.approved' &&
        (row.payload as { targetId?: string }).targetId === testId,
    );
    expect(approveNotif).toBeDefined();

    const auditRows = await db.db
      .select()
      .from(audit_log)
      .where(and(eq(audit_log.action, 'moderation.approve'), eq(audit_log.targetId, testId)));
    expect(auditRows).toHaveLength(1);
    expect(auditRows[0]?.actorId).toBe(moderatorId);

    await closeDbClient(db);
  });

  /**
   * CRITICAL fix (2026-08-29): `rejected` is not terminal for tests either —
   * `rejected --> draft: teacher edits` (`03-ARCHITECTURE.md` § 2) applies to every type
   * this branch can reject, tests included. Exercises the full loop end to end:
   * reject → teacher edits (patch) → status back to `draft` → resubmit → re-decidable
   * (approve again). Mutation-proof: pins the exact status string at each step, so
   * deleting the `status: existing.status === 'rejected' ? 'draft' : undefined` line in
   * `AssessmentService#patchTest` — the mutation that would leave the test stuck
   * `rejected` — fails this test at the `patchRes.body.status` assertion.
   */
  it('rejected → teacher edits → draft → resubmit → re-decidable (the full loop)', async (context) => {
    if (!dockerAvailable) {
      context.skip();
    }

    const createRes = await createDraftTest(1);
    const testId = createRes.body.id as string;
    const q1 = await createBankQuestion('Reopen loop q1');
    await request(app.getHttpServer())
      .put(`/v1/tests/${testId}/questions`)
      .set('Authorization', `Bearer ${teacherToken}`)
      .send({ questionIds: [q1] });

    const submitRes = await request(app.getHttpServer())
      .post(`/v1/tests/${testId}/submit`)
      .set('Authorization', `Bearer ${teacherToken}`);
    expect(submitRes.status).toBe(200);

    const rejectRes = await request(app.getHttpServer())
      .post(`/v1/moderation/test/${testId}/reject`)
      .set('Authorization', `Bearer ${moderatorToken}`)
      .send({ reason: 'Question pool needs review' });
    expect(rejectRes.status).toBe(200);
    expect(rejectRes.body.decision).toBe('rejected');

    // A patch on a `rejected` test is accepted (was `NOT_EDITABLE` before this fix) and
    // reopens it to `draft` in the same write.
    const patchRes = await request(app.getHttpServer())
      .patch(`/v1/tests/${testId}`)
      .set('Authorization', `Bearer ${teacherToken}`)
      .send({ timeLimitSeconds: 2400 });
    expect(patchRes.status).toBe(200);
    expect(patchRes.body.status).toBe('draft');
    expect(patchRes.body.timeLimitSeconds).toBe(2400);

    const resubmitRes = await request(app.getHttpServer())
      .post(`/v1/tests/${testId}/submit`)
      .set('Authorization', `Bearer ${teacherToken}`);
    expect(resubmitRes.status).toBe(200);
    expect(resubmitRes.body.status).toBe('in_review');

    const approveRes = await request(app.getHttpServer())
      .post(`/v1/moderation/test/${testId}/approve`)
      .set('Authorization', `Bearer ${moderatorToken}`)
      .send({});
    expect(approveRes.status).toBe(200);
    expect(approveRes.body.decision).toBe('approved');

    const db = createDbClient(process.env['DATABASE_URL']!);
    const reviewRows = await db.db
      .select()
      .from(moderation_reviews)
      .where(
        and(eq(moderation_reviews.targetType, 'test'), eq(moderation_reviews.targetId, testId)),
      );
    // Exactly two decisions ever recorded for this test: the reject, then the approve —
    // never a third from some stray extra reopen-write.
    expect(reviewRows).toHaveLength(2);
    await closeDbClient(db);
  });

  /**
   * MINOR-7-equivalent for tests: `replaceTestPool` also reopens a `rejected` test —
   * exercised separately from `patchTest` above since it is a different write path
   * (`test_questions`, not `tests`).
   */
  it('replaceTestPool also reopens a rejected test to draft', async (context) => {
    if (!dockerAvailable) {
      context.skip();
    }

    const createRes = await createDraftTest(1);
    const testId = createRes.body.id as string;
    const q1 = await createBankQuestion('Reopen-via-pool q1');
    await request(app.getHttpServer())
      .put(`/v1/tests/${testId}/questions`)
      .set('Authorization', `Bearer ${teacherToken}`)
      .send({ questionIds: [q1] });
    await request(app.getHttpServer())
      .post(`/v1/tests/${testId}/submit`)
      .set('Authorization', `Bearer ${teacherToken}`);
    await request(app.getHttpServer())
      .post(`/v1/moderation/test/${testId}/reject`)
      .set('Authorization', `Bearer ${moderatorToken}`)
      .send({ reason: 'Swap the question first' });

    const q2 = await createBankQuestion('Reopen-via-pool q2');
    const poolRes = await request(app.getHttpServer())
      .put(`/v1/tests/${testId}/questions`)
      .set('Authorization', `Bearer ${teacherToken}`)
      .send({ questionIds: [q2] });
    expect(poolRes.status).toBe(200);
    expect(poolRes.body.status).toBe('draft');
  });

  /**
   * P7-T16 (owner ruling, 2026-08-30) — `latestReview` embedded in the test-authoring
   * detail read: `PUT /tests/{id}/questions`'s response is the only teacher-facing
   * endpoint returning `testAuthoringDetailResponseSchema` (there is no separate
   * `GET /tests/{id}`, per `assessment-authoring-api.service.ts` on the web side). Seeds
   * TWO decisions — reject, then approve — so the assertion at the end can only pass if
   * the read picks the LATEST one, not merely the first row `moderation_reviews` ever
   * got for this test. The post-approve read goes through `GET /moderation/test/{id}`
   * instead of the PUT, because a `published` test is no longer pool-editable
   * (`AssessmentService#assertDraftTestEditable`) — both routes share the exact same
   * `testAuthoringDetailResponseSchema`/`latestReview` mapping
   * (`AssessmentModerationReadService#getTestDetailForModeration`).
   */
  it('embeds latestReview in the test-authoring detail read — null undecided, latest of two decisions after', async (context) => {
    if (!dockerAvailable) {
      context.skip();
    }

    const createRes = await createDraftTest(1);
    const testId = createRes.body.id as string;
    const q1 = await createBankQuestion('latestReview q1');

    const freshPoolRes = await request(app.getHttpServer())
      .put(`/v1/tests/${testId}/questions`)
      .set('Authorization', `Bearer ${teacherToken}`)
      .send({ questionIds: [q1] });
    expect(freshPoolRes.status).toBe(200);
    expect(freshPoolRes.body.latestReview).toBeNull();

    const submitRes1 = await request(app.getHttpServer())
      .post(`/v1/tests/${testId}/submit`)
      .set('Authorization', `Bearer ${teacherToken}`);
    expect(submitRes1.status).toBe(200);

    const rejectRes = await request(app.getHttpServer())
      .post(`/v1/moderation/test/${testId}/reject`)
      .set('Authorization', `Bearer ${moderatorToken}`)
      .send({ reason: 'Pool needs a harder question' });
    expect(rejectRes.status).toBe(200);

    const afterRejectRes = await request(app.getHttpServer())
      .put(`/v1/tests/${testId}/questions`)
      .set('Authorization', `Bearer ${teacherToken}`)
      .send({ questionIds: [q1] });
    expect(afterRejectRes.status).toBe(200);
    expect(afterRejectRes.body.status).toBe('draft');
    expect(afterRejectRes.body.latestReview).toEqual({
      decision: 'rejected',
      reason: 'Pool needs a harder question',
      createdAt: expect.any(String),
    });

    const submitRes2 = await request(app.getHttpServer())
      .post(`/v1/tests/${testId}/submit`)
      .set('Authorization', `Bearer ${teacherToken}`);
    expect(submitRes2.status).toBe(200);

    const publishRes = await request(app.getHttpServer())
      .post(`/v1/tests/${testId}/publish`)
      .set('Authorization', `Bearer ${moderatorToken}`);
    expect(publishRes.status).toBe(200);

    const moderatorDetailRes = await request(app.getHttpServer())
      .get(`/v1/moderation/test/${testId}`)
      .set('Authorization', `Bearer ${moderatorToken}`);
    expect(moderatorDetailRes.status).toBe(200);
    expect(moderatorDetailRes.body.item.latestReview).toEqual({
      decision: 'approved',
      reason: null,
      createdAt: expect.any(String),
    });

    const db = createDbClient(process.env['DATABASE_URL']!);
    const reviewRows = await db.db
      .select()
      .from(moderation_reviews)
      .where(
        and(eq(moderation_reviews.targetType, 'test'), eq(moderation_reviews.targetId, testId)),
      );
    // Two decisions really were seeded — the assertion above only proves something if
    // there is more than one row for the LATEST-not-only-row distinction to matter.
    expect(reviewRows).toHaveLength(2);
    await closeDbClient(db);
  });

  /**
   * P7-T18 scope amendment (owner ruling, 2026-08-30) — closes the gap the first pass of
   * this task reported rather than worked around: `PUT /tests/{id}/questions` reopens a
   * `rejected` test to `draft` on the SAME write that returns `latestReview`, so its
   * response can never show the two together — a teacher could never see WHY a test was
   * rejected before making an edit. `GET /tests`'s list rows now carry `latestReview` too,
   * with no such write-coupling, so a still-`rejected` row's reason is visible on cold
   * open. Seeds THREE different tests with three different histories in one page read —
   * mutation-proof against a batched read that (a) picks some row other than each test's
   * OWN latest one, or (b) cross-contaminates between tests (a "just take the single
   * latest moderation_reviews row on the whole page" bug would make every row here show
   * the SAME `latestReview`, which they must not).
   */
  it("GET /tests's list rows carry latestReview — per-test, latest-wins, still-rejected visible on cold open", async (context) => {
    if (!dockerAvailable) {
      context.skip();
    }

    // Test A: rejected, then edited + resubmitted + approved — two decisions, latest
    // must be the approval, not the earlier rejection.
    const createA = await createDraftTest(1);
    const testAId = createA.body.id as string;
    const qA = await createBankQuestion('list-latestReview A');
    await request(app.getHttpServer())
      .put(`/v1/tests/${testAId}/questions`)
      .set('Authorization', `Bearer ${teacherToken}`)
      .send({ questionIds: [qA] });
    await request(app.getHttpServer())
      .post(`/v1/tests/${testAId}/submit`)
      .set('Authorization', `Bearer ${teacherToken}`);
    await request(app.getHttpServer())
      .post(`/v1/moderation/test/${testAId}/reject`)
      .set('Authorization', `Bearer ${moderatorToken}`)
      .send({ reason: 'Test A: first pass needs work' });
    await request(app.getHttpServer())
      .put(`/v1/tests/${testAId}/questions`)
      .set('Authorization', `Bearer ${teacherToken}`)
      .send({ questionIds: [qA] });
    await request(app.getHttpServer())
      .post(`/v1/tests/${testAId}/submit`)
      .set('Authorization', `Bearer ${teacherToken}`);
    const publishA = await request(app.getHttpServer())
      .post(`/v1/tests/${testAId}/publish`)
      .set('Authorization', `Bearer ${moderatorToken}`);
    expect(publishA.status).toBe(200);

    // Test B: rejected once, never edited since — still `rejected`, one decision, a
    // DIFFERENT reason from A's (so a cross-contamination bug is visible either way).
    const createB = await createDraftTest(1);
    const testBId = createB.body.id as string;
    const qB = await createBankQuestion('list-latestReview B');
    await request(app.getHttpServer())
      .put(`/v1/tests/${testBId}/questions`)
      .set('Authorization', `Bearer ${teacherToken}`)
      .send({ questionIds: [qB] });
    await request(app.getHttpServer())
      .post(`/v1/tests/${testBId}/submit`)
      .set('Authorization', `Bearer ${teacherToken}`);
    const rejectB = await request(app.getHttpServer())
      .post(`/v1/moderation/test/${testBId}/reject`)
      .set('Authorization', `Bearer ${moderatorToken}`)
      .send({ reason: 'Test B: wrong difficulty' });
    expect(rejectB.status).toBe(200);

    // Test C: still a fresh draft, never submitted — undecided, latestReview stays null.
    const createC = await createDraftTest(1);
    const testCId = createC.body.id as string;

    const listRes = await request(app.getHttpServer())
      .get('/v1/tests?limit=100')
      .set('Authorization', `Bearer ${teacherToken}`);
    expect(listRes.status).toBe(200);

    const rowA = testAuthoringItemSchema.parse(
      listRes.body.data.find((item: { id: string }) => item.id === testAId),
    );
    const rowB = testAuthoringItemSchema.parse(
      listRes.body.data.find((item: { id: string }) => item.id === testBId),
    );
    const rowC = testAuthoringItemSchema.parse(
      listRes.body.data.find((item: { id: string }) => item.id === testCId),
    );

    expect(rowA.status).toBe('published');
    expect(rowA.latestReview).toEqual({
      decision: 'approved',
      reason: null,
      createdAt: expect.any(String),
    });
    expect(rowB.status).toBe('rejected');
    expect(rowB.latestReview).toEqual({
      decision: 'rejected',
      reason: 'Test B: wrong difficulty',
      createdAt: expect.any(String),
    });
    expect(rowC.status).toBe('draft');
    expect(rowC.latestReview).toBeNull();

    const db = createDbClient(process.env['DATABASE_URL']!);
    const reviewRowsA = await db.db
      .select()
      .from(moderation_reviews)
      .where(
        and(eq(moderation_reviews.targetType, 'test'), eq(moderation_reviews.targetId, testAId)),
      );
    // Test A really did get two decisions — the "latest, not merely the first" assertion
    // above only proves something because there is more than one row to pick between.
    expect(reviewRowsA).toHaveLength(2);
    await closeDbClient(db);
  });

  it('returns NOT_OWNER when a non-owner patches a test', async (context) => {
    if (!dockerAvailable) {
      context.skip();
    }

    const createRes = await createDraftTest(5);
    const testId = createRes.body.id as string;

    const patchRes = await request(app.getHttpServer())
      .patch(`/v1/tests/${testId}`)
      .set('Authorization', `Bearer ${otherTeacherToken}`)
      .send({ questionCount: 10 });

    expect(patchRes.status).toBe(403);
    expect(apiErrorEnvelopeSchema.parse(patchRes.body).error.code).toBe(ErrorCode.NOT_OWNER);
  });

  it('rejects insane merged config on patch', async (context) => {
    if (!dockerAvailable) {
      context.skip();
    }

    const createRes = await createDraftTest(5);
    const testId = createRes.body.id as string;

    const timeRes = await request(app.getHttpServer())
      .patch(`/v1/tests/${testId}`)
      .set('Authorization', `Bearer ${teacherToken}`)
      .send({ timeLimitSeconds: 10 });
    expect(timeRes.status).toBe(400);
    expect(apiErrorEnvelopeSchema.parse(timeRes.body).error.code).toBe(ErrorCode.VALIDATION_FAILED);

    const passRes = await request(app.getHttpServer())
      .patch(`/v1/tests/${testId}`)
      .set('Authorization', `Bearer ${teacherToken}`)
      .send({ passScorePercent: 150 });
    expect(passRes.status).toBe(400);

    const windowRes = await request(app.getHttpServer())
      .patch(`/v1/tests/${testId}`)
      .set('Authorization', `Bearer ${teacherToken}`)
      .send({
        availableFrom: '2026-12-01T00:00:00.000Z',
        availableTo: '2026-06-01T00:00:00.000Z',
      });
    expect(windowRes.status).toBe(400);

    const certRes = await request(app.getHttpServer())
      .patch(`/v1/tests/${testId}`)
      .set('Authorization', `Bearer ${teacherToken}`)
      .send({ grantsCertificate: true });
    expect(certRes.status).toBe(400);
  });

  async function buildImportFixtureXlsx(): Promise<Buffer> {
    const workbook = new ExcelJS.Workbook();
    const sheet = workbook.addWorksheet('Questions');
    sheet.addRow([...QUESTION_IMPORT_TEMPLATE_COLUMNS]);

    const badRows = new Set([12, 25, 40]);
    for (let dataIndex = 1; dataIndex <= 50; dataIndex++) {
      const spreadsheetRow = dataIndex + 1;
      if (badRows.has(spreadsheetRow)) {
        if (spreadsheetRow === 12) {
          sheet.addRow(['', 'medium', '1', 'en', 'No type row', '', 'A', 'B', '', '', 'a', '', '']);
          continue;
        }
        if (spreadsheetRow === 25) {
          sheet.addRow([
            'single_choice',
            'medium',
            '1',
            'en',
            'No correct row',
            '',
            'A',
            'B',
            '',
            '',
            '',
            '',
            '',
          ]);
          continue;
        }
        sheet.addRow(['single_choice', 'medium', '1', 'en', '', '', 'A', 'B', '', '', 'a', '', '']);
        continue;
      }

      sheet.addRow([
        'single_choice',
        'easy',
        '1',
        'en',
        `Import prompt ${dataIndex}`,
        '',
        `Option A ${dataIndex}`,
        `Option B ${dataIndex}`,
        '',
        '',
        'a',
        '',
        '',
      ]);
    }

    return Buffer.from(await workbook.xlsx.writeBuffer());
  }

  it('downloads import template for bank owner', async (context) => {
    if (!dockerAvailable) {
      context.skip();
      return;
    }

    const res = await request(app.getHttpServer())
      .get(`/v1/question-banks/${bankId}/import/template`)
      .set('Authorization', `Bearer ${teacherToken}`)
      .buffer(true)
      .parse((response, callback) => {
        const chunks: Buffer[] = [];
        response.on('data', (chunk: Buffer) => chunks.push(chunk));
        response.on('end', () => callback(null, Buffer.concat(chunks)));
      });

    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toContain(
      'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
    );
    expect(res.headers['content-disposition']).toContain('question-import-template.xlsx');
    const body = res.body as Buffer;
    expect(Buffer.isBuffer(body)).toBe(true);
    expect(body.length).toBeGreaterThan(100);
  });

  it('returns NOT_OWNER when a non-owner imports into the bank', async (context) => {
    if (!dockerAvailable) {
      context.skip();
      return;
    }

    const xlsx = await buildImportFixtureXlsx();
    const res = await request(app.getHttpServer())
      .post(`/v1/question-banks/${bankId}/import`)
      .set('Authorization', `Bearer ${otherTeacherToken}`)
      .attach('file', xlsx, 'questions.xlsx');

    expect(res.status).toBe(403);
    expect(apiErrorEnvelopeSchema.parse(res.body).error.code).toBe(ErrorCode.NOT_OWNER);
  });

  it('imports 47 of 50 XLSX rows with per-row error report', async (context) => {
    if (!dockerAvailable) {
      context.skip();
      return;
    }

    const bankRes = await request(app.getHttpServer())
      .post('/v1/question-banks')
      .set('Authorization', `Bearer ${teacherToken}`)
      .send({ categoryId, name: 'Import fixture bank' });
    expect(bankRes.status).toBe(201);
    const importBankId = bankRes.body.id as string;

    const listBefore = await request(app.getHttpServer())
      .get(`/v1/question-banks/${importBankId}/questions?limit=100`)
      .set('Authorization', `Bearer ${teacherToken}`);
    expect(listBefore.status).toBe(200);
    const countBefore = (listBefore.body.data as unknown[]).length;

    const xlsx = await buildImportFixtureXlsx();
    const importRes = await request(app.getHttpServer())
      .post(`/v1/question-banks/${importBankId}/import`)
      .set('Authorization', `Bearer ${teacherToken}`)
      .attach('file', xlsx, 'questions.xlsx');

    expect(importRes.status).toBe(200);
    const report = questionBankImportReportSchema.parse(importRes.body);
    expect(report.imported).toBe(47);
    expect(report.failed).toBe(3);
    expect(report.errors).toEqual(
      expect.arrayContaining([
        { row: 12, code: 'MISSING_TYPE' },
        { row: 25, code: 'NO_CORRECT_OPTION' },
        { row: 40, code: 'MISSING_PROMPT' },
      ]),
    );
    expect(report.errors).toHaveLength(3);

    const listAfter = await request(app.getHttpServer())
      .get(`/v1/question-banks/${importBankId}/questions?limit=100`)
      .set('Authorization', `Bearer ${teacherToken}`);
    expect(listAfter.status).toBe(200);
    expect((listAfter.body.data as unknown[]).length).toBe(countBefore + 47);
  });
});
