import path from 'node:path';

import { type INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { and, eq, sql } from 'drizzle-orm';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
  adminStatsResponseSchema,
  adminUserSchema,
  adminUsersResponseSchema,
  auditLogResponseSchema,
} from '@knowhub/contracts';

import { AppModule } from '../app.module';
import { BETTER_AUTH } from '../auth/auth.constants';
import type { KnowHubAuth } from '../auth/create-better-auth';
import { AppConfigModule } from '../config/app-config.module';
import { validEnvFixture } from '../config/env.schema';
import { closeDbClient, createDbClient, type DbClient } from '../db/client';
import { content_items } from '../db/schema/content.schema';
import { library_items } from '../db/schema/library.schema';
import { tests } from '../db/schema/assessment.schema';
import { test_attempts } from '../db/schema/attempts.schema';
import { learning_paths } from '../db/schema/paths.schema';
import { categories } from '../db/schema/taxonomy.schema';
import {
  audit_log,
  teacher_applications,
  teacher_profiles,
  user_roles,
} from '../db/schema/identity.schema';
import { reports } from '../db/schema/moderation.schema';
import { routesOutsideV1Prefix } from '../http-routes-outside-v1';
import { ApiExceptionFilter } from '../http/api-exception.filter';
import {
  isContainerRuntimeAvailable,
  startInfraTestContainers,
  type StartedInfraTestContainers,
} from '../testing/infra-containers';
import { IntegrationConfigModule } from '../testing/integration-config.module';

/**
 * `/admin/users`, `/admin/audit-log`, `/admin/stats` over the real HTTP surface
 * (docs/05-API.md § Moderation (admin panel)). Exactly four users are signed up in
 * `beforeAll` (super_admin, moderator, and two plain students) and no more anywhere in
 * this file, so `GET /admin/stats`'s `users` counts stay predictable across every test —
 * see the "zero state" stats test, which MUST run before any content/attempt fixture
 * exists, and the "seeded fixture" stats test, which creates them.
 */
