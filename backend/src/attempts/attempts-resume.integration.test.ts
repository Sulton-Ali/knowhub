import path from 'node:path';

import { getQueueToken } from '@nestjs/bullmq';
import { type INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import {
  ErrorCode,
  apiErrorEnvelopeSchema,
  attemptResumeResponseSchema,
  attemptStartResponseSchema,
} from '@knowhub/contracts';

import { AppModule } from '../app.module';
import { BETTER_AUTH } from '../auth/auth.constants';
import type { KnowHubAuth } from '../auth/create-better-auth';
import { AppConfigModule } from '../config/app-config.module';
import { validEnvFixture } from '../config/env.schema';
import { closeDbClient, createDbClient, type DbClient } from '../db/client';
import { DRIZZLE } from '../db/db.constants';
import { seedDatabase } from '../db/seed';
import { routesOutsideV1Prefix } from '../http-routes-outside-v1';
import { ApiExceptionFilter } from '../http/api-exception.filter';
import { MEDIA_PROCESS_QUEUE } from '../media/media-process.constants';
import { EMAIL_SEND_QUEUE } from '../notifications/email-send.constants';
import type { EmailSendJobPayload } from '../notifications/email-send.job';
import {
  isContainerRuntimeAvailable,
  startInfraTestContainers,
  type StartedInfraTestContainers,
} from '../testing/infra-containers';
import { IntegrationConfigModule } from '../testing/integration-config.module';
import { seedAttemptStartTest } from './attempts-test-fixtures';

/**
 * `GET /attempts/{attemptId}` end to end (T5, docs/05-API.md § Assessment — taking a test;
 * ADR-007). Deliberately NOT on the `scripts/guards.sh` secret-column allow-list — same
 * discipline as the sibling `attempts-start.integration.test.ts` and
 * `attempts-answers.integration.test.ts`.
 *
 * THE POINT of this file, and Phase 5's Done-when bar for resume: the paper resume returns
 * is IDENTICAL to what start returned, and identical again on a second resume — "identical
 * after refresh or device switch". The first test below is the load-bearing one for that;
 * every other test covers a narrower slice (recorded answers appear, ownership is hidden,
 * the response shape carries no secret field).
 */
function extractTokenFromVerifyUrl(verifyUrl: string): string {
  const token = new URL(verifyUrl).searchParams.get('token');
  if (!token) {
    throw new Error('verifyUrl missing token query param');
  }
  return token;
}

describe('GET /attempts/{attemptId} (Testcontainers)', () => {
  let infra: StartedInfraTestContainers | undefined;
  let dockerAvailable = false;
  let app: INestApplication;
  let auth: KnowHubAuth;
  let dbClient: DbClient;
  let studentCounter = 0;
  const enqueued: EmailSendJobPayload[] = [];

  beforeAll(async () => {
    dockerAvailable = await isContainerRuntimeAvailable();
    if (!dockerAvailable) {
      return;
    }

    infra = await startInfraTestContainers();
    Object.assign(process.env, validEnvFixture, infra.env);

    const migrationClient = createDbClient(process.env['DATABASE_URL']!);
    await migrate(migrationClient.db, { migrationsFolder: path.join(__dirname, '../../drizzle') });
    await seedDatabase(migrationClient);
    await closeDbClient(migrationClient);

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
      .overrideProvider(getQueueToken(EMAIL_SEND_QUEUE))
      .useValue({
        add: vi.fn(async (_name: string, data: EmailSendJobPayload) => {
          enqueued.push(data);
          return { id: String(enqueued.length) };
        }),
      })
      .compile();

    app = moduleRef.createNestApplication();
    app.useGlobalFilters(new ApiExceptionFilter());
    app.setGlobalPrefix('v1', { exclude: [...routesOutsideV1Prefix] });
    await app.init();

    auth = moduleRef.get(BETTER_AUTH);
    dbClient = moduleRef.get(DRIZZLE);
  }, 180_000);

  afterAll(async () => {
    await app?.close();
    await infra?.stop();
  });

  async function signUpVerifiedStudent(): Promise<string> {
    studentCounter += 1;
    const email = `attempt-resume-student-${studentCounter}@example.com`;
    enqueued.length = 0;

    await auth.api.signUpEmail({
      body: { name: 'Attempt Student', email, password: 'ValidPass123!' } as never,
      headers: new Headers(),
    });

    const verifyJob = enqueued.find((job) => job.template === 'verify-email');
    if (verifyJob?.template !== 'verify-email') {
      throw new Error('verify-email job missing for signup');
    }
    const token = extractTokenFromVerifyUrl(verifyJob.vars.verifyUrl);
    await auth.api.verifyEmail({ query: { token }, headers: new Headers() });

    const signIn = await auth.api.signInEmail({
      body: { email, password: 'ValidPass123!' },
      headers: new Headers(),
    });
    return signIn.token;
  }

  function resume(token: string, attemptId: string) {
    return request(app.getHttpServer())
      .get(`/v1/attempts/${attemptId}`)
      .set('Authorization', `Bearer ${token}`);
  }

  it('returns the IDENTICAL paper as start, and identical again on a second resume', async (context) => {
    if (!dockerAvailable) {
      context.skip();
      return;
    }

    const fixture = await seedAttemptStartTest(dbClient, {
      suffix: 'identical',
      poolSize: 4,
      questionCount: 4,
      shuffleQuestions: false,
      timeLimitSeconds: 600,
      questionTypeCycle: ['single_choice', 'multi_choice', 'true_false', 'short_answer'],
    });
    const token = await signUpVerifiedStudent();

    const startRes = await request(app.getHttpServer())
      .post(`/v1/tests/${fixture.testId}/attempts`)
      .set('Authorization', `Bearer ${token}`)
      .set('Accept-Language', 'uz')
      .send();
    expect(startRes.status).toBe(201);
    const started = attemptStartResponseSchema.parse(startRes.body);

    const firstResumeRes = await resume(token, started.attemptId);
    expect(firstResumeRes.status).toBe(200);
    const firstResume = attemptResumeResponseSchema.parse(firstResumeRes.body);

    // THE POINT: every field start returned, echoed back unchanged, except serverTime
    // (which is deliberately fresh on every call — docs/05-API.md).
    expect(firstResume.attemptId).toBe(started.attemptId);
    expect(firstResume.testId).toBe(started.testId);
    expect(firstResume.attemptNo).toBe(started.attemptNo);
    expect(firstResume.startedAt).toBe(started.startedAt);
    expect(firstResume.deadlineAt).toBe(started.deadlineAt);
    expect(firstResume.pointsPossible).toBe(started.pointsPossible);
    expect(firstResume.questions).toEqual(started.questions);
    expect(firstResume.answers).toEqual([]);

    const secondResumeRes = await resume(token, started.attemptId);
    expect(secondResumeRes.status).toBe(200);
    const secondResume = attemptResumeResponseSchema.parse(secondResumeRes.body);

    // THE POINT, part 2: identical AGAIN on a second call ("after refresh or device
    // switch") — everything but serverTime matches the first resume byte for byte.
    expect(secondResume.attemptId).toBe(firstResume.attemptId);
    expect(secondResume.testId).toBe(firstResume.testId);
    expect(secondResume.attemptNo).toBe(firstResume.attemptNo);
    expect(secondResume.startedAt).toBe(firstResume.startedAt);
    expect(secondResume.deadlineAt).toBe(firstResume.deadlineAt);
    expect(secondResume.pointsPossible).toBe(firstResume.pointsPossible);
    expect(secondResume.questions).toEqual(firstResume.questions);
    expect(secondResume.answers).toEqual(firstResume.answers);
  });

  it('a recorded answer (from a real PUT) appears in the next resume, and only that one', async (context) => {
    if (!dockerAvailable) {
      context.skip();
      return;
    }

    const fixture = await seedAttemptStartTest(dbClient, {
      suffix: 'withanswer',
      poolSize: 2,
      questionCount: 2,
      shuffleQuestions: false,
      questionTypeCycle: ['single_choice', 'short_answer'],
    });
    const token = await signUpVerifiedStudent();

    const startRes = await request(app.getHttpServer())
      .post(`/v1/tests/${fixture.testId}/attempts`)
      .set('Authorization', `Bearer ${token}`)
      .set('Accept-Language', 'uz')
      .send();
    const started = attemptStartResponseSchema.parse(startRes.body);
    const choiceQuestion = started.questions.find((q) => q.type === 'single_choice');
    if (!choiceQuestion?.options) {
      throw new Error('expected a single_choice question with options');
    }

    const putRes = await request(app.getHttpServer())
      .put(`/v1/attempts/${started.attemptId}/answers/${choiceQuestion.attemptQuestionId}`)
      .set('Authorization', `Bearer ${token}`)
      .send({ selectedOptionIds: [choiceQuestion.options[0]!.id], textAnswer: null });
    expect(putRes.status).toBe(204);

    const resumeRes = await resume(token, started.attemptId);
    expect(resumeRes.status).toBe(200);
    const resumed = attemptResumeResponseSchema.parse(resumeRes.body);

    expect(resumed.answers).toEqual([
      {
        attemptQuestionId: choiceQuestion.attemptQuestionId,
        selectedOptionIds: [choiceQuestion.options[0]!.id],
        textAnswer: null,
      },
    ]);
  });

  it('200: exact key set at every nesting level, no secret field anywhere', async (context) => {
    if (!dockerAvailable) {
      context.skip();
      return;
    }

    const fixture = await seedAttemptStartTest(dbClient, {
      suffix: 'keyset',
      poolSize: 2,
      questionCount: 2,
      shuffleQuestions: false,
      questionTypeCycle: ['single_choice', 'short_answer'],
    });
    const token = await signUpVerifiedStudent();

    const startRes = await request(app.getHttpServer())
      .post(`/v1/tests/${fixture.testId}/attempts`)
      .set('Authorization', `Bearer ${token}`)
      .set('Accept-Language', 'uz')
      .send();
    const started = attemptStartResponseSchema.parse(startRes.body);
    const choiceQuestion = started.questions.find((q) => q.type === 'single_choice');
    if (!choiceQuestion?.options) {
      throw new Error('expected a single_choice question with options');
    }

    await request(app.getHttpServer())
      .put(`/v1/attempts/${started.attemptId}/answers/${choiceQuestion.attemptQuestionId}`)
      .set('Authorization', `Bearer ${token}`)
      .send({ selectedOptionIds: [choiceQuestion.options[0]!.id], textAnswer: null });

    const res = await resume(token, started.attemptId);
    expect(res.status).toBe(200);

    expect(Object.keys(res.body).sort()).toEqual(
      [
        'attemptId',
        'testId',
        'attemptNo',
        'startedAt',
        'deadlineAt',
        'serverTime',
        'pointsPossible',
        'questions',
        'answers',
      ].sort(),
    );

    const choiceFields = [
      'attemptQuestionId',
      'type',
      'sortOrder',
      'pointsPossible',
      'prompt',
      'translationFallback',
      'options',
    ].sort();
    const shortAnswerFields = [
      'attemptQuestionId',
      'type',
      'sortOrder',
      'pointsPossible',
      'prompt',
      'translationFallback',
    ].sort();

    for (const question of res.body.questions) {
      expect(Object.keys(question).sort()).toEqual(
        question.type === 'short_answer' ? shortAnswerFields : choiceFields,
      );
      if (question.type !== 'short_answer') {
        for (const option of question.options) {
          expect(Object.keys(option).sort()).toEqual(['id', 'text'].sort());
        }
      }
    }

    expect(res.body.answers).toHaveLength(1);
    for (const answer of res.body.answers) {
      expect(Object.keys(answer).sort()).toEqual(
        ['attemptQuestionId', 'selectedOptionIds', 'textAnswer'].sort(),
      );
    }
  });

  it("404 NOT_FOUND reading another student's attempt — does not reveal whether the attempt exists", async (context) => {
    if (!dockerAvailable) {
      context.skip();
      return;
    }

    const fixture = await seedAttemptStartTest(dbClient, {
      suffix: 'ownership',
      poolSize: 2,
      questionCount: 2,
    });
    const ownerToken = await signUpVerifiedStudent();
    const intruderToken = await signUpVerifiedStudent();

    const startRes = await request(app.getHttpServer())
      .post(`/v1/tests/${fixture.testId}/attempts`)
      .set('Authorization', `Bearer ${ownerToken}`)
      .set('Accept-Language', 'uz')
      .send();
    const started = attemptStartResponseSchema.parse(startRes.body);

    const ownFound = await resume(ownerToken, started.attemptId);
    expect(ownFound.status).toBe(200);

    const intruderRes = await resume(intruderToken, started.attemptId);
    expect(intruderRes.status).toBe(404);
    expect(apiErrorEnvelopeSchema.parse(intruderRes.body).error.code).toBe(ErrorCode.NOT_FOUND);

    const unknownRes = await resume(intruderToken, '00000000-0000-4000-8000-000000000000');
    expect(unknownRes.status).toBe(404);
    expect(apiErrorEnvelopeSchema.parse(unknownRes.body).error.code).toBe(ErrorCode.NOT_FOUND);
  });

  it('401 UNAUTHENTICATED without a session', async (context) => {
    if (!dockerAvailable) {
      context.skip();
      return;
    }

    const fixture = await seedAttemptStartTest(dbClient, {
      suffix: 'unauth',
      poolSize: 2,
      questionCount: 2,
    });
    const token = await signUpVerifiedStudent();
    const startRes = await request(app.getHttpServer())
      .post(`/v1/tests/${fixture.testId}/attempts`)
      .set('Authorization', `Bearer ${token}`)
      .set('Accept-Language', 'uz')
      .send();
    const started = attemptStartResponseSchema.parse(startRes.body);

    const res = await request(app.getHttpServer()).get(`/v1/attempts/${started.attemptId}`);

    expect(res.status).toBe(401);
    expect(apiErrorEnvelopeSchema.parse(res.body).error.code).toBe(ErrorCode.UNAUTHENTICATED);
  });
});
