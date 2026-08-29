import { randomUUID } from 'node:crypto';
import path from 'node:path';

import { type INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { and, eq, sql } from 'drizzle-orm';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { teacherApplicationSchema, teacherApplicationsResponseSchema } from '@knowhub/contracts';

import { AppModule } from '../app.module';
import { BETTER_AUTH } from '../auth/auth.constants';
import type { KnowHubAuth } from '../auth/create-better-auth';
import { AppConfigModule } from '../config/app-config.module';
import { validEnvFixture } from '../config/env.schema';
import { closeDbClient, createDbClient, type DbClient } from '../db/client';
import {
  audit_log,
  teacher_applications,
  teacher_profiles,
  user_roles,
} from '../db/schema/identity.schema';
import { notifications } from '../db/schema/notifications.schema';
import { routesOutsideV1Prefix } from '../http-routes-outside-v1';
import { ApiExceptionFilter } from '../http/api-exception.filter';
import {
  isContainerRuntimeAvailable,
  startInfraTestContainers,
  type StartedInfraTestContainers,
} from '../testing/infra-containers';
import { IntegrationConfigModule } from '../testing/integration-config.module';

/**
 * Polls `predicate` until it is true — same shape as
 * `attempts-answers-lock.integration.test.ts`'s own helper of the same name, duplicated
 * locally rather than shared for the reason that file's header gives: this machinery has
 * nothing to say about the endpoint contract the rest of this file pins.
 */
async function waitUntil(
  predicate: () => boolean | Promise<boolean>,
  timeoutMs = 5000,
  intervalMs = 10,
): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (!(await predicate())) {
    if (Date.now() > deadline) {
      throw new Error('waitUntil: condition never became true within the timeout');
    }
    await new Promise((resolve) => setTimeout(resolve, intervalMs));
  }
}

/**
 * POSITIVE evidence that `count` distinct backends are really parked on a heavyweight lock
 * with a blocker — not a stopwatch guessing both HTTP calls "should" have reached their
 * `UPDATE` by now. Same `pg_stat_activity` query `attempts-answers-lock.integration.test.ts`
 * uses, generalised to a count because the race this file pins needs BOTH concurrent
 * `decide` calls queued on the same row lock at once, not just one.
 */
async function waitForBlockedCount(db: DbClient['db'], count: number): Promise<void> {
  await waitUntil(async () => {
    const blocked = await db.execute<{ pid: number }>(sql`
      SELECT pid
      FROM pg_stat_activity
      WHERE datname = current_database()
        AND wait_event_type = 'Lock'
        AND cardinality(pg_blocking_pids(pid)) > 0
    `);
    return blocked.rows.length >= count;
  });
}

/**
 * `POST /me/teacher-application`, `GET /moderation/applications`, `POST
 * /moderation/applications/{id}/decide` (docs/05-API.md § Moderation (admin panel)) over
 * the real HTTP surface — apply, list, approve, reject, the role-grant/teacher_profiles
 * side effects of approval, notifications, audit, authorization and the two design-choice
 * behaviours this task pinned (§ `TeacherApplicationsService`'s own header): `409
 * TEACHER_ALREADY_VERIFIED` for an already-verified reapply, and `status`-filterable
 * rather than "pending-first" listing.
 */