describe('Admin roles, audit log, stats (Testcontainers)', () => {
  let infra: StartedInfraTestContainers | undefined;
  let dockerAvailable = false;
  let app: INestApplication;
  let auth: KnowHubAuth;
  let db: DbClient;

  let superAdminToken: string;
  let superAdminId: string;
  let moderatorToken: string;
  let moderatorId: string;
  let targetId: string;
  let plainToken: string;
  let plainId: string;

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

    [superAdminToken, superAdminId] = await signUp('admin-super@example.com', 'Super Admin');
    await db.db.insert(user_roles).values({ userId: superAdminId, role: 'super_admin' });

    [moderatorToken, moderatorId] = await signUp('admin-moderator@example.com', 'Moderator');
    await db.db.insert(user_roles).values({ userId: moderatorId, role: 'moderator' });

    [, targetId] = await signUp('admin-target@example.com', 'Target User');
    [plainToken, plainId] = await signUp('admin-plain@example.com', 'Plain User');
  }, 180_000);

  afterAll(async () => {
    if (db) {
      await closeDbClient(db);
    }
    await app?.close();
    await infra?.stop();
  });

  function asSuperAdmin(req: request.Test) {
    return req.set('Authorization', `Bearer ${superAdminToken}`);
  }
  function asModerator(req: request.Test) {
    return req.set('Authorization', `Bearer ${moderatorToken}`);
  }

  describe('GET /admin/stats — computed live, zero-denominator first', () => {
    it('reports zero content/attempts/queue-depth, and exact user counts, before any fixture exists', async (context) => {
      if (!dockerAvailable) {
        context.skip();
        return;
      }

      const res = await asModerator(request(app.getHttpServer()).get('/v1/admin/stats'));
      expect(res.status).toBe(200);
      const stats = adminStatsResponseSchema.parse(res.body);

      // Exactly 4 signups happened in beforeAll, all get the 'student' role at signup
      // (UsersSignupProvisioningService); none is a verified teacher.
      expect(stats.users).toEqual({ total: 4, students: 4, teachers: 0 });
      expect(stats.content).toEqual({ published: 0, inReview: 0 });
      expect(stats.attempts).toEqual({ graded: 0, passed: 0, passRatePercent: null });
      expect(stats.moderationQueueDepth).toBe(0);
    });

    it('a moderator (not just super_admin) can read stats — super_admin also satisfies it', async (context) => {
      if (!dockerAvailable) {
        context.skip();
        return;
      }

      const modRes = await asModerator(request(app.getHttpServer()).get('/v1/admin/stats'));
      expect(modRes.status).toBe(200);

      const superRes = await asSuperAdmin(request(app.getHttpServer()).get('/v1/admin/stats'));
      expect(superRes.status).toBe(200);
    });

    it('a plain student cannot read stats', async (context) => {
      if (!dockerAvailable) {
        context.skip();
        return;
      }

      const res = await request(app.getHttpServer())
        .get('/v1/admin/stats')
        .set('Authorization', `Bearer ${plainToken}`);
      expect(res.status).toBe(403);
    });
  });

  describe('Authorization matrix — /admin/users, roles, audit-log are super_admin only', () => {
    it('a moderator cannot list users, grant/revoke roles, or read the audit log', async (context) => {
      if (!dockerAvailable) {
        context.skip();
        return;
      }

      const list = await asModerator(request(app.getHttpServer()).get('/v1/admin/users'));
      expect(list.status).toBe(403);

      const grant = await asModerator(
        request(app.getHttpServer()).post(`/v1/admin/users/${targetId}/roles`),
      ).send({ role: 'moderator' });
      expect(grant.status).toBe(403);

      const revoke = await asModerator(
        request(app.getHttpServer()).delete(`/v1/admin/users/${targetId}/roles?role=student`),
      );
      expect(revoke.status).toBe(403);

      const auditLog = await asModerator(request(app.getHttpServer()).get('/v1/admin/audit-log'));
      expect(auditLog.status).toBe(403);
    });

    it('a super_admin can list users', async (context) => {
      if (!dockerAvailable) {
        context.skip();
        return;
      }

      const res = await asSuperAdmin(request(app.getHttpServer()).get('/v1/admin/users'));
      expect(res.status).toBe(200);
      const page = adminUsersResponseSchema.parse(res.body);
      expect(page.data.some((u) => u.id === targetId)).toBe(true);
    });
  });

  describe('POST /admin/users/{id}/roles, DELETE .../roles — grant/revoke round-trip', () => {
    it('a malformed (non-UUID) {id} is 400 VALIDATION_FAILED, not a 404 lookup miss', async (context) => {
      if (!dockerAvailable) {
        context.skip();
        return;
      }

      const grant = await asSuperAdmin(
        request(app.getHttpServer()).post('/v1/admin/users/not-a-uuid/roles'),
      ).send({ role: 'moderator' });
      expect(grant.status).toBe(400);
      expect(grant.body.error.code).toBe('VALIDATION_FAILED');

      const revoke = await asSuperAdmin(
        request(app.getHttpServer()).delete('/v1/admin/users/not-a-uuid/roles?role=moderator'),
      );
      expect(revoke.status).toBe(400);
      expect(revoke.body.error.code).toBe('VALIDATION_FAILED');
    });

    it('grants a role, is idempotent on repeat, and writes both audit rows with role SETS', async (context) => {
      if (!dockerAvailable) {
        context.skip();
        return;
      }

      const first = await asSuperAdmin(
        request(app.getHttpServer()).post(`/v1/admin/users/${targetId}/roles`),
      ).send({ role: 'moderator' });
      expect(first.status).toBe(200);
      const firstBody = adminUserSchema.parse(first.body);
      expect(firstBody.roles.sort()).toEqual(['moderator', 'student']);

      // Idempotent: granting again does not duplicate the user_roles row.
      const second = await asSuperAdmin(
        request(app.getHttpServer()).post(`/v1/admin/users/${targetId}/roles`),
      ).send({ role: 'moderator' });
      expect(second.status).toBe(200);
      const roleRows = await db.db
        .select()
        .from(user_roles)
        .where(and(eq(user_roles.userId, targetId), eq(user_roles.role, 'moderator')));
      expect(roleRows).toHaveLength(1);

      // The low-level, doc-named event (`04-DATA-MODEL.md` § 1/§ 9) — fires once, on the
      // actual insert, not on the idempotent replay. `targetId` already has ONE such row
      // from signup (self-granting its own `student` role,
      // `UsersSignupProvisioningService`) — filter to the `moderator` grant specifically
      // rather than asserting over every `role.granted` row this user has ever had.
      const lowLevelRows = await db.db
        .select()
        .from(audit_log)
        .where(and(eq(audit_log.action, 'role.granted'), eq(audit_log.targetId, targetId)));
      const moderatorGrantRows = lowLevelRows.filter(
        (row) => (row.after as { role?: string } | null)?.role === 'moderator',
      );
      expect(moderatorGrantRows).toHaveLength(1);
      expect(moderatorGrantRows[0]!.actorId).toBe(superAdminId);

      // The admin-surface, endpoint-level event — carries the full role SET before/after,
      // and fires on every call to this endpoint (including the idempotent replay).
      const adminRows = await db.db
        .select()
        .from(audit_log)
        .where(and(eq(audit_log.action, 'admin.role.grant'), eq(audit_log.targetId, targetId)));
      expect(adminRows.length).toBeGreaterThanOrEqual(2);
      const firstGrantRow = adminRows[0]!;
      expect(firstGrantRow.actorId).toBe(superAdminId);
      expect((firstGrantRow.before as { roles: string[] }).roles.sort()).toEqual(['student']);
      expect((firstGrantRow.after as { roles: string[] }).roles.sort()).toEqual([
        'moderator',
        'student',
      ]);
    });

    it('revoking a role the target does not hold is an idempotent no-op, not a 404', async (context) => {
      if (!dockerAvailable) {
        context.skip();
        return;
      }

      const res = await asSuperAdmin(
        request(app.getHttpServer()).delete(`/v1/admin/users/${plainId}/roles?role=moderator`),
      );
      expect(res.status).toBe(200);
      const body = adminUserSchema.parse(res.body);
      expect(body.roles).toEqual(['student']);
    });

    it('revokes a role from another user, and revokes super_admin from a DIFFERENT super_admin', async (context) => {
      if (!dockerAvailable) {
        context.skip();
        return;
      }

      // targetId holds 'moderator' from the earlier grant test — revoke it.
      const res = await asSuperAdmin(
        request(app.getHttpServer()).delete(`/v1/admin/users/${targetId}/roles?role=moderator`),
      );
      expect(res.status).toBe(200);
      expect(adminUserSchema.parse(res.body).roles).toEqual(['student']);

      // Grant super_admin to targetId, then have the ORIGINAL super_admin revoke it from
      // targetId (a different user's super_admin — unaffected by the self-lockout guard).
      await asSuperAdmin(
        request(app.getHttpServer()).post(`/v1/admin/users/${targetId}/roles`),
      ).send({ role: 'super_admin' });
      const revokeOther = await asSuperAdmin(
        request(app.getHttpServer()).delete(`/v1/admin/users/${targetId}/roles?role=super_admin`),
      );
      expect(revokeOther.status).toBe(200);
      expect(adminUserSchema.parse(revokeOther.body).roles).toEqual(['student']);
    });

    it("403 CANNOT_REVOKE_OWN_SUPER_ADMIN on self-revocation of the caller's own super_admin role — role stays intact", async (context) => {
      if (!dockerAvailable) {
        context.skip();
        return;
      }

      const res = await asSuperAdmin(
        request(app.getHttpServer()).delete(
          `/v1/admin/users/${superAdminId}/roles?role=super_admin`,
        ),
      );
      expect(res.status).toBe(403);
      expect(res.body.error.code).toBe('CANNOT_REVOKE_OWN_SUPER_ADMIN');

      const rows = await db.db
        .select()
        .from(user_roles)
        .where(and(eq(user_roles.userId, superAdminId), eq(user_roles.role, 'super_admin')));
      expect(rows).toHaveLength(1);
    });

    it('the same super_admin CAN revoke their own non-super_admin role', async (context) => {
      if (!dockerAvailable) {
        context.skip();
        return;
      }

      await asSuperAdmin(
        request(app.getHttpServer()).post(`/v1/admin/users/${superAdminId}/roles`),
      ).send({ role: 'moderator' });

      const res = await asSuperAdmin(
        request(app.getHttpServer()).delete(`/v1/admin/users/${superAdminId}/roles?role=moderator`),
      );
      expect(res.status).toBe(200);
      expect(adminUserSchema.parse(res.body).roles.sort()).toEqual(['student', 'super_admin']);
    });
  });

  describe('DELETE .../roles?role=teacher — also un-verifies the teacher profile', () => {
    it("revoking teacher un-verifies the verified profile and kills @Auth('teacher') access end to end", async (context) => {
      if (!dockerAvailable) {
        context.skip();
        return;
      }

      // Make targetId a verified teacher: grant the role through the real endpoint, and
      // insert a `verified` teacher_profiles row directly — this worktree has no
      // teacher-application-approval endpoint yet that would produce one through the API.
      await asSuperAdmin(
        request(app.getHttpServer()).post(`/v1/admin/users/${targetId}/roles`),
      ).send({ role: 'teacher' });
      await db.db.insert(teacher_profiles).values({
        userId: targetId,
        status: 'verified',
        verifiedAt: new Date(),
        verifiedBy: superAdminId,
      });

      const targetSignIn = await auth.api.signInEmail({
        body: { email: 'admin-target@example.com', password: 'ValidPass123!' },
        headers: new Headers(),
      });
      const targetToken = targetSignIn.token;

      // The capability actually exists before revoke.
      const before = await request(app.getHttpServer())
        .get('/v1/content/mine')
        .set('Authorization', `Bearer ${targetToken}`);
      expect(before.status).toBe(200);

      const revoke = await asSuperAdmin(
        request(app.getHttpServer()).delete(`/v1/admin/users/${targetId}/roles?role=teacher`),
      );
      expect(revoke.status).toBe(200);
      expect(adminUserSchema.parse(revoke.body).roles).toEqual(['student']);

      const [profile] = await db.db
        .select()
        .from(teacher_profiles)
        .where(eq(teacher_profiles.userId, targetId));
      expect(profile?.status).toBe('none');
      expect(profile?.verifiedAt).toBeNull();
      expect(profile?.verifiedBy).toBeNull();

      // The capability actually dies — this is the point of the ruling, not a side note.
      const after = await request(app.getHttpServer())
        .get('/v1/content/mine')
        .set('Authorization', `Bearer ${targetToken}`);
      expect(after.status).toBe(403);
      expect(after.body.error.code).toBe('TEACHER_NOT_VERIFIED');

      // The endpoint-level audit row's `after` reflects the demotion, not just the role SET.
      const adminRows = await db.db
        .select()
        .from(audit_log)
        .where(and(eq(audit_log.action, 'admin.role.revoke'), eq(audit_log.targetId, targetId)));
      const lastRow = adminRows.at(-1);
      expect((lastRow?.after as Record<string, unknown> | null)?.['teacherProfileStatus']).toBe(
        'none',
      );
    });

    it('revoking a non-teacher role touches no teacher_profiles row', async (context) => {
      if (!dockerAvailable) {
        context.skip();
        return;
      }

      await asSuperAdmin(
        request(app.getHttpServer()).post(`/v1/admin/users/${plainId}/roles`),
      ).send({ role: 'moderator' });
      const res = await asSuperAdmin(
        request(app.getHttpServer()).delete(`/v1/admin/users/${plainId}/roles?role=moderator`),
      );
      expect(res.status).toBe(200);

      const rows = await db.db
        .select()
        .from(teacher_profiles)
        .where(eq(teacher_profiles.userId, plainId));
      expect(rows).toHaveLength(0);
    });

    it('an idempotent revoke of an absent teacher role touches nothing', async (context) => {
      if (!dockerAvailable) {
        context.skip();
        return;
      }

      // plainId has never held `teacher` and has no teacher_profiles row.
      const res = await asSuperAdmin(
        request(app.getHttpServer()).delete(`/v1/admin/users/${plainId}/roles?role=teacher`),
      );
      expect(res.status).toBe(200);

      const rows = await db.db
        .select()
        .from(teacher_profiles)
        .where(eq(teacher_profiles.userId, plainId));
      expect(rows).toHaveLength(0);
    });
  });

  describe('GET /admin/audit-log — pages newest first, ids as strings', () => {
    it('serialises a large bigserial id as a string, and pages with a cursor', async (context) => {
      if (!dockerAvailable) {
        context.skip();
        return;
      }

      // Cheap "large id" fixture: jump the sequence forward rather than inserting
      // thousands of rows. Past 2^53 (Number.MAX_SAFE_INTEGER = 9007199254740991) so this
      // proves the "bigserial can exceed safe-integer" claim end to end, not just at the
      // unit level — a `Number`-typed id here would lose precision.
      const largeId = 9007199254740993n;
      // `RESTART WITH` takes a literal integer in Postgres's grammar (`SignedIconst`), not
      // a bind parameter, so this is `sql.raw`, not a normal `${}` interpolation — safe
      // here because `largeId` is a hardcoded constant, never request input.
      await db.db.execute(
        sql`ALTER SEQUENCE audit_log_id_seq RESTART WITH ${sql.raw(largeId.toString())}`,
      );
      await db.db.insert(audit_log).values({
        actorId: superAdminId,
        action: 'admin.audit-log.fixture',
        targetType: 'user',
        targetId: targetId,
        before: null,
        after: null,
      });

      const page1 = await asSuperAdmin(
        request(app.getHttpServer()).get('/v1/admin/audit-log?limit=1'),
      );
      expect(page1.status).toBe(200);
      const parsed1 = auditLogResponseSchema.parse(page1.body);
      expect(parsed1.data).toHaveLength(1);
      expect(parsed1.data[0]!.id).toBe(largeId.toString());
      expect(typeof parsed1.data[0]!.id).toBe('string');
      expect(parsed1.meta.hasMore).toBe(true);
      expect(parsed1.meta.nextCursor).toBeDefined();

      const page2 = await asSuperAdmin(
        request(app.getHttpServer()).get(
          `/v1/admin/audit-log?limit=5&cursor=${encodeURIComponent(parsed1.meta.nextCursor!)}`,
        ),
      );
      expect(page2.status).toBe(200);
      const parsed2 = auditLogResponseSchema.parse(page2.body);
      // Every id on page 2 is older (smaller) than the largeId fixture on page 1 —
      // newest-first ordering. Compared as `bigint`, not `Number`, since largeId is past
      // Number.MAX_SAFE_INTEGER.
      expect(parsed2.data.every((row) => BigInt(row.id) < largeId)).toBe(true);
    });

    it('filters by targetType', async (context) => {
      if (!dockerAvailable) {
        context.skip();
        return;
      }

      const res = await asSuperAdmin(
        request(app.getHttpServer()).get('/v1/admin/audit-log?targetType=user&limit=50'),
      );
      expect(res.status).toBe(200);
      const parsed = auditLogResponseSchema.parse(res.body);
      expect(parsed.data.every((row) => row.targetType === 'user')).toBe(true);
      expect(parsed.data.length).toBeGreaterThan(0);
    });
  });

  describe('GET /admin/stats — seeded fixture, exact counts', () => {
    it('matches the exact seeded counts, including moderationQueueDepth across all six sources', async (context) => {
      if (!dockerAvailable) {
        context.skip();
        return;
      }

      const [category] = await db.db
        .insert(categories)
        .values({ slug: 'admin-stats-fixture-category' })
        .returning({ id: categories.id });
      const categoryId = category!.id;

      // content_items: 2 published, 1 in_review, 1 draft (draft counts toward neither).
      await db.db.insert(content_items).values([
        {
          type: 'post',
          authorId: targetId,
          categoryId,
          originalLocale: 'uz',
          status: 'published',
          publishedAt: new Date(),
        },
        {
          type: 'post',
          authorId: targetId,
          categoryId,
          originalLocale: 'uz',
          status: 'published',
          publishedAt: new Date(),
        },
        {
          type: 'post',
          authorId: targetId,
          categoryId,
          originalLocale: 'uz',
          status: 'in_review',
        },
        {
          type: 'post',
          authorId: targetId,
          categoryId,
          originalLocale: 'uz',
          status: 'draft',
        },
      ]);

      // library_items: 1 in_review, toward moderationQueueDepth only.
      await db.db.insert(library_items).values({
        submittedBy: targetId,
        categoryId,
        itemType: 'article',
        url: 'https://example.com/admin-stats-fixture',
        urlHash: 'admin-stats-fixture-hash',
        status: 'in_review',
      });

      // tests: 1 in_review (queue depth), 1 published (used for attempts below).
      const [inReviewTest] = await db.db
        .insert(tests)
        .values({
          authorId: targetId,
          categoryId,
          status: 'in_review',
          originalLocale: 'uz',
          questionCount: 1,
        })
        .returning({ id: tests.id });
      const [publishedTest] = await db.db
        .insert(tests)
        .values({
          authorId: targetId,
          categoryId,
          status: 'published',
          originalLocale: 'uz',
          questionCount: 1,
        })
        .returning({ id: tests.id });
      expect(inReviewTest).toBeDefined();

      // learning_paths: 1 in_review, toward moderationQueueDepth only.
      await db.db.insert(learning_paths).values({
        authorId: targetId,
        categoryId,
        status: 'in_review',
      });

      // teacher_applications: 1 pending, toward moderationQueueDepth only.
      await db.db.insert(teacher_applications).values({
        userId: plainId,
        motivation: 'motivation text long enough',
        credentials: 'credentials text',
      });

      // reports: 1 open, toward moderationQueueDepth only.
      await db.db.insert(reports).values({
        reporterId: plainId,
        targetType: 'content',
        targetId: crypto.randomUUID(),
        reason: 'inappropriate content reason text',
      });

      // test_attempts on the published test: 2 graded (1 passed, 1 failed), 1 in_progress
      // (must NOT count toward `graded`).
      await db.db.insert(test_attempts).values([
        {
          testId: publishedTest!.id,
          userId: targetId,
          attemptNo: 1,
          status: 'submitted',
          locale: 'uz',
          pointsPossible: 10,
          pointsAwarded: 10,
          scorePercent: '80.00',
          passed: true,
        },
        {
          testId: publishedTest!.id,
          userId: plainId,
          attemptNo: 1,
          status: 'submitted',
          locale: 'uz',
          pointsPossible: 10,
          pointsAwarded: 4,
          scorePercent: '40.00',
          passed: false,
        },
        {
          testId: publishedTest!.id,
          userId: superAdminId,
          attemptNo: 1,
          status: 'in_progress',
          locale: 'uz',
          pointsPossible: 10,
        },
      ]);

      const res = await asModerator(request(app.getHttpServer()).get('/v1/admin/stats'));
      expect(res.status).toBe(200);
      const stats = adminStatsResponseSchema.parse(res.body);

      // No new signups happened since the "zero state" test — user counts are unchanged.
      expect(stats.users).toEqual({ total: 4, students: 4, teachers: 0 });
      expect(stats.content).toEqual({ published: 2, inReview: 1 });
      expect(stats.attempts).toEqual({ graded: 2, passed: 1, passRatePercent: 50 });
      // content(1) + library(1) + tests(1) + paths(1) + applications(1) + reports(1) = 6
      expect(stats.moderationQueueDepth).toBe(6);
    });

    // Owner-ruled 2026-08-31 (phase-7/t29-admin-stats-user-count): `users` is a
    // PARTITION — `teachers` counts holders of the 'teacher' role, `students` is
    // everyone else (`total - teachers`), so `total` always equals `students +
    // teachers`. This pins that against a genuinely dual-role user (the exact shape of
    // the live defect this task was filed against: a teacher keeps their 'student' row
    // from signup, `04-DATA-MODEL.md` § 1).
    it('reconciles total with students + teachers for a dual-role user', async (context) => {
      if (!dockerAvailable) {
        context.skip();
        return;
      }

      // plainId already holds 'student' from signup provisioning — grant 'teacher' too,
      // the same additive shape `04-DATA-MODEL.md` line 101 describes ("a teacher is also
      // a student").
      await db.db.insert(user_roles).values({ userId: plainId, role: 'teacher' });

      const res = await asModerator(request(app.getHttpServer()).get('/v1/admin/stats'));
      expect(res.status).toBe(200);
      const stats = adminStatsResponseSchema.parse(res.body);

      // Still 4 distinct users total; plainId is now the one teacher, so the other 3
      // (superAdminId, moderatorId, targetId) are 'students' under the partition.
      expect(stats.users).toEqual({ total: 4, students: 3, teachers: 1 });
      expect(stats.users.total).toBe(stats.users.students + stats.users.teachers);
    });
  });
});
