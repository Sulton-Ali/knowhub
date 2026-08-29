import { randomUUID } from 'node:crypto';
import path from 'node:path';

import { getQueueToken } from '@nestjs/bullmq';
import { type INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { eq } from 'drizzle-orm';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import {
  ErrorCode,
  apiErrorEnvelopeSchema,
  attemptStartResponseSchema,
  attemptSubmitResponseSchema,
  validationFailedDetailsSchema,
} from '@knowhub/contracts';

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
 * `POST /attempts/{attemptId}/submit` end to end, through the real controller/service stack
 * (T7-B, docs/05-API.md § Assessment — taking a test; ADR-007). Deliberately NOT on the
 * `scripts/guards.sh` secret-column allow-list — same discipline as
 * `attempts-start.integration.test.ts` / `attempts-answers.integration.test.ts`: fixture
 * seeding that legitimately needs the live correctness flag lives in
 * `attempts-test-fixtures.ts` (allow-listed) instead.
 *
 * `AttemptsSubmitService.submit` is already covered end to end against real Postgres in
 * `attempts-submit.service.integration.test.ts` (the full precedence table, the reveal gate,
 * every response field). This file's job is narrower and does not repeat that: only the
 * HTTP-specific surface the controller itself owns — status mapping, `@Auth()`, the
 * `Idempotency-Key` header, and the rate limit.
 *
 * Every attempt here is started through the REAL `POST /tests/{testId}/attempts` endpoint
 * (`startAttempt` below), never inserted directly, for a fresh verified student — the same
 * discipline `attempts-answers.integration.test.ts` already uses.
 */
function extractTokenFromVerifyUrl(verifyUrl: string): string {
  const token = new URL(verifyUrl).searchParams.get('token');
  if (!token) {
    throw new Error('verifyUrl missing token query param');
  }
  return token;
}

describe('POST /attempts/{attemptId}/submit (Testcontainers)', () => {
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
    const email = `attempt-submit-student-${studentCounter}@example.com`;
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

  /** Starts a real attempt (one `single_choice`, one `short_answer`) through the real
   * `POST /tests/{testId}/attempts` endpoint, for a fresh verified student. Neither
   * question is answered — submit-body correctness (score, review shape) is already
   * `attempts-submit.service.integration.test.ts`'s job, not this file's. */
  async function startAttempt(suffix: string, timeLimitSeconds: number | null = 600) {
    const fixture = await seedAttemptStartTest(dbClient, {
      suffix,
      poolSize: 2,
      questionCount: 2,
      shuffleQuestions: false,
      timeLimitSeconds,
      questionTypeCycle: ['single_choice', 'short_answer'],
    });
    const token = await signUpVerifiedStudent();

    const res = await request(app.getHttpServer())
      .post(`/v1/tests/${fixture.testId}/attempts`)
      .set('Authorization', `Bearer ${token}`)
      .set('Accept-Language', 'uz')
      .send();
    expect(res.status).toBe(201);
    const parsed = attemptStartResponseSchema.parse(res.body);

    return { token, testId: fixture.testId, attemptId: parsed.attemptId };
  }

  function submit(
    attemptId: string,
    options: { token?: string; idempotencyKey?: string | undefined } = {},
  ) {
    const req = request(app.getHttpServer()).post(`/v1/attempts/${attemptId}/submit`);
    if (options.token !== undefined) {
      req.set('Authorization', `Bearer ${options.token}`);
    }
    if (options.idempotencyKey !== undefined) {
      req.set('Idempotency-Key', options.idempotencyKey);
    }
    return req.send();
  }

  it('200 on an on-time submit, body matching the documented contract', async (context) => {
    if (!dockerAvailable) {
      context.skip();
      return;
    }
    const a = await startAttempt('ontime');

    const res = await submit(a.attemptId, { token: a.token, idempotencyKey: randomUUID() });

    expect(res.status).toBe(200);
    const parsed = attemptSubmitResponseSchema.parse(res.body);
    expect(parsed.attemptId).toBe(a.attemptId);
    expect(parsed.status).toBe('submitted');
    // No answers were ever submitted, so this attempt fails (0%) — no certificate ever
    // (the contract makes it optional; `attemptSubmitResponseSchema` omits it on the
    // wire), and `newBadges` is present but empty, never omitted (T7).
    expect(res.body.certificateCode).toBeUndefined();
    expect(res.body.newBadges).toEqual([]);
  });

  it('410 ATTEMPT_DEADLINE_PASSED once the deadline has passed, with no score anywhere in the body', async (context) => {
    if (!dockerAvailable) {
      context.skip();
      return;
    }
    const a = await startAttempt('deadline');

    // Simulate the sweep job (a later task) not having run yet — same technique
    // `attempts-answers.integration.test.ts` uses for its own 410 case. `deadline_after_start`
    // forbids a deadline before the attempt's own start, so the start moves back with it —
    // `attempts-submit.service.integration.test.ts`'s own `setDeadline` does the same.
    const deadlineAt = new Date(Date.now() - 60_000);
    await dbClient.db
      .update(test_attempts)
      .set({ deadlineAt, startedAt: new Date(deadlineAt.getTime() - 60 * 60 * 1000) })
      .where(eq(test_attempts.id, a.attemptId));

    const res = await submit(a.attemptId, { token: a.token, idempotencyKey: randomUUID() });

    expect(res.status).toBe(410);
    expect(apiErrorEnvelopeSchema.parse(res.body).error.code).toBe(
      ErrorCode.ATTEMPT_DEADLINE_PASSED,
    );
    // The envelope's only top-level key is `error` — a `410` body structurally cannot carry
    // a `scorePercent` alongside it, proven positively rather than by a name-shaped check.
    expect(Object.keys(res.body)).toEqual(['error']);
  });

  it("404 NOT_FOUND for an attempt that is not the caller's — never a 403, never a score", async (context) => {
    if (!dockerAvailable) {
      context.skip();
      return;
    }
    const owner = await startAttempt('wrong-owner');
    const otherToken = await signUpVerifiedStudent();

    const res = await submit(owner.attemptId, {
      token: otherToken,
      idempotencyKey: randomUUID(),
    });

    expect(res.status).toBe(404);
    expect(apiErrorEnvelopeSchema.parse(res.body).error.code).toBe(ErrorCode.NOT_FOUND);
  });

  it('401 UNAUTHENTICATED without a session', async (context) => {
    if (!dockerAvailable) {
      context.skip();
      return;
    }
    const a = await startAttempt('unauth');

    const res = await submit(a.attemptId, { idempotencyKey: randomUUID() });

    expect(res.status).toBe(401);
    expect(apiErrorEnvelopeSchema.parse(res.body).error.code).toBe(ErrorCode.UNAUTHENTICATED);
  });

  it('400 VALIDATION_FAILED when Idempotency-Key is missing entirely', async (context) => {
    if (!dockerAvailable) {
      context.skip();
      return;
    }
    const a = await startAttempt('missing-key');

    const res = await submit(a.attemptId, { token: a.token });

    expect(res.status).toBe(400);
    expect(apiErrorEnvelopeSchema.parse(res.body).error.code).toBe(ErrorCode.VALIDATION_FAILED);
    const details = validationFailedDetailsSchema.parse(res.body.error.details);
    expect(details.fields).toEqual([{ path: 'Idempotency-Key', code: 'INVALID_FORMAT' }]);
  });

  it('400 VALIDATION_FAILED when Idempotency-Key is not a UUID', async (context) => {
    if (!dockerAvailable) {
      context.skip();
      return;
    }
    const a = await startAttempt('malformed-key');

    const res = await submit(a.attemptId, { token: a.token, idempotencyKey: 'not-a-uuid' });

    expect(res.status).toBe(400);
    expect(apiErrorEnvelopeSchema.parse(res.body).error.code).toBe(ErrorCode.VALIDATION_FAILED);
    const details = validationFailedDetailsSchema.parse(res.body.error.details);
    expect(details.fields).toEqual([{ path: 'Idempotency-Key', code: 'INVALID_FORMAT' }]);
  });

  it('a replay under a DIFFERENT Idempotency-Key returns the identical body — structural idempotency, no key store', async (context) => {
    if (!dockerAvailable) {
      context.skip();
      return;
    }
    const a = await startAttempt('replay');

    const first = await submit(a.attemptId, { token: a.token, idempotencyKey: randomUUID() });
    const second = await submit(a.attemptId, { token: a.token, idempotencyKey: randomUUID() });

    expect(first.status).toBe(200);
    expect(second.status).toBe(200);
    expect(second.body).toEqual(first.body);
  });

  it('the 10/min-per-user rate limit actually applies to this route: the 11th call in the window is 429 RATE_LIMITED', async (context) => {
    if (!dockerAvailable) {
      context.skip();
      return;
    }
    const a = await startAttempt('rate-limit');

    for (let i = 0; i < 10; i++) {
      const res = await submit(a.attemptId, { token: a.token, idempotencyKey: randomUUID() });
      expect(res.status).toBe(200);
    }

    const eleventh = await submit(a.attemptId, { token: a.token, idempotencyKey: randomUUID() });

    expect(eleventh.status).toBe(429);
    expect(apiErrorEnvelopeSchema.parse(eleventh.body).error.code).toBe(ErrorCode.RATE_LIMITED);
    expect(eleventh.headers['retry-after']).toBeDefined();
  });
});
