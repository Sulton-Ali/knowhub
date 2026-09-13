import { randomUUID } from 'node:crypto';
import path from 'node:path';

import { type INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { and, eq, sql } from 'drizzle-orm';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
  meTeacherApplicationSchema,
  teacherApplicationSchema,
  teacherApplicationsResponseSchema,
} from '@knowhub/contracts';

import { AppModule } from '../app.module';
import { BETTER_AUTH } from '../auth/auth.constants';
import type { KnowHubAuth } from '../auth/create-better-auth';
import { AppConfigModule } from '../config/app-config.module';
import { validEnvFixture } from '../config/env.schema';
import { closeDbClient, createDbClient, type DbClient } from '../db/client';
import { auth_user } from '../db/schema/auth.schema';
import {
  audit_log,
  teacher_applications,
  teacher_profiles,
  user_profiles,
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
 *
 * `timeoutMs` has no hardcoded default here (owner-prescribed hardening, 2026-08-29): the
 * caller derives it from its own `it(...)` timeout, so this never silently races the test
 * runner's own timeout and reports a misleading "condition never became true" instead of
 * the real "Vitest killed the test" once the two budgets drift apart.
 */
async function waitForBlockedCount(
  db: DbClient['db'],
  count: number,
  timeoutMs: number,
): Promise<void> {
  await waitUntil(async () => {
    const blocked = await db.execute<{ pid: number }>(sql`
      SELECT pid
      FROM pg_stat_activity
      WHERE datname = current_database()
        AND wait_event_type = 'Lock'
        AND cardinality(pg_blocking_pids(pid)) > 0
    `);
    return blocked.rows.length >= count;
  }, timeoutMs);
}

/** The concurrent-decide race test's own `it(...)` timeout — module-scoped so both the
 * test body (deriving `LOCK_WAIT_BUDGET_MS` from it) and the `it(...)` call itself (its
 * third arg) share one number, per the owner's hardening ruling, 2026-08-29. */
const RACE_TEST_TIMEOUT_MS = 20_000;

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

  /** Grants `moderator` on top of whatever role `userId` already has — used to set up the
   * self-moderation ban tests, where the applicant must ALSO be a moderator to reach
   * `POST /moderation/applications/{id}/decide` on their own application at all. */
  async function grantModeratorRole(userId: string): Promise<void> {
    await db.db.insert(user_roles).values({ userId, role: 'moderator' });
  }

  async function signUpStudent(email: string, name = 'Student'): Promise<[string, string]> {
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

  function apply(token: string, body: Record<string, unknown>) {
    return request(app.getHttpServer())
      .post('/v1/me/teacher-application')
      .set('Authorization', `Bearer ${token}`)
      .send(body);
  }

  function getMine(token: string) {
    return request(app.getHttpServer())
      .get('/v1/me/teacher-application')
      .set('Authorization', `Bearer ${token}`);
  }

  /** Sets `user_profiles.status` directly — the active-account gate's `suspended`/
   * `deleted` cases (owner ruling, 2026-08-29) have no HTTP endpoint that produces them
   * in this task's scope, so the test reaches into the row the same way
   * `teacher-apps-already-verified` above reaches into `teacher_profiles`. */
  async function setAccountStatus(
    userId: string,
    status: (typeof user_profiles.$inferInsert)['status'],
  ): Promise<void> {
    await db.db.update(user_profiles).set({ status }).where(eq(user_profiles.userId, userId));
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
    // `applicant` — additive to `userId`, resolved to the SAME `auth_user.name` the
    // student signed up with (`05-API.md` § Moderation "Person summaries", owner finding
    // 2026-09-13).
    expect(created.applicant).toEqual({ id: studentId, displayName: 'Student' });

    // `teacher.applied` — no route `:id` to key `target_id` from (Phase 7 T31), so this
    // reads by `action` + `actorId` instead of `targetId`, and checks the created
    // application's own id inside the row's `after` payload.
    const applyAuditRows = await db.db
      .select()
      .from(audit_log)
      .where(and(eq(audit_log.action, 'teacher.applied'), eq(audit_log.actorId, studentId)));
    expect(applyAuditRows).toHaveLength(1);
    expect(applyAuditRows[0]?.targetType).toBe('teacher_application');
    expect(applyAuditRows[0]?.targetId).toBeNull();
    expect((applyAuditRows[0]?.after as { id?: string } | null)?.id).toBe(created.id);

    const listRes = await listApplications(moderatorToken, { status: 'pending' });
    expect(listRes.status).toBe(200);
    const listBody = teacherApplicationsResponseSchema.parse(listRes.body);
    const listedApplication = listBody.data.find((a) => a.id === created.id);
    expect(listedApplication).toBeDefined();
    expect(listedApplication?.applicant).toEqual({ id: studentId, displayName: 'Student' });

    const decideRes = await decide(moderatorToken, created.id, { decision: 'approved' });
    expect(decideRes.status).toBe(200);
    const decided = teacherApplicationSchema.parse(decideRes.body);
    expect(decided.status).toBe('verified');
    expect(decided.reviewedBy).toBe(moderatorId);
    expect(decided.reviewedAt).not.toBeNull();
    expect(decided.applicant).toEqual({ id: studentId, displayName: 'Student' });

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

  it('GET /moderation/applications resolves each row its own applicant name, not the wrong row of a batched lookup', async (context) => {
    if (!dockerAvailable) {
      context.skip();
      return;
    }

    const [firstToken, firstId] = await signUpStudent(
      'teacher-apps-list-batch-1@example.com',
      'First Applicant',
    );
    const [secondToken, secondId] = await signUpStudent(
      'teacher-apps-list-batch-2@example.com',
      'Second Applicant',
    );

    const firstApplyRes = await apply(firstToken, applyBody());
    expect(firstApplyRes.status).toBe(201);
    const firstCreated = teacherApplicationSchema.parse(firstApplyRes.body);

    const secondApplyRes = await apply(secondToken, applyBody());
    expect(secondApplyRes.status).toBe(201);
    const secondCreated = teacherApplicationSchema.parse(secondApplyRes.body);

    const listRes = await listApplications(moderatorToken, { status: 'pending' });
    expect(listRes.status).toBe(200);
    const listBody = teacherApplicationsResponseSchema.parse(listRes.body);

    const firstListed = listBody.data.find((a) => a.id === firstCreated.id);
    const secondListed = listBody.data.find((a) => a.id === secondCreated.id);
    expect(firstListed?.applicant).toEqual({ id: firstId, displayName: 'First Applicant' });
    expect(secondListed?.applicant).toEqual({ id: secondId, displayName: 'Second Applicant' });
  });

  it('applicant.displayName falls back to the email local-part when auth_user.name is blank (owner ruling, 2026-09-13)', async (context) => {
    if (!dockerAvailable) {
      context.skip();
      return;
    }

    const [studentToken, studentId] = await signUpStudent('teacher-apps-blank-name@example.com');
    // No HTTP path produces a blank `auth_user.name` — better-auth's signup requires one.
    // Reaching into the row directly for this fixture is the same pattern this file
    // already uses for states with no HTTP path (e.g. `setAccountStatus` above).
    await db.db.update(auth_user).set({ name: '' }).where(eq(auth_user.id, studentId));

    const applyRes = await apply(studentToken, applyBody());
    expect(applyRes.status).toBe(201);
    const created = teacherApplicationSchema.parse(applyRes.body);
    expect(created.applicant).toEqual({ id: studentId, displayName: 'teacher-apps-blank-name' });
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

  it(
    "two concurrent decides on the same pending application produce exactly one 200, one 409 ALREADY_DECIDED, one user_roles row and one teacher_profiles row — proves the guarded `UPDATE ... WHERE status = 'pending'` in TeacherApplicationsRepository#decide is the race guard, not the service's sequential pre-check",
    async (context) => {
      if (!dockerAvailable) {
        context.skip();
        return;
      }

      // `LOCK_WAIT_BUDGET_MS` is derived from `RACE_TEST_TIMEOUT_MS` — this `it(...)`'s own
      // timeout, passed as its third arg below (owner-prescribed hardening, 2026-08-29), not
      // a separately hand-picked number: it leaves 5s of headroom for setup, the two HTTP
      // round trips and assertions after the lock releases, so the wait helper's own
      // timeout can never outlive Vitest's and produce a misleading "condition never became
      // true" in place of the real "test runner killed this".
      const LOCK_WAIT_BUDGET_MS = RACE_TEST_TIMEOUT_MS - 5_000;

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

      let decide1: Promise<Awaited<ReturnType<typeof decide>>>;
      let decide2: Promise<Awaited<ReturnType<typeof decide>>>;

      // `releaseLock` is wrapped in `finally` (owner-prescribed hardening, 2026-08-29), and
      // the `try` starts BEFORE the first `waitUntil` below, not after it: that first wait
      // has its own timeout budget and can throw, and if it does, the `holder` transaction
      // above has already taken its `FOR UPDATE` lock and must still be released — otherwise
      // it sits open on a real Postgres connection for the rest of the suite, turning one
      // flaky assertion into a pool exhaustion that fails unrelated tests too.
      try {
        await waitUntil(() => lockAcquired, LOCK_WAIT_BUDGET_MS);

        // `decide(...)` is a supertest `Test` — it resolves with the `Response` even for a
        // non-2xx status (no `.expect()` chained here), so there is no early-rejection window
        // to guard against, unlike the service-layer promise `attempts-answers-lock`'s own
        // helper swallows. The `.then((r) => r)` matters: a superagent `Test` does not send its
        // HTTP request until something calls `.then()`/awaits it — without this, both requests
        // would sit UNSENT until the `Promise.all` below, which only runs AFTER the lock is
        // already released, and `waitForBlockedCount` would then wait forever for backends that
        // were never dispatched.
        decide1 = decide(moderatorToken, created.id, { decision: 'approved' }).then((r) => r);
        decide2 = decide(moderatorToken, created.id, { decision: 'approved' }).then((r) => r);

        await waitForBlockedCount(db.db, 2, LOCK_WAIT_BUDGET_MS);
      } finally {
        releaseLock();
      }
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
    },
    RACE_TEST_TIMEOUT_MS,
  );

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

  it('a suspended account cannot apply — 403 ACCOUNT_NOT_ACTIVE, no row written', async (context) => {
    if (!dockerAvailable) {
      context.skip();
      return;
    }

    const [studentToken, studentId] = await signUpStudent(
      'teacher-apps-suspended-apply@example.com',
    );
    await setAccountStatus(studentId, 'suspended');

    const res = await apply(studentToken, applyBody());
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('ACCOUNT_NOT_ACTIVE');

    const rows = await db.db
      .select()
      .from(teacher_applications)
      .where(eq(teacher_applications.userId, studentId));
    expect(rows).toHaveLength(0);
  });

  it('a soft-deleted account cannot apply — 403 ACCOUNT_NOT_ACTIVE, no row written', async (context) => {
    if (!dockerAvailable) {
      context.skip();
      return;
    }

    const [studentToken, studentId] = await signUpStudent('teacher-apps-deleted-apply@example.com');
    await setAccountStatus(studentId, 'deleted');

    const res = await apply(studentToken, applyBody());
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('ACCOUNT_NOT_ACTIVE');

    const rows = await db.db
      .select()
      .from(teacher_applications)
      .where(eq(teacher_applications.userId, studentId));
    expect(rows).toHaveLength(0);
  });

  it('approving an application whose applicant was suspended after filing is 409 TEACHER_APPLICANT_NOT_ACTIVE — the application stays pending, no role or profile written', async (context) => {
    if (!dockerAvailable) {
      context.skip();
      return;
    }

    const [studentToken, studentId] = await signUpStudent(
      'teacher-apps-suspended-decide@example.com',
    );
    const applyRes = await apply(studentToken, applyBody());
    const created = teacherApplicationSchema.parse(applyRes.body);

    // Suspended AFTER filing — the application itself is untouched, only the applicant's
    // account state changed, which is exactly what this gate exists to catch.
    await setAccountStatus(studentId, 'suspended');

    const res = await decide(moderatorToken, created.id, { decision: 'approved' });
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('TEACHER_APPLICANT_NOT_ACTIVE');

    const rows = await db.db
      .select()
      .from(teacher_applications)
      .where(eq(teacher_applications.id, created.id));
    expect(rows[0]?.status).toBe('pending');

    const roleRows = await db.db
      .select()
      .from(user_roles)
      .where(and(eq(user_roles.userId, studentId), eq(user_roles.role, 'teacher')));
    expect(roleRows).toHaveLength(0);

    const profileRows = await db.db
      .select()
      .from(teacher_profiles)
      .where(eq(teacher_profiles.userId, studentId));
    expect(profileRows).toHaveLength(0);
  });

  it('rejecting an application whose applicant was soft-deleted after filing is also 409 TEACHER_APPLICANT_NOT_ACTIVE — the gate runs for either decision direction', async (context) => {
    if (!dockerAvailable) {
      context.skip();
      return;
    }

    const [studentToken, studentId] = await signUpStudent(
      'teacher-apps-deleted-decide@example.com',
    );
    const applyRes = await apply(studentToken, applyBody());
    const created = teacherApplicationSchema.parse(applyRes.body);

    await setAccountStatus(studentId, 'deleted');

    const res = await decide(moderatorToken, created.id, {
      decision: 'rejected',
      reason: 'Credentials could not be verified against the provided institution.',
    });
    expect(res.status).toBe(409);
    expect(res.body.error.code).toBe('TEACHER_APPLICANT_NOT_ACTIVE');

    const rows = await db.db
      .select()
      .from(teacher_applications)
      .where(eq(teacher_applications.id, created.id));
    expect(rows[0]?.status).toBe('pending');
  });

  it("GET /me/teacher-application returns the caller's own rejected application, reason included", async (context) => {
    if (!dockerAvailable) {
      context.skip();
      return;
    }

    const [studentToken] = await signUpStudent('teacher-apps-get-mine-rejected@example.com');
    const applyRes = await apply(studentToken, applyBody());
    const created = teacherApplicationSchema.parse(applyRes.body);

    const rejectReason = 'Credentials could not be verified against the provided institution.';
    const decideRes = await decide(moderatorToken, created.id, {
      decision: 'rejected',
      reason: rejectReason,
    });
    expect(decideRes.status).toBe(200);

    const res = await getMine(studentToken);
    expect(res.status).toBe(200);
    const mine = meTeacherApplicationSchema.parse(res.body);
    expect(mine.status).toBe('rejected');
    expect(mine.reason).toBe(rejectReason);
    expect(mine.reviewedAt).not.toBeNull();
    // `id` IS present — needed to correlate this endpoint's response against an
    // `application.rejected` notification's `{applicationId}` payload (owner ruling).
    expect(mine.id).toBe(created.id);
    // Narrower than `teacherApplicationSchema` — no `motivation`/`credentials`/
    // `subjectIds`/`userId`/`reviewedBy` on the wire, per the owner ruling this endpoint
    // implements.
    expect(res.body).not.toHaveProperty('motivation');
  });

  it("GET /me/teacher-application is scoped to the caller — never returns another user's application, even when it is the globally most recent row", async (context) => {
    if (!dockerAvailable) {
      context.skip();
      return;
    }

    const [firstToken] = await signUpStudent('teacher-apps-get-mine-scope-a@example.com');
    const firstApplyRes = await apply(firstToken, applyBody());
    expect(firstApplyRes.status).toBe(201);
    const firstCreated = teacherApplicationSchema.parse(firstApplyRes.body);

    // Applied AFTER the first user, then decided — so this row is the globally most
    // recent `teacher_applications` row by `createdAt`, which is exactly what would leak
    // through a `getMine` that forgot its `WHERE user_id = ...` filter.
    const [secondToken, secondStudentId] = await signUpStudent(
      'teacher-apps-get-mine-scope-b@example.com',
    );
    const secondApplyRes = await apply(secondToken, applyBody());
    const secondCreated = teacherApplicationSchema.parse(secondApplyRes.body);
    const decideRes = await decide(moderatorToken, secondCreated.id, {
      decision: 'rejected',
      reason: 'Credentials could not be verified against the provided institution.',
    });
    expect(decideRes.status).toBe(200);

    const res = await getMine(firstToken);
    expect(res.status).toBe(200);
    const mine = meTeacherApplicationSchema.parse(res.body);
    expect(mine.status).toBe('pending');
    expect(mine.reason).toBeNull();
    // The `id` on the wire is the caller's OWN application, not the decoy's — the precise
    // proof of scoping now that `id` is part of this endpoint's response.
    expect(mine.id).toBe(firstCreated.id);
    expect(mine.id).not.toBe(secondCreated.id);

    // Sanity: the decoy row really is the second user's, not accidentally the first's.
    const decoyRows = await db.db
      .select()
      .from(teacher_applications)
      .where(eq(teacher_applications.userId, secondStudentId));
    expect(decoyRows[0]?.status).toBe('rejected');
  });

  it('GET /me/teacher-application is 404 NOT_FOUND when the caller has never applied', async (context) => {
    if (!dockerAvailable) {
      context.skip();
      return;
    }

    const [studentToken] = await signUpStudent('teacher-apps-get-mine-none@example.com');

    const res = await getMine(studentToken);
    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe('NOT_FOUND');
  });

  it('reject → reapply → approve lifecycle: reject leaves zero profile rows, reapply is 201, approve leaves exactly one profile row, one role row and two application rows, and a further apply is 409 TEACHER_ALREADY_VERIFIED', async (context) => {
    if (!dockerAvailable) {
      context.skip();
      return;
    }

    const [studentToken, studentId] = await signUpStudent('teacher-apps-lifecycle@example.com');

    const firstApplyRes = await apply(studentToken, applyBody());
    expect(firstApplyRes.status).toBe(201);
    const first = teacherApplicationSchema.parse(firstApplyRes.body);

    const rejectRes = await decide(moderatorToken, first.id, {
      decision: 'rejected',
      reason: 'Credentials could not be verified against the provided institution.',
    });
    expect(rejectRes.status).toBe(200);

    const profileRowsAfterReject = await db.db
      .select()
      .from(teacher_profiles)
      .where(eq(teacher_profiles.userId, studentId));
    expect(profileRowsAfterReject).toHaveLength(0);

    // Reapply — `one_pending_application` only blocks a SECOND *pending* row; the first
    // is `rejected`, not `pending`, so this succeeds.
    const secondApplyRes = await apply(studentToken, applyBody());
    expect(secondApplyRes.status).toBe(201);
    const second = teacherApplicationSchema.parse(secondApplyRes.body);

    const approveRes = await decide(moderatorToken, second.id, { decision: 'approved' });
    expect(approveRes.status).toBe(200);

    const profileRowsAfterApprove = await db.db
      .select()
      .from(teacher_profiles)
      .where(eq(teacher_profiles.userId, studentId));
    expect(profileRowsAfterApprove).toHaveLength(1);
    expect(profileRowsAfterApprove[0]?.status).toBe('verified');

    const roleRows = await db.db
      .select()
      .from(user_roles)
      .where(and(eq(user_roles.userId, studentId), eq(user_roles.role, 'teacher')));
    expect(roleRows).toHaveLength(1);

    const applicationRows = await db.db
      .select()
      .from(teacher_applications)
      .where(eq(teacher_applications.userId, studentId));
    expect(applicationRows).toHaveLength(2);

    const thirdApplyRes = await apply(studentToken, applyBody());
    expect(thirdApplyRes.status).toBe(409);
    expect(thirdApplyRes.body.error.code).toBe('TEACHER_ALREADY_VERIFIED');
  });

  it('a moderator approving their OWN application is 403 SELF_MODERATION_FORBIDDEN — application stays pending, no role granted, no teacher_profiles row, no notification, no audit row', async (context) => {
    if (!dockerAvailable) {
      context.skip();
      return;
    }

    const [applicantToken, applicantId] = await signUpStudent(
      'teacher-apps-self-decide-approve@example.com',
    );
    await grantModeratorRole(applicantId);

    const applyRes = await apply(applicantToken, applyBody());
    expect(applyRes.status).toBe(201);
    const created = teacherApplicationSchema.parse(applyRes.body);

    const res = await decide(applicantToken, created.id, { decision: 'approved' });
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('SELF_MODERATION_FORBIDDEN');

    const rows = await db.db
      .select()
      .from(teacher_applications)
      .where(eq(teacher_applications.id, created.id));
    expect(rows[0]?.status).toBe('pending');
    expect(rows[0]?.reviewedBy).toBeNull();
    expect(rows[0]?.reviewedAt).toBeNull();

    const roleRows = await db.db
      .select()
      .from(user_roles)
      .where(and(eq(user_roles.userId, applicantId), eq(user_roles.role, 'teacher')));
    expect(roleRows).toHaveLength(0);

    const profileRows = await db.db
      .select()
      .from(teacher_profiles)
      .where(eq(teacher_profiles.userId, applicantId));
    expect(profileRows).toHaveLength(0);

    const notificationRows = await db.db
      .select()
      .from(notifications)
      .where(eq(notifications.userId, applicantId));
    expect(
      notificationRows.some(
        (n) => n.type === 'application.approved' || n.type === 'application.rejected',
      ),
    ).toBe(false);

    const auditRows = await db.db
      .select()
      .from(audit_log)
      .where(and(eq(audit_log.action, 'teacher.verified'), eq(audit_log.targetId, created.id)));
    expect(auditRows).toHaveLength(0);
  });

  it('a moderator rejecting their OWN application is also 403 SELF_MODERATION_FORBIDDEN — application stays pending, no notification, no audit row', async (context) => {
    if (!dockerAvailable) {
      context.skip();
      return;
    }

    const [applicantToken, applicantId] = await signUpStudent(
      'teacher-apps-self-decide-reject@example.com',
    );
    await grantModeratorRole(applicantId);

    const applyRes = await apply(applicantToken, applyBody());
    expect(applyRes.status).toBe(201);
    const created = teacherApplicationSchema.parse(applyRes.body);

    const res = await decide(applicantToken, created.id, {
      decision: 'rejected',
      reason: 'Credentials could not be verified against the provided institution.',
    });
    expect(res.status).toBe(403);
    expect(res.body.error.code).toBe('SELF_MODERATION_FORBIDDEN');

    const rows = await db.db
      .select()
      .from(teacher_applications)
      .where(eq(teacher_applications.id, created.id));
    expect(rows[0]?.status).toBe('pending');
    expect(rows[0]?.reviewedBy).toBeNull();

    const notificationRows = await db.db
      .select()
      .from(notifications)
      .where(eq(notifications.userId, applicantId));
    expect(
      notificationRows.some(
        (n) => n.type === 'application.approved' || n.type === 'application.rejected',
      ),
    ).toBe(false);

    const auditRows = await db.db
      .select()
      .from(audit_log)
      .where(and(eq(audit_log.action, 'teacher.verified'), eq(audit_log.targetId, created.id)));
    expect(auditRows).toHaveLength(0);
  });

  it('a DIFFERENT moderator can still decide an application filed by a moderator — the ban is on the ACTING moderator being the applicant, not on a moderator-authored application in general', async (context) => {
    if (!dockerAvailable) {
      context.skip();
      return;
    }

    const [applicantToken, applicantId] = await signUpStudent(
      'teacher-apps-self-decide-other-moderator@example.com',
    );
    await grantModeratorRole(applicantId);

    const applyRes = await apply(applicantToken, applyBody());
    expect(applyRes.status).toBe(201);
    const created = teacherApplicationSchema.parse(applyRes.body);

    // `moderatorToken`/`moderatorId` (module-level) are a DIFFERENT user from the applicant.
    const res = await decide(moderatorToken, created.id, { decision: 'approved' });
    expect(res.status).toBe(200);
    const decided = teacherApplicationSchema.parse(res.body);
    expect(decided.status).toBe('verified');
    expect(decided.reviewedBy).toBe(moderatorId);

    const roleRows = await db.db
      .select()
      .from(user_roles)
      .where(and(eq(user_roles.userId, applicantId), eq(user_roles.role, 'teacher')));
    expect(roleRows).toHaveLength(1);
  });

  /** Opus review round 2 (2026-08-30), MINOR — the HTTP-level ordering case: a
   * self-authored application that is no longer `pending` (already decided BY SOMEONE
   * ELSE) must still surface `403 SELF_MODERATION_FORBIDDEN`, not `409 ALREADY_DECIDED`
   * — pinning at the HTTP layer, through the full stack (auth, validation,
   * `ApiExceptionFilter`), the same "identity check before status check" ordering
   * `TeacherApplicationsService#decide`'s own comment documents and `05-API.md:179`
   * (§ Error code catalogue) states — the same pin T13 added for the four moderation
   * target types. */
  it('a moderator self-deciding their OWN application that was already decided by someone else is still 403 SELF_MODERATION_FORBIDDEN, not 409 ALREADY_DECIDED', async (context) => {
    if (!dockerAvailable) {
      context.skip();
      return;
    }

    const [applicantToken, applicantId] = await signUpStudent(
      'teacher-apps-self-decide-already-decided@example.com',
    );
    await grantModeratorRole(applicantId);

    const applyRes = await apply(applicantToken, applyBody());
    expect(applyRes.status).toBe(201);
    const created = teacherApplicationSchema.parse(applyRes.body);

    // Decided by a DIFFERENT moderator first — the applicant is banned from deciding
    // their own application regardless of its status, so this step only exists to move
    // the application off `pending`.
    const firstDecisionRes = await decide(moderatorToken, created.id, {
      decision: 'rejected',
      reason: 'Credentials could not be verified against the provided institution.',
    });
    expect(firstDecisionRes.status).toBe(200);

    const selfDecideRes = await decide(applicantToken, created.id, { decision: 'approved' });
    expect(selfDecideRes.status).toBe(403);
    expect(selfDecideRes.body.error.code).toBe('SELF_MODERATION_FORBIDDEN');

    const rows = await db.db
      .select()
      .from(teacher_applications)
      .where(eq(teacher_applications.id, created.id));
    expect(rows[0]?.status).toBe('rejected');
    expect(rows[0]?.reviewedBy).toBe(moderatorId);
  });
});
