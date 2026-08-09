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
import { attempt_questions, test_attempts } from '../db/schema/attempts.schema';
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
import { AttemptsRepository } from './attempts.repository';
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
  let attemptsRepository: AttemptsRepository;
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
    attemptsRepository = moduleRef.get(AttemptsRepository);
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

    // Shuffled ON (the default — no shuffleQuestions override) gives this fixture broader,
    // end-to-end coverage of the identical-paper guarantee across a realistic, non-identity
    // question order. It is NOT the ORDER BY pin, though: the shuffle is an unseeded
    // `Math.random` over 4 questions (attempt-sampling.ts), so roughly 1 run in 24 draws the
    // identity permutation, at which point a dropped `.orderBy(asc(attempt_questions.sortOrder))`
    // (attempts.repository.ts) would measure fully green here by luck alone — and even on a
    // non-identity draw, "rows come back in the joined relation's order" absent that ORDER BY
    // is a Postgres plan artefact, not a guarantee. The deterministic pin for this ORDER BY is
    // the dedicated test below ("findAttemptPaper orders by attempt_questions.sort_order..."),
    // which overwrites sort_order directly instead of relying on shuffle luck or query plan.
    const fixture = await seedAttemptStartTest(dbClient, {
      suffix: 'identical',
      poolSize: 4,
      questionCount: 4,
      timeLimitSeconds: 600,
      questionTypeCycle: ['single_choice', 'multi_choice', 'true_false', 'short_answer'],
    });
    const token = await signUpVerifiedStudent();

    const beforeStart = Date.now();
    const startRes = await request(app.getHttpServer())
      .post(`/v1/tests/${fixture.testId}/attempts`)
      .set('Authorization', `Bearer ${token}`)
      .set('Accept-Language', 'uz')
      .send();
    expect(startRes.status).toBe(201);
    const started = attemptStartResponseSchema.parse(startRes.body);

    const beforeFirstResume = Date.now();
    const firstResumeRes = await resume(token, started.attemptId);
    const afterFirstResume = Date.now();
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

    // This ascending-sortOrder check is redundant with the echo assertion above, not an
    // independent pin: `started.questions` comes from attempt start's in-memory response
    // array (attempts-start.service.ts), not a second database read, so there is no second
    // read for the echo assertion above to lose an ORDER BY in sympathy with. Kept anyway
    // as a direct, cheap sanity check that sortOrder itself is ascending and free of
    // duplicates.
    const sortOrders = firstResume.questions.map((question) => question.sortOrder);
    expect(sortOrders).toEqual([...sortOrders].sort((a, b) => a - b));
    expect(new Set(sortOrders).size).toBe(sortOrders.length);

    // Sanity bounds only. These three do NOT catch a frozen echo of `startedAt`: with ±1000ms
    // slack and a start/resume gap of a few milliseconds, an echoed `startedAt` satisfies all
    // of them. What actually pins freshness is the strict increase between two resumes
    // asserted further down — keep that one if these ever get trimmed.
    const firstServerTimeMs = new Date(firstResume.serverTime).getTime();
    expect(firstServerTimeMs).toBeGreaterThanOrEqual(beforeStart - 1000);
    expect(firstServerTimeMs).toBeGreaterThanOrEqual(beforeFirstResume - 1000);
    expect(firstServerTimeMs).toBeLessThanOrEqual(afterFirstResume + 1000);

    const beforeSecondResume = Date.now();
    const secondResumeRes = await resume(token, started.attemptId);
    const afterSecondResume = Date.now();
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

    // serverTime ADVANCES between two resumes — a client rendering a countdown from this
    // value must see real time pass, not the same instant (or startedAt) forever.
    const secondServerTimeMs = new Date(secondResume.serverTime).getTime();
    expect(secondServerTimeMs).toBeGreaterThanOrEqual(beforeSecondResume - 1000);
    expect(secondServerTimeMs).toBeLessThanOrEqual(afterSecondResume + 1000);
    expect(secondServerTimeMs).toBeGreaterThan(firstServerTimeMs);
  });

  it('findAttemptPaper orders by attempt_questions.sort_order, not insertion order or query plan', async (context) => {
    if (!dockerAvailable) {
      context.skip();
      return;
    }

    // Deterministic pin for the `.orderBy(asc(attempt_questions.sortOrder))` in
    // findAttemptPaper (attempts.repository.ts) — see the comment on the identical-paper
    // test above for why relying on the shuffle fixture there is not enough. Start with
    // shuffling OFF, so sort_order 0..3 matches insertion order, then overwrite sort_order
    // to the REVERSE permutation — a divergence from insertion order created deliberately,
    // not left to an unseeded shuffle draw. If the ORDER BY is dropped, a plain table scan
    // over rows nobody moved returns them in insertion order, which by construction is now
    // the wrong order — so this fails regardless of shuffle luck or query plan.
    const fixture = await seedAttemptStartTest(dbClient, {
      suffix: 'sortorderpin',
      poolSize: 4,
      questionCount: 4,
      shuffleQuestions: false,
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

    const reversedAttemptQuestionIds = [...started.questions]
      .reverse()
      .map((question) => question.attemptQuestionId);
    for (const [newSortOrder, attemptQuestionId] of reversedAttemptQuestionIds.entries()) {
      await dbClient.db
        .update(attempt_questions)
        .set({ sortOrder: newSortOrder })
        .where(eq(attempt_questions.id, attemptQuestionId));
    }

    const paper = await attemptsRepository.findAttemptPaper(started.attemptId);

    expect(paper.map((question) => question.id)).toEqual(reversedAttemptQuestionIds);
    expect(paper.map((question) => question.sortOrder)).toEqual([0, 1, 2, 3]);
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

  it('answers stay ordered by the PAPER (sort_order), not by answered_at — re-answering an earlier question must not reorder the array on the next resume', async (context) => {
    if (!dockerAvailable) {
      context.skip();
      return;
    }

    const fixture = await seedAttemptStartTest(dbClient, {
      suffix: 'answerorder',
      poolSize: 2,
      questionCount: 2,
      shuffleQuestions: false,
      questionTypeCycle: ['single_choice', 'single_choice'],
    });
    const token = await signUpVerifiedStudent();

    const startRes = await request(app.getHttpServer())
      .post(`/v1/tests/${fixture.testId}/attempts`)
      .set('Authorization', `Bearer ${token}`)
      .set('Accept-Language', 'uz')
      .send();
    const started = attemptStartResponseSchema.parse(startRes.body);
    const [q0, q1] = started.questions;
    if (!q0?.options || !q1?.options) {
      throw new Error('expected two single_choice questions in sort_order 0, 1');
    }

    async function putAnswer(attemptQuestionId: string, optionId: string) {
      const res = await request(app.getHttpServer())
        .put(`/v1/attempts/${started.attemptId}/answers/${attemptQuestionId}`)
        .set('Authorization', `Bearer ${token}`)
        .send({ selectedOptionIds: [optionId], textAnswer: null });
      expect(res.status).toBe(204);
    }

    // Answer q0 (sort_order 0) first, then q1 (sort_order 1) — answered_at order matches
    // sort_order here, so this alone would pass even with the pre-fix answered_at ordering.
    await putAnswer(q0.attemptQuestionId, q0.options[0]!.id);
    await putAnswer(q1.attemptQuestionId, q1.options[0]!.id);

    const firstResumed = attemptResumeResponseSchema.parse(
      (await resume(token, started.attemptId)).body,
    );
    expect(firstResumed.answers.map((a) => a.attemptQuestionId)).toEqual([
      q0.attemptQuestionId,
      q1.attemptQuestionId,
    ]);

    // THE POINT: re-answer q0 (the EARLIER question) — its answered_at now becomes the
    // MOST RECENT of the two, which would flip the order under answered_at-based sorting.
    await putAnswer(q0.attemptQuestionId, q0.options[1]!.id);

    const secondResumed = attemptResumeResponseSchema.parse(
      (await resume(token, started.attemptId)).body,
    );
    // Still sort_order [q0, q1] — the paper's order, unaffected by which one was
    // re-answered or when.
    expect(secondResumed.answers.map((a) => a.attemptQuestionId)).toEqual([
      q0.attemptQuestionId,
      q1.attemptQuestionId,
    ]);
    expect(secondResumed.answers).toEqual([
      {
        attemptQuestionId: q0.attemptQuestionId,
        selectedOptionIds: [q0.options[1]!.id],
        textAnswer: null,
      },
      {
        attemptQuestionId: q1.attemptQuestionId,
        selectedOptionIds: [q1.options[0]!.id],
        textAnswer: null,
      },
    ]);
  });

  it('resume is status-agnostic: a SUBMITTED attempt still resumes with 200, the identical paper, and no extra keys', async (context) => {
    if (!dockerAvailable) {
      context.skip();
      return;
    }

    const fixture = await seedAttemptStartTest(dbClient, {
      suffix: 'submitted',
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

    await dbClient.db
      .update(test_attempts)
      .set({ status: 'submitted', scorePercent: '100.00', passed: true })
      .where(eq(test_attempts.id, started.attemptId));

    const res = await resume(token, started.attemptId);
    expect(res.status).toBe(200);
    const resumed = attemptResumeResponseSchema.parse(res.body);

    expect(resumed.questions).toEqual(started.questions);
    expect(resumed.answers).toEqual([]);
    // No extra key (e.g. a leaked grading result) shows up just because status changed.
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
  });

  // docs/05-API.md's status-agnostic resume promise names three statuses — submitted,
  // expired AND abandoned — and the owner ruling on ownership (2026-08-09) just made
  // `abandoned` diverge between endpoints (410 on an answer write, 200 here on resume).
  // Pinning only `submitted` above would let a later "helpful" narrowing to
  // `in_progress`-or-`submitted` slip through unnoticed. `attempt_questions.sortOrder`
  // check and the strict response schemas below both re-confirm no answer key, no
  // correctness flag, and no explanation leaks for these statuses either — `z.strictObject`
  // (packages/contracts/src/attempts.ts) throws on parse if any of those show up.
  it('resume is status-agnostic: an EXPIRED attempt still resumes with 200, the identical paper, and no extra keys', async (context) => {
    if (!dockerAvailable) {
      context.skip();
      return;
    }

    const fixture = await seedAttemptStartTest(dbClient, {
      suffix: 'expired',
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

    // `graded_has_score` (db/schema/attempts.schema.ts) requires a score on `expired`, same
    // as `submitted` — unlike `abandoned` below, which the CHECK does not cover.
    await dbClient.db
      .update(test_attempts)
      .set({ status: 'expired', scorePercent: '100.00', passed: true })
      .where(eq(test_attempts.id, started.attemptId));

    const res = await resume(token, started.attemptId);
    expect(res.status).toBe(200);
    const resumed = attemptResumeResponseSchema.parse(res.body);

    expect(resumed.questions).toEqual(started.questions);
    expect(resumed.answers).toEqual([]);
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
  });

  it('resume is status-agnostic: an ABANDONED attempt still resumes with 200, the identical paper, and no extra keys', async (context) => {
    if (!dockerAvailable) {
      context.skip();
      return;
    }

    const fixture = await seedAttemptStartTest(dbClient, {
      suffix: 'abandoned',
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

    // `abandoned` means the sweep ran past deadline but could not grade it
    // (docs/04-DATA-MODEL.md's definition) — score and passed stay NULL, which
    // `graded_has_score` allows only because `abandoned` is not in its status list.
    await dbClient.db
      .update(test_attempts)
      .set({ status: 'abandoned' })
      .where(eq(test_attempts.id, started.attemptId));

    const res = await resume(token, started.attemptId);
    expect(res.status).toBe(200);
    const resumed = attemptResumeResponseSchema.parse(res.body);

    expect(resumed.questions).toEqual(started.questions);
    expect(resumed.answers).toEqual([]);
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
