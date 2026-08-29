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
  attemptReviewResponseSchema,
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
import { tests } from '../db/schema/assessment.schema';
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
import { seedAttemptStartTest, seedQuestionExplanation } from './attempts-test-fixtures';

/**
 * `GET /attempts/{attemptId}/review` end to end, through the real controller/service stack
 * (T9, docs/05-API.md § Assessment — taking a test; ADR-007). Deliberately NOT on any
 * `scripts/guards.sh` allow-list — same discipline as the other attempt HTTP suites:
 * fixture seeding that legitimately needs an answer key lives in `attempts-test-fixtures.ts`
 * (allow-listed) instead, so the grep guard stays live over every assertion here.
 *
 * `AttemptsReviewService`'s precedence table and the reveal gate's first layer are pinned
 * with stubs in `attempts-review.service.test.ts` — that is where "the answer key is never
 * ASKED FOR" is provable, since HTTP cannot tell a clean 409 from a 409 with a leaked read
 * behind it. This file proves the other half: that the whole stack, against real Postgres,
 * actually produces those statuses and those bodies.
 *
 * Every attempt is started through the REAL `POST /tests/{testId}/attempts` endpoint and
 * graded through the REAL `POST /attempts/{id}/submit`, never inserted directly — the only
 * direct writes are the three states no endpoint can reach on demand (a past deadline, an
 * `abandoned` status, and a test's reveal setting).
 */
function extractTokenFromVerifyUrl(verifyUrl: string): string {
  const token = new URL(verifyUrl).searchParams.get('token');
  if (!token) {
    throw new Error('verifyUrl missing token query param');
  }
  return token;
}