describe('Teacher applications — apply, list, decide (Testcontainers)', () => {
  let infra: StartedInfraTestContainers | undefined;
  let dockerAvailable = false;
  let app: INestApplication;
  let auth: KnowHubAuth;
  let db: DbClient;
  let moderatorToken: string;
  let moderatorId: string;

  beforeAll(async () => {
    dockerAvailable = await isContainerRuntimeAvailable();
    if (!dockerAvailable) {
      return;
    }

    infra = await startInfraTestContainers();
    Object.assign(process.env, validEnvFixture, infra.env);

    const migrationClient = createDbClient(process.env['DATABASE_URL']!);
    await migrate(migrationClient.db, { migrationsFolder: path.join(__dirname, '../../drizzle') });
    await closeDbClient(migrationClient);

    const moduleRef = await Test.createTestingModule({ imports: [AppModule] })
      .overrideModule(AppConfigModule)
      .useModule(IntegrationConfigModule.register())
      .compile();

    app = moduleRef.createNestApplication();
    app.useGlobalFilters(new ApiExceptionFilter());
    app.setGlobalPrefix('v1', { exclude: [...routesOutsideV1Prefix] });
    await app.init();

    auth = moduleRef.get(BETTER_AUTH);
    db = createDbClient(process.env['DATABASE_URL']!);

    async function signUp(email: string, name: string): Promise<[string, string]> {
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
      return [signIn.token, session!.user!.id];
    }

    [moderatorToken, moderatorId] = await signUp('teacher-apps-moderator@example.com', 'Moderator');
    await db.db.insert(user_roles).values({ userId: moderatorId, role: 'moderator' });
  }, 180_000);

  afterAll(async () => {
    if (db) {
      await closeDbClient(db);
    }
    await app?.close();
    await infra?.stop();
  });

  async function signUpStudent(email: string): Promise<[string, string]> {
    await auth.api.signUpEmail({
      body: { name: 'Student', email, password: 'ValidPass123!' } as never,
      headers: new Headers(),
    });
    const signIn = await auth.api.signInEmail({
      body: { email, password: 'ValidPass123!' },
      headers: new Headers(),
    });
    const session = await auth.api.getSession({
      headers: new Headers({ authorization: `Bearer ${signIn.token}` }),
    });
    return [signIn.token, session!.user!.id];
  }

  function apply(token: string, body: Record<string, unknown>) {
    return request(app.getHttpServer())
      .post('/v1/me/teacher-application')
      .set('Authorization', `Bearer ${token}`)
      .send(body);
  }

  function listApplications(token: string, query: Record<string, string> = {}) {
    return request(app.getHttpServer())
      .get('/v1/moderation/applications')
      .set('Authorization', `Bearer ${token}`)
      .query(query);
  }

  function decide(token: string, id: string, body: Record<string, unknown>) {
    return request(app.getHttpServer())
      .post(`/v1/moderation/applications/${id}/decide`)
      .set('Authorization', `Bearer ${token}`)
      .send(body);
  }

  const applyBody = () => ({
    motivation: 'I want to teach algebra to high schoolers.',
    credentials: 'MSc Mathematics, 5 years tutoring experience.',
    subjectIds: [randomUUID()],
  });

  it('full flow: student applies, moderator lists and approves — user_roles, teacher_profiles, application, notification and audit all reflect it', async (context) => {
    if (!dockerAvailable) {
      context.skip();
      return;
    }

    const [studentToken, studentId] = await signUpStudent('teacher-apps-full-flow@example.com');

    const applyRes = await apply(studentToken, applyBody());
    expect(applyRes.status).toBe(201);
    const created = teacherApplicationSchema.parse(applyRes.body);
    expect(created.status).toBe('pending');
    expect(created.userId).toBe(studentId);

    const listRes = await listApplications(moderatorToken, { status: 'pending' });
    expect(listRes.status).toBe(200);
    const listBody = teacherApplicationsResponseSchema.parse(listRes.body);
    expect(listBody.data.some((a) => a.id === created.id)).toBe(true);

    const decideRes = await decide(moderatorToken, created.id, { decision: 'approved' });
    expect(decideRes.status).toBe(200);
    const decided = teacherApplicationSchema.parse(decideRes.body);
    expect(decided.status).toBe('verified');
    expect(decided.reviewedBy).toBe(moderatorId);
    expect(decided.reviewedAt).not.toBeNull();

    const roleRows = await db.db
      .select()
      .from(user_roles)
      .where(and(eq(user_roles.userId, studentId), eq(user_roles.role, 'teacher')));
    expect(roleRows).toHaveLength(1);
    expect(roleRows[0]?.grantedBy).toBe(moderatorId);

    const profileRows = await db.db
      .select()
      .from(teacher_profiles)
      .where(eq(teacher_profiles.userId, studentId));
    expect(profileRows).toHaveLength(1);
    expect(profileRows[0]?.status).toBe('verified');
    expect(profileRows[0]?.verifiedBy).toBe(moderatorId);
    expect(profileRows[0]?.verifiedAt).not.toBeNull();

    const applicationRows = await db.db
      .select()
      .from(teacher_applications)
      .where(eq(teacher_applications.id, created.id));
    expect(applicationRows[0]?.status).toBe('verified');

    const notificationRows = await db.db
      .select()
      .from(notifications)
      .where(eq(notifications.userId, studentId));
    const approvalNotification = notificationRows.find((n) => n.type === 'application.approved');
    expect(approvalNotification).toBeDefined();
    expect(
      (approvalNotification?.payload as { applicationId?: string } | null)?.applicationId,
    ).toBe(created.id);

    const auditRows = await db.db
      .select()
      .from(audit_log)
      .where(and(eq(audit_log.action, 'teacher.verified'), eq(audit_log.targetId, created.id)));
    expect(auditRows.length).toBeGreaterThan(0);
    expect(auditRows.every((row) => row.actorId === moderatorId)).toBe(true);
    expect(auditRows.every((row) => row.targetType === 'teacher_application')).toBe(true);
  });

  it('reject flow: reason ≥10 chars sets application rejected and notifies; a too-short reason is 400; a second decide is ALREADY_DECIDED with no state change', async (context) => {
    if (!dockerAvailable) {
      context.skip();
      return;
    }

    const [studentToken, studentId] = await signUpStudent('teacher-apps-reject-flow@example.com');
    const applyRes = await apply(studentToken, applyBody());
    const created = teacherApplicationSchema.parse(applyRes.body);

    const shortReasonRes = await decide(moderatorToken, created.id, {
      decision: 'rejected',
      reason: 'too short',
    });
    expect(shortReasonRes.status).toBe(400);
    expect(shortReasonRes.body.error.code).toBe('VALIDATION_FAILED');

    const stillPending = await db.db
      .select()
      .from(teacher_applications)
      .where(eq(teacher_applications.id, created.id));
    expect(stillPending[0]?.status).toBe('pending');

    const rejectRes = await decide(moderatorToken, created.id, {
      decision: 'rejected',
      reason: 'Credentials could not be verified against the provided institution.',
    });
    expect(rejectRes.status).toBe(200);
    const rejected = teacherApplicationSchema.parse(rejectRes.body);
    expect(rejected.status).toBe('rejected');
    expect(rejected.reason).toBe(
      'Credentials could not be verified against the provided institution.',
    );

    const notificationRows = await db.db
      .select()
      .from(notifications)
      .where(eq(notifications.userId, studentId));
    expect(notificationRows.some((n) => n.type === 'application.rejected')).toBe(true);

    // No user_roles/teacher_profiles side effects on a reject.
    const roleRows = await db.db
      .select()
      .from(user_roles)
      .where(and(eq(user_roles.userId, studentId), eq(user_roles.role, 'teacher')));
    expect(roleRows).toHaveLength(0);

    // Second decide on the now-`rejected` application — no state change.
    const secondDecideRes = await decide(moderatorToken, created.id, { decision: 'approved' });
    expect(secondDecideRes.status).toBe(409);
    expect(secondDecideRes.body.error.code).toBe('ALREADY_DECIDED');

    const afterSecondDecide = await db.db
      .select()
      .from(teacher_applications)
      .where(eq(teacher_applications.id, created.id));
    expect(afterSecondDecide[0]?.status).toBe('rejected');
    expect(afterSecondDecide[0]?.reviewedBy).toBe(moderatorId);
    const roleRowsAfter = await db.db
      .select()
      .from(user_roles)
      .where(and(eq(user_roles.userId, studentId), eq(user_roles.role, 'teacher')));
    expect(roleRowsAfter).toHaveLength(0);
  });

  it('a second pending application is 409 TEACHER_APPLICATION_ALREADY_PENDING', async (context) => {
    if (!dockerAvailable) {
      context.skip();
      return;
    }

    const [studentToken] = await signUpStudent('teacher-apps-double-pending@example.com');
    const first = await apply(studentToken, applyBody());
    expect(first.status).toBe(201);

    const second = await apply(studentToken, applyBody());
    expect(second.status).toBe(409);
    expect(second.body.error.code).toBe('TEACHER_APPLICATION_ALREADY_PENDING');
  });

  it('an already-verified teacher applying again is 409 TEACHER_ALREADY_VERIFIED', async (context) => {
    if (!dockerAvailable) {
      context.skip();
      return;
    }

    const [studentToken, studentId] = await signUpStudent(
      'teacher-apps-already-verified@example.com',
    );
    await db.db.insert(teacher_profiles).values({
      userId: studentId,
      status: 'verified',
      verifiedAt: new Date(),
      verifiedBy: moderatorId,
    });

    const res = await apply(studentToken, applyBody());
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('TEACHER_ALREADY_VERIFIED');

    const rows = await db.db
      .select()
      .from(teacher_applications)
      .where(eq(teacher_applications.userId, studentId));
    expect(rows).toHaveLength(0);
  });

  it('role-grant idempotency: approving an applicant who already holds the teacher role writes no duplicate row and does not error', async (context) => {
    if (!dockerAvailable) {
      context.skip();
      return;
    }

    const [studentToken, studentId] = await signUpStudent(
      'teacher-apps-role-idempotent@example.com',
    );
    const applyRes = await apply(studentToken, applyBody());
    const created = teacherApplicationSchema.parse(applyRes.body);

    // Simulate the applicant already somehow holding the role before the decide runs.
    await db.db
      .insert(user_roles)
      .values({ userId: studentId, role: 'teacher', grantedBy: moderatorId });

    const decideRes = await decide(moderatorToken, created.id, { decision: 'approved' });
    expect(decideRes.status).toBe(200);

    const roleRows = await db.db
      .select()
      .from(user_roles)
      .where(and(eq(user_roles.userId, studentId), eq(user_roles.role, 'teacher')));
    expect(roleRows).toHaveLength(1);
  });

  it("two concurrent decides on the same pending application produce exactly one 200, one 409 ALREADY_DECIDED, one user_roles row and one teacher_profiles row — proves the guarded `UPDATE ... WHERE status = 'pending'` in TeacherApplicationsRepository#decide is the race guard, not the service's sequential pre-check", async (context) => {
    if (!dockerAvailable) {
      context.skip();
      return;
    }

    const [studentToken, studentId] = await signUpStudent('teacher-apps-decide-race@example.com');
    const applyRes = await apply(studentToken, applyBody());
    const created = teacherApplicationSchema.parse(applyRes.body);

    // Deterministic race, not a timing gamble: an external transaction takes `FOR UPDATE`
    // on the application row BEFORE either `decide` call starts, so both requests' plain
    // (non-locking) pre-check read still sees `pending` and both proceed into their own
    // transaction. Both then queue behind this held lock at their own guarded `UPDATE` —
    // confirmed by `waitForBlockedCount(db.db, 2)`, not assumed. Only once BOTH are
    // genuinely queued does releasing the lock let Postgres serialise them one at a time,
    // each re-checking `status = 'pending'` against the row as it stands at that moment.
    // A natural Promise.all race (no held lock) was tried first and was flaky — see the
    // commit history for this file — because the service's sequential pre-check
    // (`existing.status !== 'pending'`, a plain read outside any lock) can win the race on
    // its own most of the time, hiding whether the guarded `UPDATE` was ever exercised.
    let lockAcquired = false;
    let releaseLock: () => void = () => {};
    const lockGate = new Promise<void>((resolve) => {
      releaseLock = resolve;
    });
    const holder = db.db.transaction(async (tx) => {
      await tx.execute(
        sql`SELECT id FROM teacher_applications WHERE id = ${created.id} FOR UPDATE`,
      );
      lockAcquired = true;
      await lockGate;
    });

    await waitUntil(() => lockAcquired);

    // `decide(...)` is a supertest `Test` — it resolves with the `Response` even for a
    // non-2xx status (no `.expect()` chained here), so there is no early-rejection window
    // to guard against, unlike the service-layer promise `attempts-answers-lock`'s own
    // helper swallows. The `.then((r) => r)` matters: a superagent `Test` does not send its
    // HTTP request until something calls `.then()`/awaits it — without this, both requests
    // would sit UNSENT until the `Promise.all` below, which only runs AFTER the lock is
    // already released, and `waitForBlockedCount` would then wait forever for backends that
    // were never dispatched.
    const decide1 = decide(moderatorToken, created.id, { decision: 'approved' }).then((r) => r);
    const decide2 = decide(moderatorToken, created.id, { decision: 'approved' }).then((r) => r);

    await waitForBlockedCount(db.db, 2);

    releaseLock();
    await holder;
    const responses = await Promise.all([decide1, decide2]);

    const succeeded = responses.filter((r) => r.status === 200);
    const conflicted = responses.filter((r) => r.status === 409);

    // THE POINT: the guarded `UPDATE ... WHERE status = 'pending'`, not a Node-side mutex
    // or the service's `existing.status !== 'pending'` pre-check (a plain read, not a
    // lock), is what makes this hold — both requests passed that pre-check (proven above:
    // both reached and blocked on the row lock) before either committed, so only the
    // conditional `UPDATE`'s row-count decides the winner.
    expect(succeeded).toHaveLength(1);
    expect(conflicted).toHaveLength(1);
    expect(conflicted[0]!.body.error.code).toBe('ALREADY_DECIDED');

    const applicationRows = await db.db
      .select()
      .from(teacher_applications)
      .where(eq(teacher_applications.id, created.id));
    expect(applicationRows[0]?.status).toBe('verified');

    const roleRows = await db.db
      .select()
      .from(user_roles)
      .where(and(eq(user_roles.userId, studentId), eq(user_roles.role, 'teacher')));
    expect(roleRows).toHaveLength(1);

    const profileRows = await db.db
      .select()
      .from(teacher_profiles)
      .where(eq(teacher_profiles.userId, studentId));
    expect(profileRows).toHaveLength(1);
  }, 20_000);

  it('authorization: a student cannot list or decide (403); the apply endpoint works for a plain student', async (context) => {
    if (!dockerAvailable) {
      context.skip();
      return;
    }

    const [studentToken] = await signUpStudent('teacher-apps-authz@example.com');

    const applyRes = await apply(studentToken, applyBody());
    expect(applyRes.status).toBe(201);
    const created = teacherApplicationSchema.parse(applyRes.body);

    const listRes = await listApplications(studentToken);
    expect(listRes.status).toBe(403);

    const decideRes = await decide(studentToken, created.id, { decision: 'approved' });
    expect(decideRes.status).toBe(403);

    // Untouched by the rejected authorization attempts.
    const rows = await db.db
      .select()
      .from(teacher_applications)
      .where(eq(teacher_applications.id, created.id));
    expect(rows[0]?.status).toBe('pending');
  });
});
