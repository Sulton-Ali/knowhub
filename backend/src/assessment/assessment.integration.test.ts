import path from 'node:path';

import { getQueueToken } from '@nestjs/bullmq';
import { type INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { eq } from 'drizzle-orm';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
  ErrorCode,
  apiErrorEnvelopeSchema,
  questionAuthoringResponseSchema,
} from '@knowhub/contracts';

import { AppModule } from '../app.module';
import { AssessmentRepository } from '../assessment/assessment.repository';
import { BETTER_AUTH } from '../auth/auth.constants';
import type { KnowHubAuth } from '../auth/create-better-auth';
import { AppConfigModule } from '../config/app-config.module';
import { validEnvFixture } from '../config/env.schema';
import { closeDbClient, createDbClient } from '../db/client';
import { seedDatabase } from '../db/seed';
import { short_answer_keys } from '../db/schema/assessment.schema';
import { teacher_profiles } from '../db/schema/identity.schema';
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
  let assessmentRepository: AssessmentRepository;
  let teacherToken: string;
  let otherTeacherToken: string;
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
    assessmentRepository = moduleRef.get(AssessmentRepository);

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
    otherTeacherToken = await signUpVerifiedTeacher(
      'assessment-other@example.com',
      'Other Assessment Teacher',
    );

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
      .select({ answerNorm: short_answer_keys.answerNorm })
      .from(short_answer_keys)
      .where(eq(short_answer_keys.questionId, shortId))
      .limit(1);
    await closeDbClient(db);
    expect(storedKey?.answerNorm).toBe('paris');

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
      .select({ answerNorm: short_answer_keys.answerNorm })
      .from(short_answer_keys)
      .where(eq(short_answer_keys.questionId, shortId))
      .limit(1);
    await closeDbClient(dbAfterPatch);
    expect(storedAfterPatch?.answerNorm).toBe('london');

    const replaceOptions = await request(app.getHttpServer())
      .patch(`/v1/questions/${single.body.id}`)
      .set('Authorization', `Bearer ${teacherToken}`)
      .send({ options: choiceOptions(1) });
    expect(replaceOptions.status).toBe(200);
    expect(replaceOptions.body.options.find((opt: { isCorrect: boolean }) => opt.isCorrect)?.sortOrder).toBe(1);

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

    const attemptSafe = await assessmentRepository.findQuestionsForAttemptByIds(createdIds);
    expect(attemptSafe.length).toBe(4);
    for (const question of attemptSafe) {
      expect(question.translations.every((tr) => !('explanation' in tr))).toBe(true);
      for (const opt of question.options) {
        expect(opt).not.toHaveProperty('isCorrect');
      }
      expect(question).not.toHaveProperty('shortAnswerKeys');
    }

    const del = await request(app.getHttpServer())
      .delete(`/v1/questions/${multi.body.id}`)
      .set('Authorization', `Bearer ${teacherToken}`);
    expect(del.status).toBe(204);
  });
});
