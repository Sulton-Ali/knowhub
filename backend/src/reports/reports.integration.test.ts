import path from 'node:path';
import { randomUUID } from 'node:crypto';

import { type INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { and, eq } from 'drizzle-orm';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { reportSchema, reportsResponseSchema } from '@knowhub/contracts';

import { AppModule } from '../app.module';
import { BETTER_AUTH } from '../auth/auth.constants';
import type { KnowHubAuth } from '../auth/create-better-auth';
import { AppConfigModule } from '../config/app-config.module';
import { validEnvFixture } from '../config/env.schema';
import { closeDbClient, createDbClient, type DbClient } from '../db/client';
import { audit_log, user_roles } from '../db/schema/identity.schema';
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
 * `POST /reports`, `GET /moderation/reports`, `POST /moderation/reports/{id}/resolve`
 * (docs/05-API.md § Moderation (admin panel); `04-DATA-MODEL.md` § 9 — `reports`) over
 * the real HTTP surface.
 */
describe('Reports HTTP (Testcontainers)', () => {
  let infra: StartedInfraTestContainers | undefined;
  let dockerAvailable = false;
  let app: INestApplication;
  let auth: KnowHubAuth;
  let db: DbClient;
  let reporterToken: string;
  let reporterId: string;
  let otherUserToken: string;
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

    [reporterToken, reporterId] = await signUp('reports-reporter@example.com', 'Reporter');
    [otherUserToken] = await signUp('reports-other@example.com', 'Other User');
    [moderatorToken, moderatorId] = await signUp('reports-moderator@example.com', 'Moderator');
    await db.db.insert(user_roles).values({ userId: moderatorId, role: 'moderator' });
  }, 180_000);

  afterAll(async () => {
    if (db) {
      await closeDbClient(db);
    }
    await app?.close();
    await infra?.stop();
  });

  function fileReport(token: string, body: Record<string, unknown>) {
    return request(app.getHttpServer())
      .post('/v1/reports')
      .set('Authorization', `Bearer ${token}`)
      .send(body);
  }

  function listReports(token: string, query: Record<string, string> = {}) {
    return request(app.getHttpServer())
      .get('/v1/moderation/reports')
      .query(query)
      .set('Authorization', `Bearer ${token}`);
  }

  function resolveReport(id: string, token: string, status: 'resolved' | 'dismissed') {
    return request(app.getHttpServer())
      .post(`/v1/moderation/reports/${id}/resolve`)
      .set('Authorization', `Bearer ${token}`)
      .send({ status });
  }

  it('file → moderator lists it under open → moderator resolves — status transitions, reporter survives, audit row written', async (context) => {
    if (!dockerAvailable) {
      context.skip();
      return;
    }

    const targetId = randomUUID();
    const fileRes = await fileReport(reporterToken, {
      targetType: 'content',
      targetId,
      reason: 'spam',
      details: 'this looks like spam',
    });
    expect(fileRes.status).toBe(201);
    const filed = reportSchema.parse(fileRes.body);
    expect(filed.status).toBe('open');
    // Reporter survives on the row as-is — no hard-delete path exists in this app
    // (soft-delete only), so this pins the normal (non-deleted) case: `reporterId` is the
    // filer's id, not null.
    expect(filed.reporterId).toBe(reporterId);
    expect(filed.resolvedBy).toBeNull();
    expect(filed.resolvedAt).toBeNull();

    const openList = await listReports(moderatorToken, { status: 'open' });
    expect(openList.status).toBe(200);
    const openBody = reportsResponseSchema.parse(openList.body);
    expect(openBody.data.some((r) => r.id === filed.id)).toBe(true);

    const resolveRes = await resolveReport(filed.id, moderatorToken, 'resolved');
    expect(resolveRes.status).toBe(200);
    const resolved = reportSchema.parse(resolveRes.body);
    expect(resolved.status).toBe('resolved');
    expect(resolved.resolvedBy).toBe(moderatorId);
    expect(resolved.resolvedAt).not.toBeNull();

    // No longer under `open`, now under `resolved`.
    const openAfter = await listReports(moderatorToken, { status: 'open' });
    expect(reportsResponseSchema.parse(openAfter.body).data.some((r) => r.id === filed.id)).toBe(
      false,
    );
    const resolvedAfter = await listReports(moderatorToken, { status: 'resolved' });
    expect(
      reportsResponseSchema.parse(resolvedAfter.body).data.some((r) => r.id === filed.id),
    ).toBe(true);

    const auditRows = await db.db
      .select()
      .from(audit_log)
      .where(and(eq(audit_log.action, 'report.resolve'), eq(audit_log.targetId, filed.id)));
    expect(auditRows.length).toBeGreaterThan(0);
    expect(auditRows.every((row) => row.actorId === moderatorId)).toBe(true);
    expect(auditRows.every((row) => row.targetType === 'report')).toBe(true);
  });

  it('dismiss path; a second resolve is 409 ALREADY_DECIDED and leaves the row unchanged', async (context) => {
    if (!dockerAvailable) {
      context.skip();
      return;
    }

    const targetId = randomUUID();
    const fileRes = await fileReport(reporterToken, {
      targetType: 'library_item',
      targetId,
      reason: 'inappropriate',
    });
    const filed = reportSchema.parse(fileRes.body);

    const firstResolve = await resolveReport(filed.id, moderatorToken, 'dismissed');
    expect(firstResolve.status).toBe(200);
    const dismissed = reportSchema.parse(firstResolve.body);
    expect(dismissed.status).toBe('dismissed');
    expect(dismissed.resolvedBy).toBe(moderatorId);

    const secondResolve = await resolveReport(filed.id, moderatorToken, 'resolved');
    expect(secondResolve.status).toBe(409);
    expect(secondResolve.body.error.code).toBe('ALREADY_DECIDED');

    const [row] = await db.db.select().from(reports).where(eq(reports.id, filed.id));
    expect(row?.status).toBe('dismissed');
    expect(row?.resolvedBy).toBe(moderatorId);
    expect(row?.resolvedAt?.toISOString()).toBe(dismissed.resolvedAt);
  });

  it('a resolve on an id that does not exist is 404 NOT_FOUND, not 409', async (context) => {
    if (!dockerAvailable) {
      context.skip();
      return;
    }

    const res = await resolveReport(randomUUID(), moderatorToken, 'resolved');
    expect(res.status).toBe(404);
    expect(res.body.error.code).toBe('NOT_FOUND');
  });

  it('the same user can file the same target twice — no uniqueness guard, two distinct rows', async (context) => {
    if (!dockerAvailable) {
      context.skip();
      return;
    }

    const targetId = randomUUID();
    const body = { targetType: 'test' as const, targetId, reason: 'duplicate check' };
    const first = await fileReport(reporterToken, body);
    const second = await fileReport(reporterToken, body);
    expect(first.status).toBe(201);
    expect(second.status).toBe(201);
    expect(reportSchema.parse(first.body).id).not.toBe(reportSchema.parse(second.body).id);
  });

  it('authorization: anonymous cannot file or list; any authenticated user can file; only a moderator can list or resolve', async (context) => {
    if (!dockerAvailable) {
      context.skip();
      return;
    }

    const anonFile = await request(app.getHttpServer())
      .post('/v1/reports')
      .send({ targetType: 'content', targetId: randomUUID(), reason: 'x' });
    expect(anonFile.status).toBe(401);

    const anonList = await request(app.getHttpServer()).get('/v1/moderation/reports');
    expect(anonList.status).toBe(401);

    const nonModFile = await fileReport(otherUserToken, {
      targetType: 'content',
      targetId: randomUUID(),
      reason: 'authz check',
    });
    expect(nonModFile.status).toBe(201);
    const filedByNonMod = reportSchema.parse(nonModFile.body);

    const nonModList = await listReports(otherUserToken);
    expect(nonModList.status).toBe(403);

    const nonModResolve = await resolveReport(filedByNonMod.id, otherUserToken, 'resolved');
    expect(nonModResolve.status).toBe(403);
  });
});
