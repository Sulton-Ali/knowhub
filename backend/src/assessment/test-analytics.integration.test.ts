import path from 'node:path';

import { getQueueToken } from '@nestjs/bullmq';
import { type INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { testAnalyticsResponseSchema } from '@knowhub/contracts';

import { AppModule } from '../app.module';
import { BETTER_AUTH } from '../auth/auth.constants';
import type { KnowHubAuth } from '../auth/create-better-auth';
import { AppConfigModule } from '../config/app-config.module';
import { validEnvFixture } from '../config/env.schema';
import { closeDbClient, createDbClient, type DbClient } from '../db/client';
import { seedDatabase } from '../db/seed';
import { question_banks, questions, tests } from '../db/schema/assessment.schema';
import { attempt_answers, attempt_questions, test_attempts } from '../db/schema/attempts.schema';
import { auth_user } from '../db/schema/auth.schema';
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

/**
 * T11 — `GET /tests/{testId}/analytics` (docs/05-API.md § Assessment — authoring), over
 * the real HTTP surface: the `@Auth('teacher')` guard, `assertTestOwner`'s plain
 * `403`/`404` (NOT the attempts existence-opaque carve-out), and the aggregation SQL
 * itself. `TestAnalyticsService`'s unit suite already pins the rounding/ordering
 * arithmetic against stubbed rows — what only Postgres can prove is that the actual
 * queries (the graded-status filter, the LEFT JOIN, `FILTER (WHERE …)`, `DISTINCT ON`)
 * produce those rows correctly.
 *
 * Fixtures write `test_attempts` / `attempt_questions` / `attempt_answers` directly,
 * bypassing the real attempt-start/submit/grading pipeline entirely — the analytics
 * repository never touches the option/short-answer-key tables that pipeline would
 * normally freeze, so nothing here seeds them either. This file is on
 * `scripts/guards.sh`'s `correctness_token_scoped_allowlist`: it writes
 * `attempt_answers.is_correct` directly (real grading normally writes it, not a test
 * fixture) to control exactly which rows WOULD move the aggregate if a status filter
 * bug let them in.
 */
describe('GET /tests/{testId}/analytics (Testcontainers)', () => {
  let infra: StartedInfraTestContainers | undefined;
  let dockerAvailable = false;
  let app: INestApplication;
  let auth: KnowHubAuth;
  let db: DbClient;
  let teacherToken: string;
  let teacherId: string;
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

    const migrationClient = createDbClient(process.env['DATABASE_URL']!);
    await migrate(migrationClient.db, { migrationsFolder: path.join(__dirname, '../../drizzle') });
    await seedDatabase(migrationClient);
    const [category] = await migrationClient.db
      .select({ id: categories.id })
      .from(categories)
      .limit(1);
    if (!category) {
      throw new Error('seed category missing');
    }
    categoryId = category.id;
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
      .compile();

    app = moduleRef.createNestApplication();
    app.useGlobalFilters(new ApiExceptionFilter());
    app.setGlobalPrefix('v1', { exclude: [...routesOutsideV1Prefix] });
    await app.init();

    auth = moduleRef.get(BETTER_AUTH);
    db = createDbClient(process.env['DATABASE_URL']!);

    async function signUpVerifiedTeacher(email: string, name: string): Promise<[string, string]> {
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
      await db.db
        .insert(teacher_profiles)
        .values({ userId, status: 'verified' })
        .onConflictDoUpdate({ target: teacher_profiles.userId, set: { status: 'verified' } });
      return [signIn.token, userId];
    }

    [teacherToken, teacherId] = await signUpVerifiedTeacher(
      'analytics-teacher@example.com',
      'Analytics Teacher',
    );
    [otherTeacherToken] = await signUpVerifiedTeacher(
      'analytics-other@example.com',
      'Other Analytics Teacher',
    );

    const [bank] = await db.db
      .insert(question_banks)
      .values({ ownerId: teacherId, categoryId, name: 'T11 analytics bank' })
      .returning({ id: question_banks.id });
    if (!bank) {
      throw new Error('question_banks insert returned no row');
    }
    bankId = bank.id;
  }, 180_000);

  afterAll(async () => {
    if (db) {
      await closeDbClient(db);
    }
    await app?.close();
    await infra?.stop();
  });

  let studentSuffix = 0;

  async function insertStudent(): Promise<string> {
    studentSuffix += 1;
    const id = `analytics-student-${studentSuffix}`;
    const [user] = await db.db
      .insert(auth_user)
      .values({ id, name: id, email: `${id}@example.com` })
      .returning({ id: auth_user.id });
    if (!user) {
      throw new Error(`failed to insert test student ${id}`);
    }
    return user.id;
  }

  async function insertTestRow(passScorePercent = '60.00'): Promise<string> {
    const [row] = await db.db
      .insert(tests)
      .values({
        authorId: teacherId,
        categoryId,
        originalLocale: 'uz',
        questionCount: 1,
        passScorePercent,
      })
      .returning({ id: tests.id });
    if (!row) {
      throw new Error('tests insert returned no row');
    }
    return row.id;
  }

  async function insertQuestionRow(): Promise<string> {
    const [row] = await db.db
      .insert(questions)
      .values({ bankId, authorId: teacherId, type: 'single_choice', points: 1 })
      .returning({ id: questions.id });
    if (!row) {
      throw new Error('questions insert returned no row');
    }
    return row.id;
  }

  async function insertAttempt(params: {
    testId: string;
    studentId: string;
    status: 'in_progress' | 'submitted' | 'expired' | 'abandoned';
    scorePercent?: string | null;
    passed?: boolean | null;
    startedAt?: Date;
  }): Promise<string> {
    const graded = params.status === 'submitted' || params.status === 'expired';
    const [row] = await db.db
      .insert(test_attempts)
      .values({
        testId: params.testId,
        userId: params.studentId,
        attemptNo: 1,
        status: params.status,
        locale: 'uz',
        pointsPossible: 1,
        startedAt: params.startedAt,
        scorePercent: graded ? (params.scorePercent ?? '0.00') : (params.scorePercent ?? null),
        passed: graded ? (params.passed ?? false) : (params.passed ?? null),
      })
      .returning({ id: test_attempts.id });
    if (!row) {
      throw new Error('test_attempts insert returned no row');
    }
    return row.id;
  }

  async function insertAttemptQuestion(params: {
    attemptId: string;
    questionId: string;
    sortOrder: number;
    prompt: string;
  }): Promise<string> {
    const [row] = await db.db
      .insert(attempt_questions)
      .values({
        attemptId: params.attemptId,
        questionId: params.questionId,
        sortOrder: params.sortOrder,
        pointsPossible: 1,
        prompt: params.prompt,
      })
      .returning({ id: attempt_questions.id });
    if (!row) {
      throw new Error('attempt_questions insert returned no row');
    }
    return row.id;
  }

  async function insertAttemptAnswer(params: {
    attemptId: string;
    attemptQuestionId: string;
    isCorrect: boolean;
  }): Promise<void> {
    await db.db.insert(attempt_answers).values({
      attemptId: params.attemptId,
      attemptQuestionId: params.attemptQuestionId,
      isCorrect: params.isCorrect,
      pointsAwarded: params.isCorrect ? 1 : 0,
    });
  }

  function getAnalytics(testId: string, token: string) {
    return request(app.getHttpServer())
      .get(`/v1/tests/${testId}/analytics`)
      .set('Authorization', `Bearer ${token}`);
  }

  it('excludes an in_progress attempt from every aggregate, even though it would visibly change the result if counted', async (context) => {
    if (!dockerAvailable) {
      context.skip();
      return;
    }

    const testId = await insertTestRow();
    const questionId = await insertQuestionRow();

    // The real, graded population: one submitted attempt, answered correctly.
    const gradedStudent = await insertStudent();
    const gradedAttemptId = await insertAttempt({
      testId,
      studentId: gradedStudent,
      status: 'submitted',
      scorePercent: '100.00',
      passed: true,
    });
    const gradedAttemptQuestionId = await insertAttemptQuestion({
      attemptId: gradedAttemptId,
      questionId,
      sortOrder: 0,
      prompt: 'graded prompt',
    });
    await insertAttemptAnswer({
      attemptId: gradedAttemptId,
      attemptQuestionId: gradedAttemptQuestionId,
      isCorrect: true,
    });

    // A decoy in_progress attempt, on the SAME question, marked WRONG and FAILED — if the
    // status filter widened to include it, attemptsGraded would go 1 -> 2, passRatePercent
    // 100 -> 50, and the question's correctRatePercent 100 -> 50. A silent no-op decoy
    // (e.g. one with no attempt_answers row) would pass this test for the wrong reason.
    const inProgressStudent = await insertStudent();
    const inProgressAttemptId = await insertAttempt({
      testId,
      studentId: inProgressStudent,
      status: 'in_progress',
      scorePercent: '0.00',
      passed: false,
    });
    const inProgressAttemptQuestionId = await insertAttemptQuestion({
      attemptId: inProgressAttemptId,
      questionId,
      sortOrder: 0,
      prompt: 'in-progress prompt',
    });
    await insertAttemptAnswer({
      attemptId: inProgressAttemptId,
      attemptQuestionId: inProgressAttemptQuestionId,
      isCorrect: false,
    });

    const res = await getAnalytics(testId, teacherToken);
    expect(res.status).toBe(200);
    expect(testAnalyticsResponseSchema.parse(res.body)).toEqual({
      testId,
      attemptsGraded: 1,
      attemptsPassed: 1,
      passRatePercent: 100,
      averageScorePercent: 100,
      questions: [
        {
          questionId,
          prompt: 'graded prompt',
          timesPresented: 1,
          timesAnswered: 1,
          timesCorrect: 1,
          correctRatePercent: 100,
        },
      ],
    });
  });

  it('excludes an abandoned attempt too', async (context) => {
    if (!dockerAvailable) {
      context.skip();
      return;
    }

    const testId = await insertTestRow();
    const questionId = await insertQuestionRow();

    const gradedStudent = await insertStudent();
    const gradedAttemptId = await insertAttempt({
      testId,
      studentId: gradedStudent,
      status: 'submitted',
      scorePercent: '100.00',
      passed: true,
    });
    const gradedAttemptQuestionId = await insertAttemptQuestion({
      attemptId: gradedAttemptId,
      questionId,
      sortOrder: 0,
      prompt: 'graded prompt',
    });
    await insertAttemptAnswer({
      attemptId: gradedAttemptId,
      attemptQuestionId: gradedAttemptQuestionId,
      isCorrect: true,
    });

    // `graded_has_score` does not constrain `abandoned` — score_percent/passed stay NULL,
    // same as the sweep's real escape hatch (04-DATA-MODEL.md § 7).
    const abandonedStudent = await insertStudent();
    const abandonedAttemptId = await insertAttempt({
      testId,
      studentId: abandonedStudent,
      status: 'abandoned',
      scorePercent: null,
      passed: null,
    });
    const abandonedAttemptQuestionId = await insertAttemptQuestion({
      attemptId: abandonedAttemptId,
      questionId,
      sortOrder: 0,
      prompt: 'abandoned prompt',
    });
    await insertAttemptAnswer({
      attemptId: abandonedAttemptId,
      attemptQuestionId: abandonedAttemptQuestionId,
      isCorrect: false,
    });

    const res = await getAnalytics(testId, teacherToken);
    expect(res.status).toBe(200);
    expect(res.body.attemptsGraded).toBe(1);
    expect(res.body.attemptsPassed).toBe(1);
    expect(res.body.passRatePercent).toBe(100);
    expect(res.body.questions).toEqual([
      {
        questionId,
        prompt: 'graded prompt',
        timesPresented: 1,
        timesAnswered: 1,
        timesCorrect: 1,
        correctRatePercent: 100,
      },
    ]);
  });

  it('includes an expired attempt in the graded population, same as submitted', async (context) => {
    if (!dockerAvailable) {
      context.skip();
      return;
    }

    const testId = await insertTestRow();
    const questionId = await insertQuestionRow();

    // `expired` is graded — the sweep grades a timed-out attempt identically to a real
    // submit (docs/05-API.md submit precedence, row 4/5) — so it must count exactly like
    // `submitted`, not be silently dropped by a status filter narrowed to `submitted` only.
    const expiredStudent = await insertStudent();
    const expiredAttemptId = await insertAttempt({
      testId,
      studentId: expiredStudent,
      status: 'expired',
      scorePercent: '100.00',
      passed: true,
    });
    const expiredAttemptQuestionId = await insertAttemptQuestion({
      attemptId: expiredAttemptId,
      questionId,
      sortOrder: 0,
      prompt: 'expired prompt',
    });
    await insertAttemptAnswer({
      attemptId: expiredAttemptId,
      attemptQuestionId: expiredAttemptQuestionId,
      isCorrect: true,
    });

    const res = await getAnalytics(testId, teacherToken);
    expect(res.status).toBe(200);
    expect(testAnalyticsResponseSchema.parse(res.body)).toEqual({
      testId,
      attemptsGraded: 1,
      attemptsPassed: 1,
      passRatePercent: 100,
      averageScorePercent: 100,
      questions: [
        {
          questionId,
          prompt: 'expired prompt',
          timesPresented: 1,
          timesAnswered: 1,
          timesCorrect: 1,
          correctRatePercent: 100,
        },
      ],
    });
  });

  it('returns 200 with null rates, not zeros, for a test with no graded attempts', async (context) => {
    if (!dockerAvailable) {
      context.skip();
      return;
    }

    const testId = await insertTestRow();

    const res = await getAnalytics(testId, teacherToken);
    expect(res.status).toBe(200);
    expect(testAnalyticsResponseSchema.parse(res.body)).toEqual({
      testId,
      attemptsGraded: 0,
      attemptsPassed: 0,
      passRatePercent: null,
      averageScorePercent: null,
      questions: [],
    });
  });

  it('keeps a never-answered question in the array with timesAnswered 0 and a null rate, and samples the prompt from the most recently started attempt', async (context) => {
    if (!dockerAvailable) {
      context.skip();
      return;
    }

    const testId = await insertTestRow();
    const questionId = await insertQuestionRow();

    const earlierStudent = await insertStudent();
    const earlierAttemptId = await insertAttempt({
      testId,
      studentId: earlierStudent,
      status: 'submitted',
      scorePercent: '0.00',
      passed: false,
      startedAt: new Date('2026-01-01T00:00:00.000Z'),
    });
    await insertAttemptQuestion({
      attemptId: earlierAttemptId,
      questionId,
      sortOrder: 0,
      prompt: 'older prompt wording',
    });
    // Deliberately no attempt_answers row — this question was presented but never answered.

    const laterStudent = await insertStudent();
    const laterAttemptId = await insertAttempt({
      testId,
      studentId: laterStudent,
      status: 'submitted',
      scorePercent: '0.00',
      passed: false,
      startedAt: new Date('2026-01-02T00:00:00.000Z'),
    });
    await insertAttemptQuestion({
      attemptId: laterAttemptId,
      questionId,
      sortOrder: 0,
      prompt: 'newer prompt wording',
    });
    // Also unanswered, so this question's timesAnswered stays 0 across both attempts.

    const res = await getAnalytics(testId, teacherToken);
    expect(res.status).toBe(200);
    expect(res.body.questions).toEqual([
      {
        questionId,
        // The LATER attempt's frozen prompt, not the earlier one — docs/05-API.md: "the
        // most recently started graded attempt that presented that question".
        prompt: 'newer prompt wording',
        timesPresented: 2,
        timesAnswered: 0,
        timesCorrect: 0,
        correctRatePercent: null,
      },
    ]);
  });

  it("returns 403 NOT_OWNER for another teacher's test and 404 NOT_FOUND for a missing test — distinguishably, unlike the attempts carve-out", async (context) => {
    if (!dockerAvailable) {
      context.skip();
      return;
    }

    const otherTeacherRes = await request(app.getHttpServer())
      .post('/v1/question-banks')
      .set('Authorization', `Bearer ${otherTeacherToken}`)
      .send({ categoryId, name: 'other teacher bank' });
    expect(otherTeacherRes.status).toBe(201);

    const otherTestRes = await request(app.getHttpServer())
      .post('/v1/tests')
      .set('Authorization', `Bearer ${otherTeacherToken}`)
      .send({
        categoryId,
        originalLocale: 'uz',
        questionCount: 1,
        translations: [{ locale: 'uz', title: 'other teacher test' }],
      });
    expect(otherTestRes.status).toBe(201);
    const otherTestId = otherTestRes.body.id as string;

    // Wrong owner: the endpoint tells the caller the test EXISTS (403), unlike the
    // attempts existence-opaque carve-out (docs/05-API.md § Authorization) — asserted
    // explicitly so this documented divergence is never "fixed" into a 404 by mistake.
    const wrongOwnerRes = await getAnalytics(otherTestId, teacherToken);
    expect(wrongOwnerRes.status).toBe(403);
    expect(wrongOwnerRes.body.error.code).toBe('NOT_OWNER');

    // A missing id gets the SAME 404 a wrong owner would get on an attempt — but here,
    // unlike attempts, only the missing-id case reaches it.
    const missingRes = await getAnalytics('00000000-0000-4000-8000-000000000000', teacherToken);
    expect(missingRes.status).toBe(404);
    expect(missingRes.body.error.code).toBe('NOT_FOUND');

    // The two are distinguishable from the caller's side, by design, here.
    expect(wrongOwnerRes.status).not.toBe(missingRes.status);
  });

  it('orders questions hardest first, with null-rate questions last', async (context) => {
    if (!dockerAvailable) {
      context.skip();
      return;
    }

    const testId = await insertTestRow();
    const hardQuestionId = await insertQuestionRow();
    const midQuestionId = await insertQuestionRow();
    const neverAnsweredQuestionId = await insertQuestionRow();

    const student1 = await insertStudent();
    const attempt1Id = await insertAttempt({
      testId,
      studentId: student1,
      status: 'submitted',
      scorePercent: '50.00',
      passed: false,
    });
    const attempt1Hard = await insertAttemptQuestion({
      attemptId: attempt1Id,
      questionId: hardQuestionId,
      sortOrder: 0,
      prompt: 'hard prompt',
    });
    await insertAttemptAnswer({
      attemptId: attempt1Id,
      attemptQuestionId: attempt1Hard,
      isCorrect: false,
    });
    const attempt1Mid = await insertAttemptQuestion({
      attemptId: attempt1Id,
      questionId: midQuestionId,
      sortOrder: 1,
      prompt: 'mid prompt',
    });
    await insertAttemptAnswer({
      attemptId: attempt1Id,
      attemptQuestionId: attempt1Mid,
      isCorrect: true,
    });
    await insertAttemptQuestion({
      attemptId: attempt1Id,
      questionId: neverAnsweredQuestionId,
      sortOrder: 2,
      prompt: 'never answered prompt',
    });

    const student2 = await insertStudent();
    const attempt2Id = await insertAttempt({
      testId,
      studentId: student2,
      status: 'submitted',
      scorePercent: '0.00',
      passed: false,
    });
    const attempt2Hard = await insertAttemptQuestion({
      attemptId: attempt2Id,
      questionId: hardQuestionId,
      sortOrder: 0,
      prompt: 'hard prompt',
    });
    await insertAttemptAnswer({
      attemptId: attempt2Id,
      attemptQuestionId: attempt2Hard,
      isCorrect: false,
    });
    const attempt2Mid = await insertAttemptQuestion({
      attemptId: attempt2Id,
      questionId: midQuestionId,
      sortOrder: 1,
      prompt: 'mid prompt',
    });
    await insertAttemptAnswer({
      attemptId: attempt2Id,
      attemptQuestionId: attempt2Mid,
      isCorrect: false,
    });
    await insertAttemptQuestion({
      attemptId: attempt2Id,
      questionId: neverAnsweredQuestionId,
      sortOrder: 2,
      prompt: 'never answered prompt',
    });

    const res = await getAnalytics(testId, teacherToken);
    expect(res.status).toBe(200);
    // hard: 0/2 = 0% — hardest. mid: 1/2 = 50%. neverAnswered: 0/0 = null — last, whatever
    // its questionId would otherwise sort as.
    expect(res.body.questions.map((q: { questionId: string }) => q.questionId)).toEqual([
      hardQuestionId,
      midQuestionId,
      neverAnsweredQuestionId,
    ]);
    expect(
      res.body.questions.map((q: { correctRatePercent: number | null }) => q.correctRatePercent),
    ).toEqual([0, 50, null]);
  });

  it('computes passRatePercent and averageScorePercent from fractional stored scores without re-rounding', async (context) => {
    if (!dockerAvailable) {
      context.skip();
      return;
    }

    // A fractional pass threshold on the test itself, and three fractional stored scores
    // — the exact shape of the earlier rounding regression this phase already hit once.
    const testId = await insertTestRow('66.67');

    const student1 = await insertStudent();
    await insertAttempt({
      testId,
      studentId: student1,
      status: 'submitted',
      scorePercent: '10.00',
      passed: false,
    });
    const student2 = await insertStudent();
    await insertAttempt({
      testId,
      studentId: student2,
      status: 'submitted',
      scorePercent: '20.00',
      passed: false,
    });
    const student3 = await insertStudent();
    await insertAttempt({
      testId,
      studentId: student3,
      status: 'submitted',
      scorePercent: '35.00',
      passed: true,
    });

    const res = await getAnalytics(testId, teacherToken);
    expect(res.status).toBe(200);
    expect(res.body.attemptsGraded).toBe(3);
    expect(res.body.attemptsPassed).toBe(1);
    // 1 / 3 * 100 = 33.333... -> 33.33
    expect(res.body.passRatePercent).toBe(33.33);
    // (10 + 20 + 35) / 3 = 21.666... -> 21.67, rounded exactly once.
    expect(res.body.averageScorePercent).toBe(21.67);
  });
});
