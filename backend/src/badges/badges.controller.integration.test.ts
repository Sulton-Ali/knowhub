import path from 'node:path';

import { type INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { and, eq } from 'drizzle-orm';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { awardBadgeResponseSchema, meBadgesResponseSchema } from '@knowhub/contracts';

import { AppModule } from '../app.module';
import { BETTER_AUTH } from '../auth/auth.constants';
import type { KnowHubAuth } from '../auth/create-better-auth';
import { AppConfigModule } from '../config/app-config.module';
import { validEnvFixture } from '../config/env.schema';
import { closeDbClient, createDbClient, type DbClient } from '../db/client';
import { badges, badge_translations, user_badges } from '../db/schema/badges.schema';
import { audit_log, teacher_profiles } from '../db/schema/identity.schema';
import { routesOutsideV1Prefix } from '../http-routes-outside-v1';
import { ApiExceptionFilter } from '../http/api-exception.filter';
import {
  isContainerRuntimeAvailable,
  startInfraTestContainers,
  type StartedInfraTestContainers,
} from '../testing/infra-containers';
import { IntegrationConfigModule } from '../testing/integration-config.module';

/**
 * `POST /badges/{id}/award` and `GET /me/badges` (docs/05-API.md § Scoring and
 * gamification) over the real HTTP surface — the `@Auth('teacher')` guard, the
 * `kind='manual'` check, and idempotency on a repeat award. `BadgesEvaluationService`'s
 * own integration suite (`badges-evaluation.integration.test.ts`) already proves the
 * rule-evaluation arithmetic and the exactly-once ledger write against Postgres directly;
 * this file only needs to prove the HTTP/auth wiring on top of it, so it seeds exactly
 * three badges (one manual, one automatic, one inactive manual) rather than the MVP
 * catalogue.
 */
describe('POST /badges/{id}/award, GET /me/badges (Testcontainers)', () => {
  let infra: StartedInfraTestContainers | undefined;
  let dockerAvailable = false;
  let app: INestApplication;
  let auth: KnowHubAuth;
  let db: DbClient;
  let teacherToken: string;
  let teacherId: string;
  let studentToken: string;
  let studentId: string;
  let otherStudentToken: string;
  let otherStudentId: string;
  let manualBadgeId: string;
  let automaticBadgeId: string;
  let inactiveManualBadgeId: string;

  beforeAll(async () => {
    dockerAvailable = await isContainerRuntimeAvailable();
    if (!dockerAvailable) {
      return;
    }

    infra = await startInfraTestContainers();
    Object.assign(process.env, validEnvFixture, infra.env);

    const migrationClient = createDbClient(process.env['DATABASE_URL']!);
    await migrate(migrationClient.db, { migrationsFolder: path.join(__dirname, '../../drizzle') });

    const [manualBadge] = await migrationClient.db
      .insert(badges)
      .values({ slug: 'award-endpoint-manual', kind: 'manual', rule: null, pointsReward: 30 })
      .returning({ id: badges.id });
    const [automaticBadge] = await migrationClient.db
      .insert(badges)
      .values({
        slug: 'award-endpoint-automatic',
        kind: 'automatic',
        rule: { type: 'perfect_score' },
        pointsReward: 5,
      })
      .returning({ id: badges.id });
    const [inactiveManualBadge] = await migrationClient.db
      .insert(badges)
      .values({
        slug: 'award-endpoint-manual-inactive',
        kind: 'manual',
        rule: null,
        pointsReward: 30,
        isActive: false,
      })
      .returning({ id: badges.id });
    if (!manualBadge || !automaticBadge || !inactiveManualBadge) {
      throw new Error('badge fixture insert returned no row');
    }
    manualBadgeId = manualBadge.id;
    automaticBadgeId = automaticBadge.id;
    inactiveManualBadgeId = inactiveManualBadge.id;
    for (const badgeId of [manualBadgeId, automaticBadgeId, inactiveManualBadgeId]) {
      await migrationClient.db
        .insert(badge_translations)
        .values({ badgeId, locale: 'en', name: 'Award Endpoint Badge', description: 'desc' });
    }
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

    [teacherToken, teacherId] = await signUp('badges-award-teacher@example.com', 'Award Teacher');
    await db.db
      .insert(teacher_profiles)
      .values({ userId: teacherId, status: 'verified' })
      .onConflictDoUpdate({ target: teacher_profiles.userId, set: { status: 'verified' } });

    [studentToken, studentId] = await signUp('badges-award-student@example.com', 'Award Student');
    [otherStudentToken, otherStudentId] = await signUp(
      'badges-award-other-student@example.com',
      'Award Other Student',
    );
  }, 180_000);

  afterAll(async () => {
    if (db) {
      await closeDbClient(db);
    }
    await app?.close();
    await infra?.stop();
  });

  function award(badgeId: string, token: string, body: Record<string, unknown>) {
    return request(app.getHttpServer())
      .post(`/v1/badges/${badgeId}/award`)
      .set('Authorization', `Bearer ${token}`)
      .send(body);
  }

  it('a verified teacher awards a manual badge — 200, awardedBy set, and a repeat award is a no-op (no duplicate row)', async (context) => {
    if (!dockerAvailable) {
      context.skip();
      return;
    }

    const first = await award(manualBadgeId, teacherToken, {
      userId: studentId,
      reason: 'excellent work',
    });
    expect(first.status).toBe(200);
    const firstBody = awardBadgeResponseSchema.parse(first.body);
    expect(firstBody.awardedBy).toBe(teacherId);
    expect(firstBody.reason).toBe('excellent work');
    expect(firstBody.slug).toBe('award-endpoint-manual');

    const second = await award(manualBadgeId, teacherToken, {
      userId: studentId,
      reason: 'a different reason, should be ignored',
    });
    expect(second.status).toBe(200);
    const secondBody = awardBadgeResponseSchema.parse(second.body);
    expect(secondBody.id).toBe(firstBody.id);
    expect(secondBody.reason).toBe('excellent work'); // ORIGINAL reason, not the replay's

    const rows = await db.db
      .select()
      .from(user_badges)
      .where(and(eq(user_badges.userId, studentId), eq(user_badges.badgeId, manualBadgeId)));
    expect(rows).toHaveLength(1);
  });

  it('a manual award writes an audit_log row with the teacher as actor and the badge as target', async (context) => {
    if (!dockerAvailable) {
      context.skip();
      return;
    }

    const res = await award(manualBadgeId, teacherToken, {
      userId: studentId,
      reason: 'audited award',
    });
    expect(res.status).toBe(200);

    const rows = await db.db
      .select()
      .from(audit_log)
      .where(and(eq(audit_log.action, 'badge.award'), eq(audit_log.targetId, manualBadgeId)));
    expect(rows.length).toBeGreaterThan(0);
    expect(rows.every((row) => row.actorId === teacherId)).toBe(true);
    expect(rows.every((row) => row.targetType === 'badge')).toBe(true);
    // The recipient (`studentId`) must be recoverable from the audit_log row's `after`
    // payload alone, with no join back to `user_badges` — `after` is the parsed
    // AwardBadgeResponse, which now carries `userId`.
    expect(
      rows.every((row) => (row.after as { userId?: string } | null)?.userId === studentId),
    ).toBe(true);
  });

  it('awarding a kind=automatic badge by hand is 400 BADGE_NOT_MANUAL, not a silent bypass', async (context) => {
    if (!dockerAvailable) {
      context.skip();
      return;
    }

    const res = await award(automaticBadgeId, teacherToken, { userId: studentId });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('BADGE_NOT_MANUAL');

    const rows = await db.db
      .select()
      .from(user_badges)
      .where(and(eq(user_badges.userId, studentId), eq(user_badges.badgeId, automaticBadgeId)));
    expect(rows).toHaveLength(0);
  });

  it('awarding an inactive manual badge is 400 BADGE_INACTIVE, not a silent bypass (owner ruling 2026-08-29)', async (context) => {
    if (!dockerAvailable) {
      context.skip();
      return;
    }

    const res = await award(inactiveManualBadgeId, teacherToken, { userId: studentId });
    expect(res.status).toBe(400);
    expect(res.body.error.code).toBe('BADGE_INACTIVE');

    const rows = await db.db
      .select()
      .from(user_badges)
      .where(
        and(eq(user_badges.userId, studentId), eq(user_badges.badgeId, inactiveManualBadgeId)),
      );
    expect(rows).toHaveLength(0);
  });

  it('a non-teacher cannot award a badge', async (context) => {
    if (!dockerAvailable) {
      context.skip();
      return;
    }

    const res = await award(manualBadgeId, studentToken, { userId: studentId });
    expect(res.status).toBe(403);
  });

  it('GET /me/badges lists the awarded badge for its holder, resolved to the requested locale', async (context) => {
    if (!dockerAvailable) {
      context.skip();
      return;
    }

    // The manual badge was already awarded to the student by the first test above.
    const res = await request(app.getHttpServer())
      .get('/v1/me/badges')
      .set('Authorization', `Bearer ${studentToken}`)
      .set('Accept-Language', 'en');

    expect(res.status).toBe(200);
    const body = meBadgesResponseSchema.parse(res.body);
    const entry = body.data.find((b) => b.slug === 'award-endpoint-manual');
    expect(entry).toMatchObject({
      name: 'Award Endpoint Badge',
      locale: 'en',
      translationFallback: false,
      reason: 'excellent work',
    });
  });

  it("GET /me/badges is isolated per user — one user's badges never show up in another user's list", async (context) => {
    if (!dockerAvailable) {
      context.skip();
      return;
    }

    // The manual badge was already awarded to `studentId` by an earlier test in this
    // file; `otherStudentId` never received it.
    const res = await request(app.getHttpServer())
      .get('/v1/me/badges')
      .set('Authorization', `Bearer ${otherStudentToken}`)
      .set('Accept-Language', 'en');

    expect(res.status).toBe(200);
    const body = meBadgesResponseSchema.parse(res.body);
    expect(body.data.some((b) => b.slug === 'award-endpoint-manual')).toBe(false);
    expect(otherStudentId).not.toBe(studentId);
  });
});
