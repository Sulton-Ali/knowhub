import { randomUUID } from 'node:crypto';
import path from 'node:path';

import { getQueueToken } from '@nestjs/bullmq';
import { type INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import {
  ErrorCode,
  apiErrorEnvelopeSchema,
  meStatsResponseSchema,
  mePointsResponseSchema,
} from '@knowhub/contracts';

import { AppModule } from '../app.module';
import { BETTER_AUTH } from '../auth/auth.constants';
import type { KnowHubAuth } from '../auth/create-better-auth';
import { AppConfigModule } from '../config/app-config.module';
import { validEnvFixture } from '../config/env.schema';
import { closeDbClient, createDbClient, type DbClient } from '../db/client';
import { DRIZZLE } from '../db/db.constants';
import { seedDatabase } from '../db/seed';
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
import {
  insertAttempt,
  insertLeaderboardEntry,
  insertPointEvent,
  insertTest,
  insertUser,
} from './scoring-test-fixtures';

/**
 * `GET /me/stats` and `GET /me/points` end to end (docs/05-API.md § Scoring and
 * gamification), through the real controller/service/repository stack. The rebuild
 * exactness itself is proven at the repository level
 * (`scoring-rebuild.repository.integration.test.ts`); this file proves the read side: a
 * fresh user gets zeros (not a 404), `/me/points` pages newest-first, and — the point most
 * worth a real HTTP round trip — a caller can never read another user's stats or ledger.
 */
function extractTokenFromVerifyUrl(verifyUrl: string): string {
  const token = new URL(verifyUrl).searchParams.get('token');
  if (!token) {
    throw new Error('verifyUrl missing token query param');
  }
  return token;
}

describe('GET /me/stats and GET /me/points (Testcontainers)', () => {
  let infra: StartedInfraTestContainers | undefined;
  let dockerAvailable = false;
  let app: INestApplication;
  let auth: KnowHubAuth;
  let dbClient: DbClient;
  let userCounter = 0;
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
      .useValue({ add: async () => undefined, getJob: async () => undefined })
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

  async function signUpVerifiedUser(): Promise<{ userId: string; token: string }> {
    userCounter += 1;
    const email = `scoring-user-${userCounter}@example.com`;
    enqueued.length = 0;

    const signUp = await auth.api.signUpEmail({
      body: { name: 'Scoring User', email, password: 'ValidPass123!' } as never,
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
    return { userId: signUp.user.id, token: signIn.token };
  }

  function getStats(token?: string) {
    const req = request(app.getHttpServer()).get('/v1/me/stats');
    if (token !== undefined) {
      req.set('Authorization', `Bearer ${token}`);
    }
    return req.send();
  }

  function getPoints(token: string, query?: Record<string, string>) {
    const req = request(app.getHttpServer()).get('/v1/me/points');
    if (query) {
      req.query(query);
    }
    return req.set('Authorization', `Bearer ${token}`).send();
  }

  it('200 with an all-zero body for a brand-new user — never a 404', async (context) => {
    if (!dockerAvailable) {
      context.skip();
      return;
    }
    const { token } = await signUpVerifiedUser();

    const res = await getStats(token);

    expect(res.status).toBe(200);
    const parsed = meStatsResponseSchema.parse(res.body);
    expect(parsed).toMatchObject({
      totalPoints: 0,
      testsAttempted: 0,
      testsPassed: 0,
      certificatesCount: 0,
      currentStreakDays: 0,
      longestStreakDays: 0,
      lastActiveDate: null,
      rank: null,
    });
  });

  it('401 UNAUTHENTICATED without a session', async (context) => {
    if (!dockerAvailable) {
      context.skip();
      return;
    }
    const res = await getStats();

    expect(res.status).toBe(401);
    expect(apiErrorEnvelopeSchema.parse(res.body).error.code).toBe(ErrorCode.UNAUTHENTICATED);
  });

  it("200 with the real ledger totals once user_stats has been rebuilt for this caller's own data", async (context) => {
    if (!dockerAvailable) {
      context.skip();
      return;
    }
    const { userId, token } = await signUpVerifiedUser();
    const teacher = await insertUser(dbClient, `scoring-http-teacher-${userId}`);
    const testId = await insertTest(dbClient, {
      suffix: `http-${userId}`,
      authorId: teacher,
      pointsReward: 15,
    });
    const attemptId = await insertAttempt(dbClient, {
      testId,
      userId,
      attemptNo: 1,
      status: 'submitted',
      passed: true,
    });
    await insertPointEvent(dbClient, {
      userId,
      sourceType: 'test_attempt',
      sourceId: attemptId,
      points: 15,
    });

    const { ScoringRebuildRepository } = await import('./scoring-rebuild.repository');
    await new ScoringRebuildRepository(dbClient).rebuildForUser(userId);

    const res = await getStats(token);

    expect(res.status).toBe(200);
    expect(meStatsResponseSchema.parse(res.body)).toMatchObject({
      totalPoints: 15,
      testsAttempted: 1,
      testsPassed: 1,
      rank: null,
    });
  });

  it('200 with rank taken from the materialised GLOBAL / all_time leaderboard_entries row', async (context) => {
    if (!dockerAvailable) {
      context.skip();
      return;
    }
    const { userId, token } = await signUpVerifiedUser();
    // `rank` is only ever read alongside a real `user_stats` row (docs/05-API.md § Scoring
    // and gamification: "zero-row synthesis" always reports `rank: null` without looking —
    // see the dedicated test below) — `rebuildForUser` upserts one from empty source tables.
    const { ScoringRebuildRepository } = await import('./scoring-rebuild.repository');
    await new ScoringRebuildRepository(dbClient).rebuildForUser(userId);
    await insertLeaderboardEntry(dbClient, { userId, rank: 4, points: 90 });

    const res = await getStats(token);

    expect(res.status).toBe(200);
    expect(meStatsResponseSchema.parse(res.body).rank).toBe(4);
  });

  it('200 with rank: null when the caller has no leaderboard_entries row, even with a real user_stats row', async (context) => {
    if (!dockerAvailable) {
      context.skip();
      return;
    }
    const { userId, token } = await signUpVerifiedUser();
    const teacher = await insertUser(dbClient, `scoring-http-rank-null-teacher-${userId}`);
    const testId = await insertTest(dbClient, {
      suffix: `http-rank-null-${userId}`,
      authorId: teacher,
      pointsReward: 10,
    });
    const attemptId = await insertAttempt(dbClient, {
      testId,
      userId,
      attemptNo: 1,
      status: 'submitted',
      passed: true,
    });
    await insertPointEvent(dbClient, {
      userId,
      sourceType: 'test_attempt',
      sourceId: attemptId,
      points: 10,
    });
    const { ScoringRebuildRepository } = await import('./scoring-rebuild.repository');
    await new ScoringRebuildRepository(dbClient).rebuildForUser(userId);
    // Deliberately no `insertLeaderboardEntry` call — the materialisation job hasn't run.

    const res = await getStats(token);

    expect(res.status).toBe(200);
    expect(meStatsResponseSchema.parse(res.body).rank).toBeNull();
  });

  it('ignores leaderboard_entries rows outside the GLOBAL / all_time partition for the same user', async (context) => {
    if (!dockerAvailable) {
      context.skip();
      return;
    }
    const { userId, token } = await signUpVerifiedUser();
    const { ScoringRebuildRepository } = await import('./scoring-rebuild.repository');
    await new ScoringRebuildRepository(dbClient).rebuildForUser(userId);
    // Same user, wrong period: scope stays 'global', so this would only leak if the period
    // predicate were dropped.
    await insertLeaderboardEntry(dbClient, { userId, rank: 77, period: 'monthly' });
    // Same user, wrong scope: period stays 'all_time', so this would only leak if the scope
    // predicate were dropped.
    await insertLeaderboardEntry(dbClient, { userId, rank: 88, scope: 'category' });
    // Deliberately no GLOBAL / all_time row for this user.

    const res = await getStats(token);

    expect(res.status).toBe(200);
    expect(meStatsResponseSchema.parse(res.body).rank).toBeNull();
  });

  it("never returns another caller's rank — each user reads only their own leaderboard_entries row", async (context) => {
    if (!dockerAvailable) {
      context.skip();
      return;
    }
    const owner = await signUpVerifiedUser();
    const other = await signUpVerifiedUser();
    // See the previous test: `rank` is only read alongside a real `user_stats` row.
    const { ScoringRebuildRepository } = await import('./scoring-rebuild.repository');
    await new ScoringRebuildRepository(dbClient).rebuildForUser(owner.userId);
    await new ScoringRebuildRepository(dbClient).rebuildForUser(other.userId);
    await insertLeaderboardEntry(dbClient, { userId: owner.userId, rank: 2, points: 50 });
    await insertLeaderboardEntry(dbClient, { userId: other.userId, rank: 9, points: 3 });

    const ownerRes = await getStats(owner.token);
    const otherRes = await getStats(other.token);

    expect(meStatsResponseSchema.parse(ownerRes.body).rank).toBe(2);
    expect(meStatsResponseSchema.parse(otherRes.body).rank).toBe(9);
  });

  it("lists the ledger newest-first, cursor-paginated, and cannot return another user's rows", async (context) => {
    if (!dockerAvailable) {
      context.skip();
      return;
    }
    const owner = await signUpVerifiedUser();
    const other = await signUpVerifiedUser();

    // `idempotent_award` is UNIQUE NULLS NOT DISTINCT on (user_id, source_type,
    // source_id) — a NULL sourceId collides with itself for the SAME user, so repeated
    // badge awards in one test need distinct sourceIds, same as real badge awards would.
    await insertPointEvent(dbClient, {
      userId: owner.userId,
      sourceType: 'badge',
      sourceId: randomUUID(),
      points: 1,
    });
    await new Promise((resolve) => setTimeout(resolve, 5));
    await insertPointEvent(dbClient, {
      userId: owner.userId,
      sourceType: 'badge',
      sourceId: randomUUID(),
      points: 2,
    });
    await new Promise((resolve) => setTimeout(resolve, 5));
    await insertPointEvent(dbClient, {
      userId: owner.userId,
      sourceType: 'badge',
      sourceId: randomUUID(),
      points: 3,
    });
    // Another user's own ledger row — must never appear in `owner`'s page.
    await insertPointEvent(dbClient, {
      userId: other.userId,
      sourceType: 'badge',
      sourceId: randomUUID(),
      points: 999,
    });

    const firstPage = await getPoints(owner.token, { limit: '2' });
    expect(firstPage.status).toBe(200);
    const firstParsed = mePointsResponseSchema.parse(firstPage.body);
    expect(firstParsed.data.map((e) => e.points)).toEqual([3, 2]);
    expect(firstParsed.meta.hasMore).toBe(true);
    expect(firstParsed.meta.nextCursor).toBeDefined();

    const secondPage = await getPoints(owner.token, {
      limit: '2',
      cursor: firstParsed.meta.nextCursor!,
    });
    const secondParsed = mePointsResponseSchema.parse(secondPage.body);
    expect(secondParsed.data.map((e) => e.points)).toEqual([1]);
    expect(secondParsed.meta.hasMore).toBe(false);

    // Every row across both pages belongs to `owner` — `other`'s 999-point row never
    // appears, proving the query is scoped by the authenticated session, not a parameter.
    const allPoints = [...firstParsed.data, ...secondParsed.data];
    expect(allPoints.every((e) => e.points !== 999)).toBe(true);

    const otherPage = mePointsResponseSchema.parse((await getPoints(other.token)).body);
    expect(otherPage.data.map((e) => e.points)).toEqual([999]);
  });

  it('401 UNAUTHENTICATED for /me/points without a session', async (context) => {
    if (!dockerAvailable) {
      context.skip();
      return;
    }
    const res = await request(app.getHttpServer()).get('/v1/me/points').send();

    expect(res.status).toBe(401);
    expect(apiErrorEnvelopeSchema.parse(res.body).error.code).toBe(ErrorCode.UNAUTHENTICATED);
  });

  it('400 VALIDATION_FAILED for a garbage cursor on /me/points', async (context) => {
    if (!dockerAvailable) {
      context.skip();
      return;
    }
    const { token } = await signUpVerifiedUser();

    const res = await getPoints(token, { cursor: 'not-a-real-cursor' });

    expect(res.status).toBe(400);
    expect(apiErrorEnvelopeSchema.parse(res.body).error.code).toBe(ErrorCode.VALIDATION_FAILED);
  });
});
