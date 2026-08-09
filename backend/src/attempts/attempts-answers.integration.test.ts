import path from 'node:path';

import { getQueueToken } from '@nestjs/bullmq';
import { type INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { eq, sql } from 'drizzle-orm';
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
import { attempt_answers, test_attempts } from '../db/schema/attempts.schema';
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
 * `PUT /attempts/{attemptId}/answers/{attemptQuestionId}` end to end (T5, docs/05-API.md §
 * Assessment — taking a test; ADR-007). Deliberately NOT on the `scripts/guards.sh`
 * secret-column allow-list — same discipline as `attempts-start.integration.test.ts`:
 * fixture seeding that legitimately needs the live correctness flag lives in
 * `attempts-test-fixtures.ts` (allow-listed) instead.
 *
 * Every attempt here is started through the REAL `POST /tests/{testId}/attempts` endpoint
 * (`startAttempt` below), never inserted directly — so the frozen option ids used to prove
 * "wrong attempt" / "wrong attempt_question" rejection are ones a real client would
 * plausibly have seen, not test-only fixture data.
 */
function extractTokenFromVerifyUrl(verifyUrl: string): string {
  const token = new URL(verifyUrl).searchParams.get('token');
  if (!token) {
    throw new Error('verifyUrl missing token query param');
  }
  return token;
}

describe('PUT /attempts/{attemptId}/answers/{attemptQuestionId} (Testcontainers)', () => {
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
    const email = `attempt-answers-student-${studentCounter}@example.com`;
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

  /** Starts a real attempt (two questions: `single_choice` then `short_answer`, unshuffled)
   * through the real `POST /tests/{testId}/attempts` endpoint, for a fresh verified
   * student. Returns everything a PUT test needs to target either question. */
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

    const choiceQuestion = parsed.questions.find((q) => q.type === 'single_choice');
    const shortAnswerQuestion = parsed.questions.find((q) => q.type === 'short_answer');
    if (!choiceQuestion?.options || !shortAnswerQuestion) {
      throw new Error('expected one single_choice and one short_answer question');
    }

    return {
      token,
      testId: fixture.testId,
      attemptId: parsed.attemptId,
      choiceAttemptQuestionId: choiceQuestion.attemptQuestionId,
      optionIds: choiceQuestion.options.map((o) => o.id),
      shortAnswerAttemptQuestionId: shortAnswerQuestion.attemptQuestionId,
    };
  }

  function putAnswer(
    token: string,
    attemptId: string,
    attemptQuestionId: string,
    body: Record<string, unknown>,
    dateHeader?: string,
  ) {
    const req = request(app.getHttpServer())
      .put(`/v1/attempts/${attemptId}/answers/${attemptQuestionId}`)
      .set('Authorization', `Bearer ${token}`);
    if (dateHeader) {
      req.set('Date', dateHeader);
    }
    return req.send(body);
  }

  async function countAnswerRows(attemptQuestionId: string): Promise<number> {
    const [row] = await dbClient.db
      .select({ count: sql<number>`count(*)::int` })
      .from(attempt_answers)
      .where(eq(attempt_answers.attemptQuestionId, attemptQuestionId));
    return row?.count ?? 0;
  }

  it('204, and overwriting an existing answer replaces the row rather than adding a second one', async (context) => {
    if (!dockerAvailable) {
      context.skip();
      return;
    }
    const a = await startAttempt('overwrite');

    const first = await putAnswer(a.token, a.attemptId, a.choiceAttemptQuestionId, {
      selectedOptionIds: [a.optionIds[0]],
      textAnswer: null,
    });
    expect(first.status).toBe(204);
    expect(first.body).toEqual({});
    expect(await countAnswerRows(a.choiceAttemptQuestionId)).toBe(1);

    const [rowAfterFirst] = await dbClient.db
      .select({ selectedOptionIds: attempt_answers.selectedOptionIds })
      .from(attempt_answers)
      .where(eq(attempt_answers.attemptQuestionId, a.choiceAttemptQuestionId));
    expect(rowAfterFirst?.selectedOptionIds).toEqual([a.optionIds[0]]);

    // THE POINT: overwrite with the OTHER option — same row, not a second one.
    const second = await putAnswer(a.token, a.attemptId, a.choiceAttemptQuestionId, {
      selectedOptionIds: [a.optionIds[1]],
      textAnswer: null,
    });
    expect(second.status).toBe(204);
    expect(await countAnswerRows(a.choiceAttemptQuestionId)).toBe(1);

    const [rowAfterSecond] = await dbClient.db
      .select({ selectedOptionIds: attempt_answers.selectedOptionIds })
      .from(attempt_answers)
      .where(eq(attempt_answers.attemptQuestionId, a.choiceAttemptQuestionId));
    expect(rowAfterSecond?.selectedOptionIds).toEqual([a.optionIds[1]]);
  });

  it('204 for a short_answer question with free text and no selected options', async (context) => {
    if (!dockerAvailable) {
      context.skip();
      return;
    }
    const a = await startAttempt('shortanswer');

    const res = await putAnswer(a.token, a.attemptId, a.shortAnswerAttemptQuestionId, {
      selectedOptionIds: [],
      textAnswer: 'Parij',
    });
    expect(res.status).toBe(204);

    const [row] = await dbClient.db
      .select({
        textAnswer: attempt_answers.textAnswer,
        selectedOptionIds: attempt_answers.selectedOptionIds,
      })
      .from(attempt_answers)
      .where(eq(attempt_answers.attemptQuestionId, a.shortAnswerAttemptQuestionId));
    expect(row?.textAnswer).toBe('Parij');
    expect(row?.selectedOptionIds).toEqual([]);
  });

  it('410 ATTEMPT_DEADLINE_PASSED once the server-computed deadline has passed, ignoring a hostile Date header and even though status is still in_progress', async (context) => {
    if (!dockerAvailable) {
      context.skip();
      return;
    }
    const a = await startAttempt('deadline');

    // Simulate the sweep job (a later task) not having run yet: deadline_at is genuinely in
    // the past (but still after started_at, satisfying the deadline_after_start CHECK),
    // while status is still 'in_progress' in the database.
    await dbClient.db
      .update(test_attempts)
      .set({ deadlineAt: sql`${test_attempts.startedAt} + interval '1 millisecond'` })
      .where(eq(test_attempts.id, a.attemptId));

    const res = await putAnswer(
      a.token,
      a.attemptId,
      a.choiceAttemptQuestionId,
      { selectedOptionIds: [a.optionIds[0]], textAnswer: null },
      // A hostile client clock claiming the deadline has not arrived yet — AGENTS.md hard
      // rule 4 says this must have zero effect.
      new Date('2000-01-01T00:00:00Z').toUTCString(),
    );

    expect(res.status).toBe(410);
    expect(apiErrorEnvelopeSchema.parse(res.body).error.code).toBe(
      ErrorCode.ATTEMPT_DEADLINE_PASSED,
    );
    // THE POINT: rejected, not written.
    expect(await countAnswerRows(a.choiceAttemptQuestionId)).toBe(0);
  });

  it('409 ATTEMPT_ALREADY_SUBMITTED once the attempt has been submitted', async (context) => {
    if (!dockerAvailable) {
      context.skip();
      return;
    }
    const a = await startAttempt('submitted');

    await dbClient.db
      .update(test_attempts)
      .set({ status: 'submitted', scorePercent: '100.00', passed: true })
      .where(eq(test_attempts.id, a.attemptId));

    const res = await putAnswer(a.token, a.attemptId, a.choiceAttemptQuestionId, {
      selectedOptionIds: [a.optionIds[0]],
      textAnswer: null,
    });

    expect(res.status).toBe(409);
    expect(apiErrorEnvelopeSchema.parse(res.body).error.code).toBe(
      ErrorCode.ATTEMPT_ALREADY_SUBMITTED,
    );
  });

  it('400 VALIDATION_FAILED when an option id belongs to a different attempt', async (context) => {
    if (!dockerAvailable) {
      context.skip();
      return;
    }
    const a = await startAttempt('foreign-option-a');
    const b = await startAttempt('foreign-option-b');

    const res = await putAnswer(a.token, a.attemptId, a.choiceAttemptQuestionId, {
      // A real, frozen option id — just not one of THIS attempt_question's.
      selectedOptionIds: [b.optionIds[0]],
      textAnswer: null,
    });

    expect(res.status).toBe(400);
    expect(apiErrorEnvelopeSchema.parse(res.body).error.code).toBe(ErrorCode.VALIDATION_FAILED);
    expect(await countAnswerRows(a.choiceAttemptQuestionId)).toBe(0);
  });

  it('404 NOT_FOUND when attemptQuestionId belongs to a different attempt entirely (empty selectedOptionIds would otherwise look valid)', async (context) => {
    if (!dockerAvailable) {
      context.skip();
      return;
    }
    const a = await startAttempt('foreign-question-a');
    const b = await startAttempt('foreign-question-b');

    // b's attemptQuestionId is a REAL row — just not part of a's paper. An empty
    // selectedOptionIds alone would look like a valid short-answer write if this were not
    // checked independently of option-id membership.
    const res = await putAnswer(a.token, a.attemptId, b.choiceAttemptQuestionId, {
      selectedOptionIds: [],
      textAnswer: 'not mine to answer',
    });

    expect(res.status).toBe(404);
    expect(apiErrorEnvelopeSchema.parse(res.body).error.code).toBe(ErrorCode.NOT_FOUND);
    expect(await countAnswerRows(b.choiceAttemptQuestionId)).toBe(0);
  });

  it("404 NOT_FOUND writing to another student's attempt — does not reveal whether the attempt exists", async (context) => {
    if (!dockerAvailable) {
      context.skip();
      return;
    }
    const owner = await startAttempt('ownership-owner');
    const intruderToken = await signUpVerifiedStudent();

    const res = await putAnswer(intruderToken, owner.attemptId, owner.choiceAttemptQuestionId, {
      selectedOptionIds: [owner.optionIds[0]],
      textAnswer: null,
    });

    expect(res.status).toBe(404);
    expect(apiErrorEnvelopeSchema.parse(res.body).error.code).toBe(ErrorCode.NOT_FOUND);
    expect(await countAnswerRows(owner.choiceAttemptQuestionId)).toBe(0);
  });

  it('404 NOT_FOUND for a wholly unknown attemptId, same code as ownership mismatch', async (context) => {
    if (!dockerAvailable) {
      context.skip();
      return;
    }
    const token = await signUpVerifiedStudent();

    const res = await putAnswer(
      token,
      '00000000-0000-4000-8000-000000000000',
      '00000000-0000-4000-8000-000000000000',
      { selectedOptionIds: [], textAnswer: null },
    );

    expect(res.status).toBe(404);
    expect(apiErrorEnvelopeSchema.parse(res.body).error.code).toBe(ErrorCode.NOT_FOUND);
  });

  it('401 UNAUTHENTICATED without a session', async (context) => {
    if (!dockerAvailable) {
      context.skip();
      return;
    }
    const a = await startAttempt('unauth');

    const res = await request(app.getHttpServer())
      .put(`/v1/attempts/${a.attemptId}/answers/${a.choiceAttemptQuestionId}`)
      .send({ selectedOptionIds: [], textAnswer: null });

    expect(res.status).toBe(401);
    expect(apiErrorEnvelopeSchema.parse(res.body).error.code).toBe(ErrorCode.UNAUTHENTICATED);
  });
});
