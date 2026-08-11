import path from 'node:path';

import { getQueueToken } from '@nestjs/bullmq';
import { type INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { eq, sql } from 'drizzle-orm';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import {
  ErrorCode,
  TEXT_ANSWER_MAX_LENGTH,
  apiErrorEnvelopeSchema,
  attemptStartResponseSchema,
  validationFailedDetailsSchema,
  type QuestionType,
} from '@knowhub/contracts';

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

  /** Starts a real attempt over a pool of the given types (one question per type, in
   * order, unshuffled) — for shape-rejection and same-attempt/different-question tests
   * that need more than the fixed single_choice + short_answer pair `startAttempt` gives. */
  async function startAttemptCustom(suffix: string, questionTypeCycle: QuestionType[]) {
    const fixture = await seedAttemptStartTest(dbClient, {
      suffix,
      poolSize: questionTypeCycle.length,
      questionCount: questionTypeCycle.length,
      shuffleQuestions: false,
      questionTypeCycle,
    });
    const token = await signUpVerifiedStudent();

    const res = await request(app.getHttpServer())
      .post(`/v1/tests/${fixture.testId}/attempts`)
      .set('Authorization', `Bearer ${token}`)
      .set('Accept-Language', 'uz')
      .send();
    expect(res.status).toBe(201);
    const parsed = attemptStartResponseSchema.parse(res.body);

    return {
      token,
      testId: fixture.testId,
      attemptId: parsed.attemptId,
      questions: parsed.questions,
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

  it('204 for a multi_choice question with SEVERAL options — both ids persist, which is the row T6 partial credit will grade', async (context) => {
    if (!dockerAvailable) {
      context.skip();
      return;
    }
    // The cardinality rule rejects >1 option for single_choice/true_false only. multi_choice
    // must still accept a genuine multi-select, and both ids must survive the write intact —
    // unit coverage of validateAnswerShape does not prove the array reaches the column.
    const a = await startAttemptCustom('multi-persist', ['multi_choice']);
    const question = a.questions[0];
    if (question?.type !== 'multi_choice' || !question.options || question.options.length < 2) {
      throw new Error('expected a multi_choice question with at least two frozen options');
    }
    const chosen = [question.options[0]!.id, question.options[1]!.id];

    const res = await putAnswer(a.token, a.attemptId, question.attemptQuestionId, {
      selectedOptionIds: chosen,
      textAnswer: null,
    });
    expect(res.status).toBe(204);

    const [row] = await dbClient.db
      .select({ selectedOptionIds: attempt_answers.selectedOptionIds })
      .from(attempt_answers)
      .where(eq(attempt_answers.attemptQuestionId, question.attemptQuestionId));
    expect(row?.selectedOptionIds).toEqual(chosen);
    expect(await countAnswerRows(question.attemptQuestionId)).toBe(1);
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

  it('409 ATTEMPT_NOT_IN_PROGRESS once the attempt has been submitted — not ATTEMPT_ALREADY_SUBMITTED, whose catalogue meaning is idempotent replay', async (context) => {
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
      ErrorCode.ATTEMPT_NOT_IN_PROGRESS,
    );
    expect(await countAnswerRows(a.choiceAttemptQuestionId)).toBe(0);
  });

  it('409 ATTEMPT_NOT_IN_PROGRESS, not 410, for a submitted attempt whose deadline has ALSO passed — pins the precedence order in docs/05-API.md', async (context) => {
    if (!dockerAvailable) {
      context.skip();
      return;
    }
    // THE POINT: both conditions are true at once — status is `submitted` (the ONLY
    // terminal status the precedence table maps to 409; `expired`/`abandoned` are both 410
    // regardless of the deadline) AND deadline_at is in the past — and the precedence table
    // (docs/05-API.md, "Writes only ever land on an in_progress attempt...") says the
    // status guard wins here, ahead of the deadline re-check. A service that re-checked the
    // deadline before the status guard would answer 410 here instead.
    const a = await startAttempt('submitted-past-deadline');

    await dbClient.db
      .update(test_attempts)
      .set({
        status: 'submitted',
        scorePercent: '100.00',
        passed: true,
        deadlineAt: sql`${test_attempts.startedAt} + interval '1 millisecond'`,
      })
      .where(eq(test_attempts.id, a.attemptId));

    const res = await putAnswer(a.token, a.attemptId, a.choiceAttemptQuestionId, {
      selectedOptionIds: [a.optionIds[0]],
      textAnswer: null,
    });

    expect(res.status).toBe(409);
    expect(apiErrorEnvelopeSchema.parse(res.body).error.code).toBe(
      ErrorCode.ATTEMPT_NOT_IN_PROGRESS,
    );
    expect(await countAnswerRows(a.choiceAttemptQuestionId)).toBe(0);
  });

  it("410 ATTEMPT_DEADLINE_PASSED for an untimed, abandoned attempt — owner ruling: abandoned is the sweep's escape hatch for a timed-out attempt it could not grade, same student as expired", async (context) => {
    if (!dockerAvailable) {
      context.skip();
      return;
    }
    // Untimed on purpose (deadline_at IS NULL), so the deadline re-check CANNOT produce this
    // 410 — the only route to it is the status mapping under test, isolating it from step 3.
    const a = await startAttempt('abandoned-untimed', null);

    // Unlike `expired`, `abandoned` is NOT constrained by `graded_has_score`
    // (04-DATA-MODEL.md) — it may carry a NULL score, so no score/passed fields here.
    await dbClient.db
      .update(test_attempts)
      .set({ status: 'abandoned' })
      .where(eq(test_attempts.id, a.attemptId));

    const res = await putAnswer(a.token, a.attemptId, a.choiceAttemptQuestionId, {
      selectedOptionIds: [a.optionIds[0]],
      textAnswer: null,
    });

    expect(res.status).toBe(410);
    expect(apiErrorEnvelopeSchema.parse(res.body).error.code).toBe(
      ErrorCode.ATTEMPT_DEADLINE_PASSED,
    );
    expect(await countAnswerRows(a.choiceAttemptQuestionId)).toBe(0);
  });

  it('410 ATTEMPT_DEADLINE_PASSED for an expired attempt — the sweep job must not change what a timed-out student is told', async (context) => {
    if (!dockerAvailable) {
      context.skip();
      return;
    }
    // Untimed on purpose (deadline_at IS NULL), so the deadline re-check CANNOT produce this
    // 410 — the only route to it is the status mapping under test. Owner ruling 2026-08-09:
    // a student whose time ran out sees ATTEMPT_DEADLINE_PASSED whether or not attempts.sweep
    // has ticked. If 'expired' were folded into the general ATTEMPT_NOT_IN_PROGRESS guard,
    // this asserts 410 and gets 409.
    const a = await startAttempt('expired-untimed', null);

    // `expired` is a GRADED terminal state — the `graded_has_score` CHECK requires a score
    // and a pass flag alongside it, because attempts.sweep grades an expired attempt rather
    // than merely marking it. Setting the status alone violates the constraint.
    await dbClient.db
      .update(test_attempts)
      .set({ status: 'expired', scorePercent: '0.00', passed: false })
      .where(eq(test_attempts.id, a.attemptId));

    const res = await putAnswer(a.token, a.attemptId, a.choiceAttemptQuestionId, {
      selectedOptionIds: [a.optionIds[0]],
      textAnswer: null,
    });

    expect(res.status).toBe(410);
    expect(apiErrorEnvelopeSchema.parse(res.body).error.code).toBe(
      ErrorCode.ATTEMPT_DEADLINE_PASSED,
    );
    expect(await countAnswerRows(a.choiceAttemptQuestionId)).toBe(0);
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

  it('400 VALIDATION_FAILED when an option id belongs to a DIFFERENT question in the SAME attempt', async (context) => {
    if (!dockerAvailable) {
      context.skip();
      return;
    }
    // THE POINT: findAttemptQuestionOptionIds scopes by BOTH attemptId and
    // attemptQuestionId — a regression that widened it to key off attemptId alone (i.e.
    // "any option frozen anywhere in this attempt") would pass every other test in this
    // file, because every other cross-question case here also crosses attempts.
    const a = await startAttemptCustom('same-attempt-diff-question', [
      'single_choice',
      'single_choice',
    ]);
    const [q0, q1] = a.questions;
    if (!q0?.options || !q1?.options) {
      throw new Error('expected two single_choice questions');
    }

    const res = await putAnswer(a.token, a.attemptId, q1.attemptQuestionId, {
      selectedOptionIds: [q0.options[0]!.id],
      textAnswer: null,
    });

    expect(res.status).toBe(400);
    expect(apiErrorEnvelopeSchema.parse(res.body).error.code).toBe(ErrorCode.VALIDATION_FAILED);
    expect(await countAnswerRows(q1.attemptQuestionId)).toBe(0);
  });

  it('400 VALIDATION_FAILED: single_choice rejects more than one selected option, and a duplicate, in one response', async (context) => {
    if (!dockerAvailable) {
      context.skip();
      return;
    }
    const a = await startAttemptCustom('shape-too-many', ['single_choice']);
    const [q0] = a.questions;
    if (!q0?.options) {
      throw new Error('expected a single_choice question');
    }
    const optionId = q0.options[0]!.id;

    const res = await putAnswer(a.token, a.attemptId, q0.attemptQuestionId, {
      selectedOptionIds: [optionId, optionId],
      textAnswer: null,
    });

    expect(res.status).toBe(400);
    const body = apiErrorEnvelopeSchema.parse(res.body);
    expect(body.error.code).toBe(ErrorCode.VALIDATION_FAILED);
    const { fields } = validationFailedDetailsSchema.parse(body.error.details);
    expect(fields).toEqual(
      expect.arrayContaining([
        { path: 'selectedOptionIds', code: 'DUPLICATE_OPTION' },
        { path: 'selectedOptionIds', code: 'TOO_MANY_OPTIONS' },
      ]),
    );
    expect(await countAnswerRows(q0.attemptQuestionId)).toBe(0);
  });

  it('400 VALIDATION_FAILED: a non-null textAnswer on a choice-type question is rejected', async (context) => {
    if (!dockerAvailable) {
      context.skip();
      return;
    }
    const a = await startAttemptCustom('shape-textanswer', ['single_choice']);
    const [q0] = a.questions;
    if (!q0) {
      throw new Error('expected a single_choice question');
    }

    const res = await putAnswer(a.token, a.attemptId, q0.attemptQuestionId, {
      selectedOptionIds: [],
      textAnswer: 'this is not a short_answer question',
    });

    expect(res.status).toBe(400);
    const body = apiErrorEnvelopeSchema.parse(res.body);
    expect(body.error.code).toBe(ErrorCode.VALIDATION_FAILED);
    expect(validationFailedDetailsSchema.parse(body.error.details).fields).toEqual([
      { path: 'textAnswer', code: 'INVALID_FOR_TYPE' },
    ]);
    expect(await countAnswerRows(q0.attemptQuestionId)).toBe(0);
  });

  // docs/05-API.md § Answer upsert — `textAnswer` is at most 2000 characters. Sent to a
  // short_answer question so the 400 and the absent row together prove the bound runs
  // before the database write — `PUT` never normalises (normalisation is a SQL expression
  // in the grading transaction, not something this endpoint does).
  it('400 VALIDATION_FAILED: a textAnswer over the 2000-character bound is rejected before the database write', async (context) => {
    if (!dockerAvailable) {
      context.skip();
      return;
    }
    const a = await startAttempt('shape-textanswer-too-long');

    const res = await putAnswer(a.token, a.attemptId, a.shortAnswerAttemptQuestionId, {
      selectedOptionIds: [],
      textAnswer: 'a'.repeat(TEXT_ANSWER_MAX_LENGTH + 1),
    });

    expect(res.status).toBe(400);
    const body = apiErrorEnvelopeSchema.parse(res.body);
    expect(body.error.code).toBe(ErrorCode.VALIDATION_FAILED);
    expect(validationFailedDetailsSchema.parse(body.error.details).fields).toEqual([
      { path: 'textAnswer', code: 'TOO_BIG' },
    ]);
    expect(await countAnswerRows(a.shortAnswerAttemptQuestionId)).toBe(0);
  });

  // The inclusive edge, end to end: exactly 2000 is a normal answer and is stored. Pinned
  // opposite the case above so an off-by-one in either direction fails a test.
  it('204: a textAnswer of exactly 2000 characters is accepted and stored', async (context) => {
    if (!dockerAvailable) {
      context.skip();
      return;
    }
    const a = await startAttempt('shape-textanswer-at-bound');

    const res = await putAnswer(a.token, a.attemptId, a.shortAnswerAttemptQuestionId, {
      selectedOptionIds: [],
      textAnswer: 'a'.repeat(TEXT_ANSWER_MAX_LENGTH),
    });

    expect(res.status).toBe(204);
    expect(await countAnswerRows(a.shortAnswerAttemptQuestionId)).toBe(1);

    // Not just the row count — a truncating write would still leave exactly one row.
    const [row] = await dbClient.db
      .select({ textAnswer: attempt_answers.textAnswer })
      .from(attempt_answers)
      .where(eq(attempt_answers.attemptQuestionId, a.shortAnswerAttemptQuestionId));
    expect(row?.textAnswer?.length).toBe(TEXT_ANSWER_MAX_LENGTH);
  });

  it('400 VALIDATION_FAILED: an over-length textAnswer on a choice-type question reports TOO_BIG together with INVALID_FOR_TYPE, not just the first violation found', async (context) => {
    if (!dockerAvailable) {
      context.skip();
      return;
    }
    const a = await startAttemptCustom('shape-textanswer-too-long-and-invalid-type', [
      'single_choice',
    ]);
    const [q0] = a.questions;
    if (!q0) {
      throw new Error('expected a single_choice question');
    }

    const res = await putAnswer(a.token, a.attemptId, q0.attemptQuestionId, {
      selectedOptionIds: [],
      textAnswer: 'a'.repeat(TEXT_ANSWER_MAX_LENGTH + 1),
    });

    expect(res.status).toBe(400);
    const body = apiErrorEnvelopeSchema.parse(res.body);
    expect(body.error.code).toBe(ErrorCode.VALIDATION_FAILED);
    const { fields } = validationFailedDetailsSchema.parse(body.error.details);
    expect(fields).toEqual(
      expect.arrayContaining([
        { path: 'textAnswer', code: 'TOO_BIG' },
        { path: 'textAnswer', code: 'INVALID_FOR_TYPE' },
      ]),
    );
    expect(await countAnswerRows(q0.attemptQuestionId)).toBe(0);
  });

  it('400 VALIDATION_FAILED: a non-empty selectedOptionIds on short_answer is rejected BY RULE, even with a syntactically valid option id', async (context) => {
    if (!dockerAvailable) {
      context.skip();
      return;
    }
    // Two questions so there is a real, frozen option id to send — proving this is rejected
    // by the type rule itself, not merely because the id fails membership (short_answer's
    // own frozen option set is always empty, so a naive membership-only check would reject
    // this too, for the wrong reason).
    const a = await startAttempt('shape-shortanswer-options');

    const res = await putAnswer(a.token, a.attemptId, a.shortAnswerAttemptQuestionId, {
      selectedOptionIds: [a.optionIds[0]],
      textAnswer: 'Parij',
    });

    expect(res.status).toBe(400);
    const body = apiErrorEnvelopeSchema.parse(res.body);
    expect(body.error.code).toBe(ErrorCode.VALIDATION_FAILED);
    expect(validationFailedDetailsSchema.parse(body.error.details).fields).toEqual([
      { path: 'selectedOptionIds', code: 'INVALID_FOR_TYPE' },
    ]);
    expect(await countAnswerRows(a.shortAnswerAttemptQuestionId)).toBe(0);
  });

  it('400 VALIDATION_FAILED for a non-UUID option id — reported by the schema, not by the membership check that would also reject it', async (context) => {
    if (!dockerAvailable) {
      context.skip();
      return;
    }
    const a = await startAttempt('malformed-non-uuid');

    const res = await putAnswer(a.token, a.attemptId, a.choiceAttemptQuestionId, {
      selectedOptionIds: ['not-a-uuid'],
      textAnswer: null,
    });

    expect(res.status).toBe(400);
    const body = apiErrorEnvelopeSchema.parse(res.body);
    expect(body.error.code).toBe(ErrorCode.VALIDATION_FAILED);
    const { fields } = validationFailedDetailsSchema.parse(body.error.details);
    // Asserting `fields.length > 0` alone would NOT pin the controller's safeParse: delete
    // that block and this payload still 400s, because the option-membership check rejects
    // 'not-a-uuid' too. The two are distinguishable by path — Zod reports the offending
    // ARRAY ELEMENT (`selectedOptionIds.0`), while the membership check reports the bare
    // field with code INVALID_OPTION. Only the schema can produce an indexed path.
    expect(fields.map((field) => field.path)).toContain('selectedOptionIds.0');
    expect(fields.map((field) => field.code)).not.toContain('INVALID_OPTION');
    expect(await countAnswerRows(a.choiceAttemptQuestionId)).toBe(0);
  });

  it('400 VALIDATION_FAILED for a body missing required fields entirely — the safeParse block is the ONLY thing between an arbitrary JSON body and body.selectedOptionIds.length', async (context) => {
    if (!dockerAvailable) {
      context.skip();
      return;
    }
    // There is no global ValidationPipe (main.ts registers only the exception filter), so
    // without the controller's own safeParse this `{}` reaches the service as-is and
    // `body.selectedOptionIds.length` throws a raw TypeError — a 500, not a documented 400.
    const a = await startAttempt('malformed-empty-body');

    const res = await putAnswer(a.token, a.attemptId, a.choiceAttemptQuestionId, {});

    expect(res.status).toBe(400);
    const body = apiErrorEnvelopeSchema.parse(res.body);
    expect(body.error.code).toBe(ErrorCode.VALIDATION_FAILED);
    const { fields } = validationFailedDetailsSchema.parse(body.error.details);
    expect(fields.length).toBeGreaterThan(0);
    expect(await countAnswerRows(a.choiceAttemptQuestionId)).toBe(0);
  });

  it('400 VALIDATION_FAILED for an unknown extra key — strictObject rejects it', async (context) => {
    if (!dockerAvailable) {
      context.skip();
      return;
    }
    const a = await startAttempt('malformed-extra-key');

    const res = await putAnswer(a.token, a.attemptId, a.choiceAttemptQuestionId, {
      selectedOptionIds: [],
      textAnswer: null,
      somethingUnexpected: 'nope',
    });

    expect(res.status).toBe(400);
    const body = apiErrorEnvelopeSchema.parse(res.body);
    expect(body.error.code).toBe(ErrorCode.VALIDATION_FAILED);
    const { fields } = validationFailedDetailsSchema.parse(body.error.details);
    expect(fields.length).toBeGreaterThan(0);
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

  it("404 NOT_FOUND writing to another student's EXPIRED attempt — ownership beats the deadline/status guards, not just the in_progress case above (docs/05-API.md precedence table, row 1)", async (context) => {
    if (!dockerAvailable) {
      context.skip();
      return;
    }
    // THE POINT: the ownership check above only exercises an `in_progress` attempt. If
    // ownership were checked AFTER the status/deadline guards instead of before them, an
    // intruder targeting someone else's non-in_progress attempt would get 410
    // ATTEMPT_DEADLINE_PASSED (or 409) instead of 404 — leaking both that the attempt id
    // exists and what state it is in. `expired` is the sharpest case: it is a GRADED
    // terminal state (like the 410 test above), so a misordered check has somewhere to go
    // (410) rather than erroring on missing score fields.
    const owner = await startAttempt('ownership-expired-owner', null);
    await dbClient.db
      .update(test_attempts)
      .set({ status: 'expired', scorePercent: '0.00', passed: false })
      .where(eq(test_attempts.id, owner.attemptId));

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
