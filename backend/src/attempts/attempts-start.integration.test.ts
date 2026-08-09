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
import {
  attempt_question_answer_keys,
  attempt_question_options,
  attempt_questions,
  test_attempts,
} from '../db/schema/attempts.schema';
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
import { OPTION_COUNT_BY_TYPE, seedAttemptStartTest } from './attempts-test-fixtures';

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
 *
 * `countFrozenRows` below proves the freeze actually wrote something, not just that the
 * 201 body and the `test_attempts` row count look right — a `count(*)::int` per table,
 * joined via `attempt_question_id`/`attempt_id`, never selects a secret column, so it
 * stays inside this file's own non-allow-listed guarantee.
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

  /** A signed-up but never-verified student — for the EMAIL_NOT_VERIFIED path. Sign-up
   * itself already returns a usable session token (see auth-email-flow.integration.test.ts). */
  async function signUpUnverifiedStudent(): Promise<string> {
    studentCounter += 1;
    const email = `attempt-start-student-unverified-${studentCounter}@example.com`;
    const signUp = await auth.api.signUpEmail({
      body: { name: 'Attempt Student', email, password: 'ValidPass123!' } as never,
      headers: new Headers(),
    });
    if (!signUp.token) {
      throw new Error('signUpEmail returned no token');
    }
    return signUp.token;
  }

  /** Row counts for the frozen snapshot, joined via `attempt_question_id`/`attempt_id` —
   * proves the freeze wrote rows without selecting a secret column (item B, 2026-08-08
   * re-review). */
  async function countFrozenRows(
    attemptId: string,
  ): Promise<{ attemptQuestions: number; options: number; answerKeys: number }> {
    const [attemptQuestionsCount] = await dbClient.db
      .select({ count: sql<number>`count(*)::int` })
      .from(attempt_questions)
      .where(eq(attempt_questions.attemptId, attemptId));

    const [optionsCount] = await dbClient.db
      .select({ count: sql<number>`count(*)::int` })
      .from(attempt_question_options)
      .innerJoin(
        attempt_questions,
        eq(attempt_question_options.attemptQuestionId, attempt_questions.id),
      )
      .where(eq(attempt_questions.attemptId, attemptId));

    const [answerKeysCount] = await dbClient.db
      .select({ count: sql<number>`count(*)::int` })
      .from(attempt_question_answer_keys)
      .innerJoin(
        attempt_questions,
        eq(attempt_question_answer_keys.attemptQuestionId, attempt_questions.id),
      )
      .where(eq(attempt_questions.attemptId, attemptId));

    return {
      attemptQuestions: attemptQuestionsCount?.count ?? 0,
      options: optionsCount?.count ?? 0,
      answerKeys: answerKeysCount?.count ?? 0,
    };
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

    // THE POINT (item B, 2026-08-08 re-review): the freeze actually wrote rows, not just
    // a 201 body that looks right. A count(*) per table, joined via attempt_question_id/
    // attempt_id — no secret column named anywhere.
    const counts = await countFrozenRows(parsed.attemptId);
    expect(counts.attemptQuestions).toBe(2);
    expect(counts.options).toBe(fixture.expectedOptionRowCount);
    expect(counts.answerKeys).toBe(fixture.expectedAnswerKeyRowCount);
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

  it('403 EMAIL_NOT_VERIFIED for a signed-up but unverified student', async (context) => {
    if (!dockerAvailable || !dbClient) {
      context.skip();
      return;
    }

    const fixture = await seedAttemptStartTest(dbClient, {
      suffix: 'unverified',
      poolSize: 2,
      questionCount: 2,
    });
    const token = await signUpUnverifiedStudent();

    const res = await request(app.getHttpServer())
      .post(`/v1/tests/${fixture.testId}/attempts`)
      .set('Authorization', `Bearer ${token}`)
      .set('Accept-Language', 'uz')
      .send();

    expect(res.status).toBe(403);
    expect(apiErrorEnvelopeSchema.parse(res.body).error.code).toBe(ErrorCode.EMAIL_NOT_VERIFIED);
  });

  it('422 MAX_ATTEMPTS_REACHED on the second start once max_attempts is 1', async (context) => {
    if (!dockerAvailable || !dbClient) {
      context.skip();
      return;
    }

    const fixture = await seedAttemptStartTest(dbClient, {
      suffix: 'maxattempts',
      poolSize: 2,
      questionCount: 2,
      maxAttempts: 1,
    });
    const token = await signUpVerifiedStudent();

    const first = await request(app.getHttpServer())
      .post(`/v1/tests/${fixture.testId}/attempts`)
      .set('Authorization', `Bearer ${token}`)
      .set('Accept-Language', 'uz')
      .send();
    expect(first.status).toBe(201);

    const second = await request(app.getHttpServer())
      .post(`/v1/tests/${fixture.testId}/attempts`)
      .set('Authorization', `Bearer ${token}`)
      .set('Accept-Language', 'uz')
      .send();

    expect(second.status).toBe(422);
    expect(apiErrorEnvelopeSchema.parse(second.body).error.code).toBe(
      ErrorCode.MAX_ATTEMPTS_REACHED,
    );
  });

  it('422 POOL_TOO_SMALL when the pool is smaller than questionCount', async (context) => {
    if (!dockerAvailable || !dbClient) {
      context.skip();
      return;
    }

    const fixture = await seedAttemptStartTest(dbClient, {
      suffix: 'poolsmall',
      poolSize: 1,
      questionCount: 2,
    });
    const token = await signUpVerifiedStudent();

    const res = await request(app.getHttpServer())
      .post(`/v1/tests/${fixture.testId}/attempts`)
      .set('Authorization', `Bearer ${token}`)
      .set('Accept-Language', 'uz')
      .send();

    expect(res.status).toBe(422);
    expect(apiErrorEnvelopeSchema.parse(res.body).error.code).toBe(ErrorCode.POOL_TOO_SMALL);
  });

  it('an inactive question is excluded from the sampled paper (owner ruling, 2026-08-08)', async (context) => {
    if (!dockerAvailable || !dbClient) {
      context.skip();
      return;
    }

    // 3 pool questions, the last one deactivated. Selection (which questions get sampled)
    // is ALWAYS random when pool.length > questionCount — attempt-sampling.ts's own header
    // says so, and `shuffleQuestions: false` below only controls display ORDER, not
    // selection. With the is_active filter working, the pool the sampler actually sees is
    // 2 (the active ones), so selection is trivially deterministic regardless of rng. With
    // the filter reverted, the sampler would see all 3 and pick a genuine random 2-of-3 —
    // which excludes the inactive question by chance roughly a third of the time even when
    // the filter is broken, making an unpinned re-run of this test an unreliable regression
    // check (verified: 200k simulated trials of the real algorithm land at ~33%). Math.random
    // is pinned here (restored in `finally`) so the sampler's OWN random-selection step is
    // deterministic for both outcomes: with the filter working, the pinned draw still lands
    // on the 2 active questions (any draw would, since sample size == active pool size);
    // with the filter reverted, the pinned draw is confirmed (by direct simulation of this
    // exact rng — see the PR) to select the inactive question every time, so a regression
    // here is red on every run, not eventually.
    const randomSpy = vi.spyOn(Math, 'random').mockReturnValue(0);
    try {
      const fixture = await seedAttemptStartTest(dbClient, {
        suffix: 'inactive-excluded',
        poolSize: 3,
        questionCount: 2,
        shuffleQuestions: false,
        inactiveIndices: [2],
      });
      const token = await signUpVerifiedStudent();

      const res = await request(app.getHttpServer())
        .post(`/v1/tests/${fixture.testId}/attempts`)
        .set('Authorization', `Bearer ${token}`)
        .set('Accept-Language', 'uz')
        .send();

      expect(res.status).toBe(201);
      const parsed = attemptStartResponseSchema.parse(res.body);
      expect(parsed.questions).toHaveLength(2);

      // The response never echoes the live questionId, only the frozen prompt — so the
      // inactive question's identity is proven present/absent via its (unique) prompt text.
      const returnedPrompts = parsed.questions.map((q) => q.prompt).sort();
      expect(returnedPrompts).toEqual(
        [fixture.questionPrompts[0]!, fixture.questionPrompts[1]!].sort(),
      );
      expect(returnedPrompts).not.toContain(fixture.questionPrompts[2]!);
    } finally {
      randomSpy.mockRestore();
    }
  });

  it('422 POOL_TOO_SMALL when the ACTIVE pool falls below questionCount, even though the raw pool would be enough', async (context) => {
    if (!dockerAvailable || !dbClient) {
      context.skip();
      return;
    }

    // THE POINT (owner ruling, 2026-08-08): 2 raw pool rows, 1 deactivated -> only 1
    // ACTIVE question, short of questionCount=2. A pool-size check counting the raw row
    // count instead of the active count would let this through and silently sample a
    // 1-question paper instead of rejecting it.
    const fixture = await seedAttemptStartTest(dbClient, {
      suffix: 'inactive-poolsmall',
      poolSize: 2,
      questionCount: 2,
      inactiveIndices: [1],
    });
    const token = await signUpVerifiedStudent();

    const res = await request(app.getHttpServer())
      .post(`/v1/tests/${fixture.testId}/attempts`)
      .set('Authorization', `Bearer ${token}`)
      .set('Accept-Language', 'uz')
      .send();

    expect(res.status).toBe(422);
    expect(apiErrorEnvelopeSchema.parse(res.body).error.code).toBe(ErrorCode.POOL_TOO_SMALL);
  });

  it('422 TEST_NOT_AVAILABLE before availableFrom', async (context) => {
    if (!dockerAvailable || !dbClient) {
      context.skip();
      return;
    }

    const fixture = await seedAttemptStartTest(dbClient, {
      suffix: 'window',
      poolSize: 2,
      questionCount: 2,
      availableFrom: new Date(Date.now() + 24 * 60 * 60 * 1000),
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

  it('422 TEST_NOT_AVAILABLE after availableTo (window already closed)', async (context) => {
    if (!dockerAvailable || !dbClient) {
      context.skip();
      return;
    }

    const fixture = await seedAttemptStartTest(dbClient, {
      suffix: 'window-closed',
      poolSize: 2,
      questionCount: 2,
      availableTo: new Date(Date.now() - 24 * 60 * 60 * 1000),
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

  it('untimed test: deadlineAt is null', async (context) => {
    if (!dockerAvailable || !dbClient) {
      context.skip();
      return;
    }

    const fixture = await seedAttemptStartTest(dbClient, {
      suffix: 'untimed',
      poolSize: 2,
      questionCount: 2,
      timeLimitSeconds: null,
    });
    const token = await signUpVerifiedStudent();

    const res = await request(app.getHttpServer())
      .post(`/v1/tests/${fixture.testId}/attempts`)
      .set('Authorization', `Bearer ${token}`)
      .set('Accept-Language', 'uz')
      .send();

    expect(res.status).toBe(201);
    const parsed = attemptStartResponseSchema.parse(res.body);
    expect(parsed.deadlineAt).toBeNull();
    // Also the raw wire value — nullable, never simply absent from the JSON.
    expect(res.body.deadlineAt).toBeNull();
  });

  it('translationFallback is true for every question when the requested locale is unavailable', async (context) => {
    if (!dockerAvailable || !dbClient) {
      context.skip();
      return;
    }

    // The fixture seeds uz-only translations (tests.original_locale = 'uz'); requesting
    // 'ru' has no direct match, so every question falls back to the test's original
    // locale. This is the ONLY place this suite pins translationFallback = true — every
    // other test here only ever proves the (less interesting) false case.
    const fixture = await seedAttemptStartTest(dbClient, {
      suffix: 'fallback',
      poolSize: 2,
      questionCount: 2,
    });
    const token = await signUpVerifiedStudent();

    const res = await request(app.getHttpServer())
      .post(`/v1/tests/${fixture.testId}/attempts`)
      .set('Authorization', `Bearer ${token}`)
      .set('Accept-Language', 'ru')
      .send();

    expect(res.status).toBe(201);
    const parsed = attemptStartResponseSchema.parse(res.body);
    expect(parsed.questions).toHaveLength(2);
    for (const question of parsed.questions) {
      expect(question.translationFallback).toBe(true);
    }
  });

  it('freezes all four question types with the correct row counts', async (context) => {
    if (!dockerAvailable || !dbClient) {
      context.skip();
      return;
    }

    const fixture = await seedAttemptStartTest(dbClient, {
      suffix: 'alltypes',
      poolSize: 4,
      questionCount: 4,
      shuffleQuestions: false,
      questionTypeCycle: ['single_choice', 'multi_choice', 'true_false', 'short_answer'],
    });
    const token = await signUpVerifiedStudent();

    const res = await request(app.getHttpServer())
      .post(`/v1/tests/${fixture.testId}/attempts`)
      .set('Authorization', `Bearer ${token}`)
      .set('Accept-Language', 'uz')
      .send();

    expect(res.status).toBe(201);
    const parsed = attemptStartResponseSchema.parse(res.body);
    expect(parsed.questions).toHaveLength(4);
    expect(new Set(parsed.questions.map((q) => q.type))).toEqual(
      new Set(['single_choice', 'multi_choice', 'true_false', 'short_answer']),
    );

    // THE POINT (item 6, 2026-08-09 re-review): the RESPONSE side per type, not just the
    // DB row counts below. `attemptQuestionSchema.options` is `.optional()`, so a strict
    // parse alone would accept a multi_choice or true_false question with no options at
    // all — only asserting the exact length per type catches that. short_answer must OMIT
    // the `options` key entirely (docs/05-API.md: "never an empty array standing in for
    // it"), checked on the raw wire body, not just the parsed value.
    for (const question of parsed.questions) {
      if (question.type === 'short_answer') {
        expect(question.options).toBeUndefined();
      } else {
        expect(question.options).toHaveLength(OPTION_COUNT_BY_TYPE[question.type]);
      }
    }
    const shortAnswerRaw = res.body.questions.find(
      (q: { type: string }) => q.type === 'short_answer',
    );
    expect(Object.keys(shortAnswerRaw)).not.toContain('options');

    // THE POINT (items B + D, 2026-08-08 re-review): every type actually froze, in the
    // right quantity — not just that the pool contained one of each. poolSize ===
    // questionCount here, so the whole pool is sampled and expectedOptionRowCount /
    // expectedAnswerKeyRowCount (computed by the fixture from OPTION_COUNT_BY_TYPE) are
    // exact, not just a lower bound.
    const counts = await countFrozenRows(parsed.attemptId);
    expect(counts.attemptQuestions).toBe(4);
    expect(counts.options).toBe(fixture.expectedOptionRowCount);
    expect(counts.answerKeys).toBe(fixture.expectedAnswerKeyRowCount);
  });
});
