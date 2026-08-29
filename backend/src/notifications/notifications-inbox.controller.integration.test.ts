import { randomUUID } from 'node:crypto';
import path from 'node:path';

import { type INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { sql } from 'drizzle-orm';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { meNotificationsResponseSchema, notificationSchema } from '@knowhub/contracts';

import { AppModule } from '../app.module';
import { BETTER_AUTH } from '../auth/auth.constants';
import type { KnowHubAuth } from '../auth/create-better-auth';
import { AppConfigModule } from '../config/app-config.module';
import { validEnvFixture } from '../config/env.schema';
import { closeDbClient, createDbClient, type DbClient } from '../db/client';
import { routesOutsideV1Prefix } from '../http-routes-outside-v1';
import { ApiExceptionFilter } from '../http/api-exception.filter';
import {
  isContainerRuntimeAvailable,
  startInfraTestContainers,
  type StartedInfraTestContainers,
} from '../testing/infra-containers';
import { IntegrationConfigModule } from '../testing/integration-config.module';
import { NotificationsProducer } from './notifications-producer.service';

/**
 * `GET /me/notifications`, `POST /me/notifications/{id}/read` (docs/05-API.md §
 * Moderation (admin panel)) over the real HTTP surface, plus `NotificationsProducer`
 * wired through the app's DI container the way a Phase 7 moderation task will use it.
 * `NotificationsProducer.create`'s own payload-shape rejection is a unit test
 * (`notifications-producer.service.test.ts` — mocked repository, no DB needed for that
 * check); this file proves the insert actually lands, list pagination, `unreadOnly`, mark
 * -read idempotency and cross-user isolation against real Postgres.
 */
describe('GET /me/notifications, POST /me/notifications/{id}/read (Testcontainers)', () => {
  let infra: StartedInfraTestContainers | undefined;
  let dockerAvailable = false;
  let app: INestApplication;
  let auth: KnowHubAuth;
  let db: DbClient;
  let producer: NotificationsProducer;
  let studentAToken: string;
  let studentAId: string;
  let studentBToken: string;
  let studentBId: string;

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
    producer = moduleRef.get(NotificationsProducer);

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

    [studentAToken, studentAId] = await signUp(
      'notifications-student-a@example.com',
      'Notifications Student A',
    );
    [studentBToken, studentBId] = await signUp(
      'notifications-student-b@example.com',
      'Notifications Student B',
    );
  }, 180_000);

  afterAll(async () => {
    if (db) {
      await closeDbClient(db);
    }
    await app?.close();
    await infra?.stop();
  });

  function list(token: string, query = '') {
    return request(app.getHttpServer())
      .get(`/v1/me/notifications${query}`)
      .set('Authorization', `Bearer ${token}`);
  }

  function markRead(token: string, id: string) {
    return request(app.getHttpServer())
      .post(`/v1/me/notifications/${id}/read`)
      .set('Authorization', `Bearer ${token}`)
      .send({});
  }

  it('the producer inserts a typed notification and GET /me/notifications returns it, isolated per user', async (context) => {
    if (!dockerAvailable) {
      context.skip();
      return;
    }

    const targetId = '11111111-1111-4111-8111-111111111111';
    await producer.create({
      userId: studentAId,
      type: 'content.approved',
      payload: { targetType: 'content', targetId },
    });
    await producer.create({
      userId: studentBId,
      type: 'application.rejected',
      payload: { applicationId: '22222222-2222-4222-8222-222222222222' },
    });

    const resA = await list(studentAToken);
    expect(resA.status).toBe(200);
    const bodyA = meNotificationsResponseSchema.parse(resA.body);
    expect(bodyA.data).toHaveLength(1);
    expect(bodyA.data[0]).toMatchObject({
      type: 'content.approved',
      payload: { targetType: 'content', targetId },
      readAt: null,
    });

    // Cross-user isolation: student B's own notification never appears for student A,
    // and vice versa.
    const resB = await list(studentBToken);
    const bodyB = meNotificationsResponseSchema.parse(resB.body);
    expect(bodyB.data).toHaveLength(1);
    expect(bodyB.data[0]?.type).toBe('application.rejected');
    expect(bodyA.data.some((n) => n.type === 'application.rejected')).toBe(false);
  });

  it('pages correctly with a limit and a cursor', async (context) => {
    if (!dockerAvailable) {
      context.skip();
      return;
    }

    // Student A already holds 1 notification from the previous test; add 2 more so there
    // are 3 total, then page through with limit=2.
    await producer.create({
      userId: studentAId,
      type: 'content.rejected',
      payload: {
        targetType: 'library_item',
        targetId: '33333333-3333-4333-8333-333333333333',
      },
    });
    await producer.create({
      userId: studentAId,
      type: 'content.changes_requested',
      payload: { targetType: 'test', targetId: '44444444-4444-4444-8444-444444444444' },
    });

    const firstPage = await list(studentAToken, '?limit=2');
    expect(firstPage.status).toBe(200);
    const firstBody = meNotificationsResponseSchema.parse(firstPage.body);
    expect(firstBody.data).toHaveLength(2);
    expect(firstBody.meta.hasMore).toBe(true);
    expect(firstBody.meta.nextCursor).toBeDefined();

    const secondPage = await list(
      studentAToken,
      `?limit=2&cursor=${encodeURIComponent(firstBody.meta.nextCursor!)}`,
    );
    expect(secondPage.status).toBe(200);
    const secondBody = meNotificationsResponseSchema.parse(secondPage.body);
    expect(secondBody.data).toHaveLength(1);
    expect(secondBody.meta.hasMore).toBe(false);

    // No id repeated and no id skipped across the two pages.
    const firstIds = firstBody.data.map((n) => n.id);
    const secondIds = secondBody.data.map((n) => n.id);
    expect(new Set([...firstIds, ...secondIds]).size).toBe(3);
  });

  it('unreadOnly filters to unread rows only, and the query plan uses the notifications_unread partial index', async (context) => {
    if (!dockerAvailable) {
      context.skip();
      return;
    }

    const unreadCountBefore = (await list(studentAToken, '?unreadOnly=true&limit=50')).body.data
      .length as number;
    expect(unreadCountBefore).toBe(3); // the 3 notifications from the previous two tests

    // Mark one read, then unreadOnly must drop it while the plain list still shows it.
    const targetId = await db.db.execute(
      sql`select id from notifications where user_id = ${studentAId} order by created_at asc limit 1`,
    );
    const idToRead = (targetId.rows[0] as { id: string }).id;
    const readRes = await markRead(studentAToken, idToRead);
    expect(readRes.status).toBe(200);

    const unreadAfter = meNotificationsResponseSchema.parse(
      (await list(studentAToken, '?unreadOnly=true&limit=50')).body,
    );
    expect(unreadAfter.data).toHaveLength(2);
    expect(unreadAfter.data.some((n) => n.id === idToRead)).toBe(false);

    const allAfter = meNotificationsResponseSchema.parse(
      (await list(studentAToken, '?limit=50')).body,
    );
    expect(allAfter.data).toHaveLength(3);
    expect(allAfter.data.some((n) => n.id === idToRead)).toBe(true);

    // The `unreadOnly` query shape — `user_id = ? AND read_at IS NULL`, ordered by
    // `created_at DESC` — must be answered by `notifications_unread`
    // (`(user_id, created_at DESC) WHERE read_at IS NULL`), not a sequential scan.
    const plan = await db.db.execute(sql`
      EXPLAIN SELECT * FROM notifications
      WHERE user_id = ${studentAId} AND read_at IS NULL
      ORDER BY created_at DESC
      LIMIT 51
    `);
    const planText = plan.rows.map((row) => Object.values(row as object)[0]).join('\n');
    expect(planText).toContain('notifications_unread');
  });

  it('mark-read is idempotent — a second call on an already-read notification leaves read_at unchanged', async (context) => {
    if (!dockerAvailable) {
      context.skip();
      return;
    }

    const targetId = await db.db.execute(
      sql`select id from notifications where user_id = ${studentAId} and read_at is null order by created_at asc limit 1`,
    );
    const notificationId = (targetId.rows[0] as { id: string }).id;

    const first = await markRead(studentAToken, notificationId);
    expect(first.status).toBe(200);
    const firstBody = notificationSchema.parse(first.body);
    expect(firstBody.readAt).not.toBeNull();

    const second = await markRead(studentAToken, notificationId);
    expect(second.status).toBe(200);
    const secondBody = notificationSchema.parse(second.body);
    expect(secondBody.readAt).toBe(firstBody.readAt);
  });

  it("mark-read on another user's notification id is 404 NOT_FOUND, not 403", async (context) => {
    if (!dockerAvailable) {
      context.skip();
      return;
    }

    const targetId = await db.db.execute(
      sql`select id from notifications where user_id = ${studentAId} limit 1`,
    );
    const studentANotificationId = (targetId.rows[0] as { id: string }).id;

    const res = await markRead(studentBToken, studentANotificationId);
    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe('NOT_FOUND');
  });

  it('mark-read on a nonexistent id is also 404 NOT_FOUND', async (context) => {
    if (!dockerAvailable) {
      context.skip();
      return;
    }

    const res = await markRead(studentAToken, randomUUID());
    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe('NOT_FOUND');
  });
});