describe('GET /attempts/{attemptId}/review (Testcontainers)', () => {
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
    const email = `attempt-review-student-${studentCounter}@example.com`;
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

  /**
   * A real attempt over a two-question paper — one `single_choice`, then one
   * `short_answer` — for a fresh verified student. Only the FIRST question is answered, on
   * purpose: the second is the "student never answered it" row of the review, which grading
   * writes no `attempt_answers` row for at all.
   */
  async function startAttempt(suffix: string, timeLimitSeconds: number | null = 600) {
    const fixture = await seedAttemptStartTest(dbClient, {
      suffix,
      poolSize: 2,
      questionCount: 2,
      shuffleQuestions: false,
      shuffleOptions: false,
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

    const [choice, short] = parsed.questions;
    if (!choice || !short) {
      throw new Error('expected a two-question paper');
    }

    return {
      token,
      suffix,
      testId: fixture.testId,
      attemptId: parsed.attemptId,
      answeredQuestionId: choice.attemptQuestionId,
      unansweredQuestionId: short.attemptQuestionId,
      chosenOptionId: choice.options?.[0]?.id ?? '',
    };
  }

  async function answerFirstQuestion(a: Awaited<ReturnType<typeof startAttempt>>) {
    const res = await request(app.getHttpServer())
      .put(`/v1/attempts/${a.attemptId}/answers/${a.answeredQuestionId}`)
      .set('Authorization', `Bearer ${a.token}`)
      .send({ selectedOptionIds: [a.chosenOptionId], textAnswer: null });
    expect(res.status).toBe(204);
  }

  function submit(attemptId: string, token: string) {
    return request(app.getHttpServer())
      .post(`/v1/attempts/${attemptId}/submit`)
      .set('Authorization', `Bearer ${token}`)
      .set('Idempotency-Key', randomUUID())
      .send();
  }

  function review(attemptId: string, token?: string) {
    const req = request(app.getHttpServer()).get(`/v1/attempts/${attemptId}/review`);
    if (token !== undefined) {
      req.set('Authorization', `Bearer ${token}`);
    }
    return req.send();
  }

  /** The one state no endpoint reaches on demand: a deadline already in the past. The
   * `deadline_after_start` check forbids a deadline before the attempt's own start, so the
   * start moves back with it — the same technique the submit suite uses. */
  async function moveDeadlineIntoThePast(attemptId: string) {
    const deadlineAt = new Date(Date.now() - 60_000);
    await dbClient.db
      .update(test_attempts)
      .set({ deadlineAt, startedAt: new Date(deadlineAt.getTime() - 60 * 60 * 1000) })
      .where(eq(test_attempts.id, attemptId));
  }

  async function setReveal(
    testId: string,
    revealAnswers: 'never' | 'after_submit' | 'after_test_closes',
    availableTo: Date | null = null,
  ) {
    await dbClient.db.update(tests).set({ revealAnswers, availableTo }).where(eq(tests.id, testId));
  }

  it('200 on a submitted attempt: the documented body, an unanswered question included, and no award fields', async (context) => {
    if (!dockerAvailable) {
      context.skip();
      return;
    }
    const a = await startAttempt('graded');
    await answerFirstQuestion(a);
    await seedQuestionExplanation(dbClient, {
      attemptQuestionId: a.answeredQuestionId,
      locale: 'uz',
      explanation: 'Chunki shunday.',
    });
    const submitRes = await submit(a.attemptId, a.token);
    expect(submitRes.status).toBe(200);
    // T7: submit's OWN body carries `pointsEarned` and `newBadges` (both required/always
    // present on a graded body) — proves the two bodies genuinely differ in shape, rather
    // than the review endpoint coincidentally never being asked to include fields nobody
    // ever sent it.
    expect(Object.keys(submitRes.body)).toEqual(
      expect.arrayContaining(['pointsEarned', 'newBadges']),
    );

    const res = await review(a.attemptId, a.token);

    expect(res.status).toBe(200);
    const parsed = attemptReviewResponseSchema.parse(res.body);
    expect(parsed.attemptId).toBe(a.attemptId);
    expect(parsed.status).toBe('submitted');
    expect(parsed.pointsPossible).toBe(2);
    expect(parsed.review).toHaveLength(2);

    // The student never answered the second question, so grading wrote no row for it. It is
    // present anyway, via the paper, with an empty answer and no points.
    const unanswered = parsed.review.find(
      (item) => item.attemptQuestionId === a.unansweredQuestionId,
    );
    expect(unanswered).toMatchObject({ yourAnswer: [], pointsAwarded: 0 });

    const answered = parsed.review.find((item) => item.attemptQuestionId === a.answeredQuestionId);
    expect(answered?.yourAnswer).toEqual([a.chosenOptionId]);
    // The FROZEN prompt, never the live translation row `seedQuestionExplanation` writes
    // beside the explanation.
    expect(answered?.prompt).toBe(`T4 savol ${a.suffix}-0`);
    expect(answered?.explanation).toBe('Chunki shunday.');

    // Nothing that describes what submit AWARDED — a re-readable endpoint must not invite a
    // client to read a second GET as a second award (docs/05-API.md). Explicitly: no
    // `pointsEarned`, no `certificateCode`, no `newBadges` — the three fields T7 wired into
    // submit's response and NOT this one (docs/05-API.md § Assessment — taking a test,
    // "It deliberately does NOT carry pointsEarned, certificateCode or newBadges").
    expect(Object.keys(res.body).sort()).toEqual([
      'attemptId',
      'passed',
      'pointsAwarded',
      'pointsPossible',
      'review',
      'scorePercent',
      'status',
    ]);
    expect(res.body).not.toHaveProperty('pointsEarned');
    expect(res.body).not.toHaveProperty('certificateCode');
    expect(res.body).not.toHaveProperty('newBadges');
  });

  it('200 on an EXPIRED attempt — the timed-out student who can never reach submit again', async (context) => {
    if (!dockerAvailable) {
      context.skip();
      return;
    }
    // The whole reason this endpoint exists: submit on an expired attempt is 410 forever, so
    // before T9 a student whose time ran out could never see what they got wrong.
    const a = await startAttempt('expired');
    await answerFirstQuestion(a);
    await moveDeadlineIntoThePast(a.attemptId);
    expect((await submit(a.attemptId, a.token)).status).toBe(410);

    const res = await review(a.attemptId, a.token);

    expect(res.status).toBe(200);
    const parsed = attemptReviewResponseSchema.parse(res.body);
    expect(parsed.status).toBe('expired');
    // `graded_has_score` requires a real score for an expired attempt, and this is the only
    // place the student can now read it.
    expect(parsed.scorePercent).toBeGreaterThanOrEqual(0);
    expect(parsed.review).toHaveLength(2);
  });

  it('409 ATTEMPT_NOT_GRADED while the attempt is still in_progress', async (context) => {
    if (!dockerAvailable) {
      context.skip();
      return;
    }
    const a = await startAttempt('in-progress');

    const res = await review(a.attemptId, a.token);

    expect(res.status).toBe(409);
    expect(apiErrorEnvelopeSchema.parse(res.body).error.code).toBe(ErrorCode.ATTEMPT_NOT_GRADED);
    // The envelope's only top-level key is `error` — a 409 body structurally cannot carry a
    // review or a score alongside it.
    expect(Object.keys(res.body)).toEqual(['error']);
  });

  it('409 ATTEMPT_NOT_GRADED for an abandoned attempt with no score at all', async (context) => {
    if (!dockerAvailable) {
      context.skip();
      return;
    }
    // `abandoned` is the sweep's escape hatch for an attempt it could not grade;
    // `graded_has_score` does not constrain it, so there is genuinely nothing to review.
    const a = await startAttempt('abandoned');
    await dbClient.db
      .update(test_attempts)
      .set({ status: 'abandoned' })
      .where(eq(test_attempts.id, a.attemptId));

    const res = await review(a.attemptId, a.token);

    expect(res.status).toBe(409);
    expect(apiErrorEnvelopeSchema.parse(res.body).error.code).toBe(ErrorCode.ATTEMPT_NOT_GRADED);
  });

  it("404 NOT_FOUND for an attempt that is not the caller's — never a 403, never a review", async (context) => {
    if (!dockerAvailable) {
      context.skip();
      return;
    }
    const a = await startAttempt('wrong-owner');
    await answerFirstQuestion(a);
    expect((await submit(a.attemptId, a.token)).status).toBe(200);
    const otherToken = await signUpVerifiedStudent();

    const res = await review(a.attemptId, otherToken);

    expect(res.status).toBe(404);
    expect(apiErrorEnvelopeSchema.parse(res.body).error.code).toBe(ErrorCode.NOT_FOUND);
    // A 403 would confirm the attempt id exists to someone who does not own it.
    expect(Object.keys(res.body)).toEqual(['error']);
  });

  it('404 NOT_FOUND for an attempt id that does not exist — indistinguishable from the case above', async (context) => {
    if (!dockerAvailable) {
      context.skip();
      return;
    }
    const token = await signUpVerifiedStudent();

    const res = await review(randomUUID(), token);

    expect(res.status).toBe(404);
    expect(apiErrorEnvelopeSchema.parse(res.body).error.code).toBe(ErrorCode.NOT_FOUND);
  });

  it('401 UNAUTHENTICATED without a session', async (context) => {
    if (!dockerAvailable) {
      context.skip();
      return;
    }
    const a = await startAttempt('unauth');

    const res = await review(a.attemptId);

    expect(res.status).toBe(401);
    expect(apiErrorEnvelopeSchema.parse(res.body).error.code).toBe(ErrorCode.UNAUTHENTICATED);
  });

  it("reveal_answers 'after_submit' returns the correct answer as READABLE text, not the marking form", async (context) => {
    if (!dockerAvailable) {
      context.skip();
      return;
    }
    const a = await startAttempt('reveal-submit');
    await answerFirstQuestion(a);
    expect((await submit(a.attemptId, a.token)).status).toBe(200);
    await setReveal(a.testId, 'after_submit');

    const res = await review(a.attemptId, a.token);

    expect(res.status).toBe(200);
    const parsed = attemptReviewResponseSchema.parse(res.body);
    const short = parsed.review.find((item) => item.attemptQuestionId === a.unansweredQuestionId);
    // The teacher's readable key, exactly as typed — NOT the case-folded, accent-stripped
    // marking form (`javob${suffix}1`), which is unreadable as prose and would be shown to
    // the student mangled (docs/05-API.md, docs/04-DATA-MODEL.md § 6).
    expect(short?.correctAnswer).toEqual([`Javob ${a.suffix}-1`]);
  });

  it("reveal_answers 'never' withholds the key and the explanation, but still returns the student's own result", async (context) => {
    if (!dockerAvailable) {
      context.skip();
      return;
    }
    const a = await startAttempt('reveal-never');
    await answerFirstQuestion(a);
    await seedQuestionExplanation(dbClient, {
      attemptQuestionId: a.answeredQuestionId,
      locale: 'uz',
      explanation: 'MAXFIY-IZOH',
    });
    expect((await submit(a.attemptId, a.token)).status).toBe(200);
    await setReveal(a.testId, 'never');

    const res = await review(a.attemptId, a.token);

    expect(res.status).toBe(200);
    const parsed = attemptReviewResponseSchema.parse(res.body);
    for (const item of parsed.review) {
      expect(item.correctAnswer).toBeUndefined();
      expect(item.explanation).toBeUndefined();
    }
    expect(JSON.stringify(res.body)).not.toContain('MAXFIY-IZOH');
    expect(JSON.stringify(res.body)).not.toContain(`Javob ${a.suffix}`);
    // The gate covers those two fields ONLY — scores come back under `never` too.
    expect(parsed.scorePercent).toBeGreaterThanOrEqual(0);
    expect(typeof parsed.passed).toBe('boolean');
    expect(parsed.review).toHaveLength(2);
  });

  it("reveal_answers 'after_test_closes' withholds while the test is open and reveals once it has closed", async (context) => {
    if (!dockerAvailable) {
      context.skip();
      return;
    }
    const a = await startAttempt('reveal-closes');
    await answerFirstQuestion(a);
    expect((await submit(a.attemptId, a.token)).status).toBe(200);

    await setReveal(a.testId, 'after_test_closes', new Date(Date.now() + 60 * 60 * 1000));
    const stillOpen = attemptReviewResponseSchema.parse((await review(a.attemptId, a.token)).body);
    for (const item of stillOpen.review) {
      expect(item.correctAnswer).toBeUndefined();
    }

    await setReveal(a.testId, 'after_test_closes', new Date(Date.now() - 60 * 60 * 1000));
    const closed = attemptReviewResponseSchema.parse((await review(a.attemptId, a.token)).body);
    const short = closed.review.find((item) => item.attemptQuestionId === a.unansweredQuestionId);
    expect(short?.correctAnswer).toEqual([`Javob ${a.suffix}-1`]);
  });

  it("reveal_answers 'after_test_closes' with available_to IS NULL NEVER reveals", async (context) => {
    if (!dockerAvailable) {
      context.skip();
      return;
    }
    // A test set to reveal "after it closes" and then given no closing date never closes, so
    // it never reveals. Reading a missing end date as "already closed" would hand the teacher
    // the exact opposite of the setting they picked, and leak the key early and silently.
    const a = await startAttempt('reveal-no-close');
    await answerFirstQuestion(a);
    expect((await submit(a.attemptId, a.token)).status).toBe(200);
    await setReveal(a.testId, 'after_test_closes', null);

    const res = await review(a.attemptId, a.token);

    expect(res.status).toBe(200);
    const parsed = attemptReviewResponseSchema.parse(res.body);
    for (const item of parsed.review) {
      expect(item.correctAnswer).toBeUndefined();
    }
    expect(JSON.stringify(res.body)).not.toContain(`Javob ${a.suffix}`);
  });
});
