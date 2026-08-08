import path from 'node:path';

import { getQueueToken } from '@nestjs/bullmq';
import { type INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { eq } from 'drizzle-orm';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { ErrorCode, apiErrorEnvelopeSchema, attemptStartResponseSchema } from '@knowhub/contracts';

import { AppModule } from '../app.module';
import { BETTER_AUTH } from '../auth/auth.constants';
import type { KnowHubAuth } from '../auth/create-better-auth';
import { AppConfigModule } from '../config/app-config.module';
import { validEnvFixture } from '../config/env.schema';
import { closeDbClient, createDbClient, type DbClient } from '../db/client';
import { DRIZZLE } from '../db/db.constants';
import { seedDatabase } from '../db/seed';
import { test_attempts } from '../db/schema/attempts.schema';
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
 * `POST /tests/{testId}/attempts` end to end, through the real controller/service/
 * repository stack (ADR-007). Deliberately NOT on the `scripts/guards.sh` secret-column
 * allow-list — same discipline as `attempts.integration.test.ts`'s own header: fixture
 * seeding that legitimately needs the live correctness flag and short-answer key lives in
 * `attempts-test-fixtures.ts` (allow-listed) instead, so the grep guard stays live over
 * every assertion in this file. The "no secret field anywhere" proof below is therefore
 * written as an exact, POSITIVE key-set match against the documented shape — never as a
 * negative "does not contain the forbidden field name" check — so this file never needs
 * to write a forbidden identifier at all.
 *
 * Two of Phase 5's bolded roadmap tests live here: no secret in a start response, and the
 * concurrent-start race producing exactly one attempt. The third relevant guarantee —
 * `deadline_at` ignoring client time — is folded into the first test rather than a
 * separate one, since both need the same fixture and app.
 */
function extractTokenFromVerifyUrl(verifyUrl: string): string {
  const token = new URL(verifyUrl).searchParams.get('token');
  if (!token) {
    throw new Error('verifyUrl missing token query param');
  }
  return token;
}

describe('POST /tests/{testId}/attempts (Testcontainers)', () => {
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
    const email = `attempt-start-student-${studentCounter}@example.com`;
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

  it('201: strict-schema response with no secret field anywhere, and a server-computed deadline that ignores client-sent time', async (context) => {
    if (!dockerAvailable || !dbClient) {
      context.skip();
      return;
    }

    const fixture = await seedAttemptStartTest(dbClient, {
      suffix: 'shape',
      poolSize: 2,
      questionCount: 2,
      timeLimitSeconds: 600,
    });
    const token = await signUpVerifiedStudent();

    const before = Date.now();
    const res = await request(app.getHttpServer())
      .post(`/v1/tests/${fixture.testId}/attempts`)
      .set('Authorization', `Bearer ${token}`)
      .set('Accept-Language', 'uz')
      // A client-controlled clock must have zero effect on deadline_at — AGENTS.md hard
      // rule 4. If the server ever computed the deadline from this header, deadlineAt
      // below would land in the year 2000, not ~10 minutes from `before`/`after`.
      .set('Date', new Date('2000-01-01T00:00:00Z').toUTCString())
      .send();
    const after = Date.now();

    expect(res.status).toBe(201);

    const parsed = attemptStartResponseSchema.parse(res.body);
    expect(parsed.testId).toBe(fixture.testId);
    expect(parsed.attemptNo).toBe(1);
    expect(parsed.pointsPossible).toBe(2);
    expect(parsed.questions).toHaveLength(2);

    // Positive, exact key-set match — proves no extra field (secret or otherwise) is
    // present, without this file ever writing a forbidden identifier by name.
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
      // The pool and the attempt share tests.original_locale ('uz'); requesting 'uz'
      // should never fall back.
      expect(question.translationFallback).toBe(false);
      if (question.type !== 'short_answer') {
        expect(question.options).toHaveLength(2);
        for (const option of question.options) {
          expect(Object.keys(option).sort()).toEqual(['id', 'text'].sort());
        }
      }
    }

    const deadlineAt = new Date(parsed.deadlineAt!).getTime();
    const serverTime = new Date(parsed.serverTime).getTime();
    const startedAt = new Date(parsed.startedAt).getTime();

    expect(serverTime).toBeGreaterThanOrEqual(before - 1000);
    expect(serverTime).toBeLessThanOrEqual(after + 1000);
    expect(startedAt).toBe(serverTime);
    expect(deadlineAt - serverTime).toBe(600_000);
  });

  it('two concurrent start requests for the same user and test produce exactly one attempt', async (context) => {
    if (!dockerAvailable || !dbClient) {
      context.skip();
      return;
    }

    const fixture = await seedAttemptStartTest(dbClient, {
      suffix: 'race',
      poolSize: 2,
      questionCount: 2,
    });
    const token = await signUpVerifiedStudent();

    function fire() {
      return request(app.getHttpServer())
        .post(`/v1/tests/${fixture.testId}/attempts`)
        .set('Authorization', `Bearer ${token}`)
        .set('Accept-Language', 'uz')
        .send();
    }

    const responses = await Promise.all([fire(), fire()]);

    const succeeded = responses.filter((r) => r.status === 201);
    const conflicted = responses.filter((r) => r.status === 409);

    // THE POINT: the partial unique index, not a Node-side mutex, is what makes this
    // hold — see attempts-start.repository.ts / attempts-start.service.ts for why a
    // 23505 on the OTHER test_attempts unique constraint must not be conflated with this
    // one (backend/src/db/schema/attempts.schema.integration.test.ts).
    expect(succeeded).toHaveLength(1);
    expect(conflicted).toHaveLength(1);
    expect(apiErrorEnvelopeSchema.parse(conflicted[0]!.body).error.code).toBe(
      ErrorCode.ATTEMPT_ALREADY_ACTIVE,
    );

    const rows = await dbClient.db
      .select({ id: test_attempts.id })
      .from(test_attempts)
      .where(eq(test_attempts.testId, fixture.testId));
    expect(rows).toHaveLength(1);
  });

  it('404 NOT_FOUND for an unknown testId', async (context) => {
    if (!dockerAvailable) {
      context.skip();
      return;
    }
    const token = await signUpVerifiedStudent();

    const res = await request(app.getHttpServer())
      .post('/v1/tests/00000000-0000-4000-8000-000000000000/attempts')
      .set('Authorization', `Bearer ${token}`)
      .set('Accept-Language', 'uz')
      .send();

    expect(res.status).toBe(404);
    expect(apiErrorEnvelopeSchema.parse(res.body).error.code).toBe(ErrorCode.NOT_FOUND);
  });

  it('422 TEST_NOT_AVAILABLE for an unpublished (draft) test', async (context) => {
    if (!dockerAvailable || !dbClient) {
      context.skip();
      return;
    }

    const fixture = await seedAttemptStartTest(dbClient, {
      suffix: 'draft',
      poolSize: 2,
      questionCount: 2,
      status: 'draft',
    });
    const token = await signUpVerifiedStudent();

    const res = await request(app.getHttpServer())
      .post(`/v1/tests/${fixture.testId}/attempts`)
      .set('Authorization', `Bearer ${token}`)
      .set('Accept-Language', 'uz')
      .send();

    expect(res.status).toBe(422);
    expect(apiErrorEnvelopeSchema.parse(res.body).error.code).toBe(ErrorCode.TEST_NOT_AVAILABLE);
  });

  it('401 UNAUTHENTICATED without a session', async (context) => {
    if (!dockerAvailable || !dbClient) {
      context.skip();
      return;
    }

    const fixture = await seedAttemptStartTest(dbClient, {
      suffix: 'unauth',
      poolSize: 2,
      questionCount: 2,
    });

    const res = await request(app.getHttpServer())
      .post(`/v1/tests/${fixture.testId}/attempts`)
      .set('Accept-Language', 'uz')
      .send();

    expect(res.status).toBe(401);
    expect(apiErrorEnvelopeSchema.parse(res.body).error.code).toBe(ErrorCode.UNAUTHENTICATED);
  });
});
