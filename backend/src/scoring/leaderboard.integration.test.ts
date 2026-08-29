import { randomUUID } from 'node:crypto';
import path from 'node:path';

import { getQueueToken } from '@nestjs/bullmq';
import { type INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { ErrorCode, apiErrorEnvelopeSchema, leaderboardResponseSchema } from '@knowhub/contracts';

import { AppModule } from '../app.module';
import { AppConfigModule } from '../config/app-config.module';
import { validEnvFixture } from '../config/env.schema';
import { closeDbClient, createDbClient, type DbClient } from '../db/client';
import { DRIZZLE } from '../db/db.constants';
import { seedDatabase } from '../db/seed';
import { routesOutsideV1Prefix } from '../http-routes-outside-v1';
import { ApiExceptionFilter } from '../http/api-exception.filter';
import { MEDIA_PROCESS_QUEUE } from '../media/media-process.constants';
import { EMAIL_SEND_QUEUE } from '../notifications/email-send.constants';
import {
  isContainerRuntimeAvailable,
  startInfraTestContainers,
  type StartedInfraTestContainers,
} from '../testing/infra-containers';
import { IntegrationConfigModule } from '../testing/integration-config.module';
import { insertAttempt } from './scoring-test-fixtures';
import {
  insertCategory,
  insertPointEventAt,
  insertTestForCategory,
  insertUser,
} from './leaderboard-test-fixtures';
import { LeaderboardMaterialiseRepository } from './leaderboard-materialise.repository';

/**
 * `GET /leaderboard` end to end (docs/05-API.md § Scoring and gamification), through the
 * real controller/service/repository stack. The materialisation SQL itself is proven at
 * the repository level (`leaderboard-materialise.repository.integration.test.ts`); this
 * file proves the read side: no auth required, `VALIDATION_FAILED` on an inconsistent
 * scope/scopeId, an empty partition is a 200 with an empty page (never a 404), the
 * response parses against `leaderboardResponseSchema` (displayName included), and one
 * category's board never returns another category's rows.
 */
describe('GET /leaderboard (Testcontainers)', () => {
  let infra: StartedInfraTestContainers | undefined;
  let dockerAvailable = false;
  let app: INestApplication;
  let dbClient: DbClient;
  let materialiseRepository: LeaderboardMaterialiseRepository;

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
      .useValue({ add: async () => undefined })
      .compile();

    app = moduleRef.createNestApplication();
    app.useGlobalFilters(new ApiExceptionFilter());
    app.setGlobalPrefix('v1', { exclude: [...routesOutsideV1Prefix] });
    await app.init();

    dbClient = moduleRef.get(DRIZZLE);
    materialiseRepository = new LeaderboardMaterialiseRepository(dbClient);
  }, 180_000);

  afterAll(async () => {
    await app?.close();
    await infra?.stop();
  });

  function getLeaderboard(query: Record<string, string>) {
    return request(app.getHttpServer()).get('/v1/leaderboard').query(query).send();
  }

  it('200 with an empty page for a partition nobody has qualified for yet — never a 404', async (context) => {
    if (!dockerAvailable) {
      context.skip();
      return;
    }
    const category = await insertCategory(dbClient, { slug: 'lb-http-empty-category' });

    const res = await getLeaderboard({ scope: 'category', scopeId: category, period: 'weekly' });

    expect(res.status).toBe(200);
    const parsed = leaderboardResponseSchema.parse(res.body);
    expect(parsed.data).toEqual([]);
    expect(parsed.meta.hasMore).toBe(false);
  });

  it('400 VALIDATION_FAILED when scope=category is requested without a scopeId', async (context) => {
    if (!dockerAvailable) {
      context.skip();
      return;
    }
    const res = await getLeaderboard({ scope: 'category', period: 'weekly' });

    expect(res.status).toBe(400);
    expect(apiErrorEnvelopeSchema.parse(res.body).error.code).toBe(ErrorCode.VALIDATION_FAILED);
  });

  it('400 VALIDATION_FAILED when scope=teacher is requested without a scopeId', async (context) => {
    if (!dockerAvailable) {
      context.skip();
      return;
    }
    const res = await getLeaderboard({ scope: 'teacher', period: 'monthly' });

    expect(res.status).toBe(400);
    expect(apiErrorEnvelopeSchema.parse(res.body).error.code).toBe(ErrorCode.VALIDATION_FAILED);
  });

  it('400 VALIDATION_FAILED for an unrecognised scope', async (context) => {
    if (!dockerAvailable) {
      context.skip();
      return;
    }
    const res = await getLeaderboard({ scope: 'friends', period: 'all_time' });

    expect(res.status).toBe(400);
    expect(apiErrorEnvelopeSchema.parse(res.body).error.code).toBe(ErrorCode.VALIDATION_FAILED);
  });

  it('400 VALIDATION_FAILED when scope=global carries a stray scopeId', async (context) => {
    if (!dockerAvailable) {
      context.skip();
      return;
    }
    const res = await getLeaderboard({
      scope: 'global',
      period: 'all_time',
      scopeId: randomUUID(),
    });

    expect(res.status).toBe(400);
    expect(apiErrorEnvelopeSchema.parse(res.body).error.code).toBe(ErrorCode.VALIDATION_FAILED);
  });

  it('is public — no Authorization header required', async (context) => {
    if (!dockerAvailable) {
      context.skip();
      return;
    }
    const res = await getLeaderboard({ scope: 'global', period: 'all_time' });

    expect(res.status).toBe(200);
  });

  it('returns ranked rows with a hydrated displayName, and never leaks another category into this one', async (context) => {
    if (!dockerAvailable) {
      context.skip();
      return;
    }
    const teacherA = await insertUser(dbClient, randomUUID());
    const teacherB = await insertUser(dbClient, randomUUID());
    // A name deliberately NOT equal to the id — `scoring-test-fixtures.ts`'s `insertUser`
    // defaults `name` to `id`, which would make a `displayName: expect.any(String)`
    // assertion pass even if the repository accidentally echoed the id back instead of
    // hydrating `auth_user.name`. Asserting the exact string below closes that hole.
    const studentAName = 'Amira Yusupova';
    const studentA = await insertUser(dbClient, randomUUID(), { name: studentAName });
    const studentB = await insertUser(dbClient, randomUUID());

    const categoryA = await insertCategory(dbClient, { slug: 'lb-http-category-a' });
    const categoryB = await insertCategory(dbClient, { slug: 'lb-http-category-b' });
    const testA = await insertTestForCategory(dbClient, {
      categoryId: categoryA,
      authorId: teacherA,
    });
    const testB = await insertTestForCategory(dbClient, {
      categoryId: categoryB,
      authorId: teacherB,
    });

    const attemptA = await insertAttempt(dbClient, {
      testId: testA,
      userId: studentA,
      attemptNo: 1,
      status: 'submitted',
      passed: true,
    });
    await insertPointEventAt(dbClient, {
      userId: studentA,
      sourceType: 'test_attempt',
      sourceId: attemptA,
      points: 12,
      createdAt: new Date('2026-08-17T00:00:00.000Z'),
    });

    const attemptB = await insertAttempt(dbClient, {
      testId: testB,
      userId: studentB,
      attemptNo: 1,
      status: 'submitted',
      passed: true,
    });
    await insertPointEventAt(dbClient, {
      userId: studentB,
      sourceType: 'test_attempt',
      sourceId: attemptB,
      points: 40,
      createdAt: new Date('2026-08-17T00:00:00.000Z'),
    });

    await materialiseRepository.materialise(new Date('2026-08-17T00:00:00.000Z'));

    const resA = await getLeaderboard({
      scope: 'category',
      scopeId: categoryA,
      period: 'all_time',
    });
    expect(resA.status).toBe(200);
    const parsedA = leaderboardResponseSchema.parse(resA.body);
    expect(parsedA.data).toEqual([
      expect.objectContaining({
        userId: studentA,
        points: 12,
        rank: 1,
        displayName: studentAName,
      }),
    ]);
    // Category B's student never appears in category A's board.
    expect(parsedA.data.some((row) => row.userId === studentB)).toBe(false);

    const resB = await getLeaderboard({
      scope: 'category',
      scopeId: categoryB,
      period: 'all_time',
    });
    const parsedB = leaderboardResponseSchema.parse(resB.body);
    expect(parsedB.data).toEqual([
      expect.objectContaining({ userId: studentB, points: 40, rank: 1 }),
    ]);
  });

  it('a suspended account and a soft-deleted account materialised into the board do not appear in the response (owner ruling, 2026-08-29)', async (context) => {
    if (!dockerAvailable) {
      context.skip();
      return;
    }
    const teacher = await insertUser(dbClient, randomUUID());
    const activeStudent = await insertUser(dbClient, randomUUID());
    const suspendedStudent = await insertUser(dbClient, randomUUID(), { status: 'suspended' });
    const deletedStudent = await insertUser(dbClient, randomUUID(), { status: 'deleted' });

    const category = await insertCategory(dbClient, { slug: 'lb-http-visibility-category' });
    const test = await insertTestForCategory(dbClient, { categoryId: category, authorId: teacher });
    const asOf = new Date('2026-08-17T00:00:00.000Z');

    // Ranked highest to lowest: suspended (30) > deleted (20) > active (10) — so the
    // active student's visible rank (after filtering) differs from its materialised rank,
    // which is the "ranks can show gaps" behaviour the doc sentence below pins.
    for (const [userId, points] of [
      [suspendedStudent, 30],
      [deletedStudent, 20],
      [activeStudent, 10],
    ] as const) {
      const attempt = await insertAttempt(dbClient, {
        testId: test,
        userId,
        attemptNo: 1,
        status: 'submitted',
        passed: true,
      });
      await insertPointEventAt(dbClient, {
        userId,
        sourceType: 'test_attempt',
        sourceId: attempt,
        points,
        createdAt: asOf,
      });
    }

    await materialiseRepository.materialise(asOf);

    const res = await getLeaderboard({ scope: 'category', scopeId: category, period: 'all_time' });
    expect(res.status).toBe(200);
    const parsed = leaderboardResponseSchema.parse(res.body);

    // Only the active student is visible — materialised rank 3 (behind two higher
    // point totals), but it is the ONLY row here, so a gap in the rank sequence (no rank
    // 1 or 2 in the response) is the expected, accepted shape, not a bug.
    expect(parsed.data).toEqual([
      expect.objectContaining({ userId: activeStudent, points: 10, rank: 3 }),
    ]);
    expect(parsed.data.some((row) => row.userId === suspendedStudent)).toBe(false);
    expect(parsed.data.some((row) => row.userId === deletedStudent)).toBe(false);
  });
});
