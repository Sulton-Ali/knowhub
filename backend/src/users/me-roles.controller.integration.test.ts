import path from 'node:path';

import { type INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { ErrorCode, apiErrorEnvelopeSchema, meRolesResponseSchema } from '@knowhub/contracts';

import { AppModule } from '../app.module';
import { BETTER_AUTH } from '../auth/auth.constants';
import type { KnowHubAuth } from '../auth/create-better-auth';
import { AppConfigModule } from '../config/app-config.module';
import { validEnvFixture } from '../config/env.schema';
import { closeDbClient, createDbClient } from '../db/client';
import { routesOutsideV1Prefix } from '../http-routes-outside-v1';
import { ApiExceptionFilter } from '../http/api-exception.filter';
import {
  isContainerRuntimeAvailable,
  startInfraTestContainers,
  type StartedInfraTestContainers,
} from '../testing/infra-containers';
import { IntegrationConfigModule } from '../testing/integration-config.module';
import { UsersRolesService } from './users-roles.service';

/**
 * `GET /me/roles` (docs/05-API.md § Moderation (admin panel), owner ruling R1,
 * 2026-08-31) over the real HTTP surface — through the controller/service/repository
 * stack, the same pattern `scoring.integration.test.ts` uses for `GET /me/stats`. Proves
 * the three things a unit test on a mocked service can't: a fresh signup already gets
 * `['student']` (`UsersSignupProvisioningService.provisionOnSignup` grants it in the same
 * transaction as the profile insert — no user ever legitimately has zero rows through the
 * normal signup path, so the "empty roles" case in the contract/service unit tests is the
 * one no live user hits, not this one), a caller with additional granted roles sees every
 * one of them, and the route is genuinely guarded (`401`), not just documented as such.
 */
describe('GET /me/roles (Testcontainers)', () => {
  let infra: StartedInfraTestContainers | undefined;
  let dockerAvailable = false;
  let app: INestApplication;
  let auth: KnowHubAuth;
  let rolesService: UsersRolesService;
  let userCounter = 0;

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
    rolesService = moduleRef.get(UsersRolesService);
  }, 180_000);

  afterAll(async () => {
    await app?.close();
    await infra?.stop();
  });

  async function signUpUser(): Promise<{ userId: string; token: string }> {
    userCounter += 1;
    const email = `me-roles-user-${userCounter}@example.com`;
    const signUp = await auth.api.signUpEmail({
      body: { name: 'Me Roles User', email, password: 'ValidPass123!' } as never,
      headers: new Headers(),
    });
    const signIn = await auth.api.signInEmail({
      body: { email, password: 'ValidPass123!' },
      headers: new Headers(),
    });
    return { userId: signUp.user.id, token: signIn.token };
  }

  function getRoles(token?: string) {
    const req = request(app.getHttpServer()).get('/v1/me/roles');
    if (token !== undefined) {
      req.set('Authorization', `Bearer ${token}`);
    }
    return req.send();
  }

  it('200 with { roles: ["student"] } for a brand-new user — signup provisions it, and this is never a 404', async (context) => {
    if (!dockerAvailable) {
      context.skip();
      return;
    }
    const { token } = await signUpUser();

    const res = await getRoles(token);

    expect(res.status).toBe(200);
    const parsed = meRolesResponseSchema.parse(res.body);
    expect(parsed).toEqual({ roles: ['student'] });
  });

  it('200 with every role the caller holds, including ones granted after signup', async (context) => {
    if (!dockerAvailable) {
      context.skip();
      return;
    }
    const { userId, token } = await signUpUser();
    await rolesService.grantRole({ targetUserId: userId, role: 'teacher', actorId: userId });

    const res = await getRoles(token);

    expect(res.status).toBe(200);
    const parsed = meRolesResponseSchema.parse(res.body);
    expect(parsed.roles.sort()).toEqual(['student', 'teacher']);
  });

  it("does not leak another caller's roles", async (context) => {
    if (!dockerAvailable) {
      context.skip();
      return;
    }
    const userA = await signUpUser();
    const userB = await signUpUser();
    await rolesService.grantRole({
      targetUserId: userA.userId,
      role: 'moderator',
      actorId: userA.userId,
    });

    const resB = await getRoles(userB.token);

    expect(resB.status).toBe(200);
    // B holds only the auto-provisioned `student` role — never A's moderator grant.
    expect(meRolesResponseSchema.parse(resB.body).roles).toEqual(['student']);
  });

  it('401 UNAUTHENTICATED without a session', async (context) => {
    if (!dockerAvailable) {
      context.skip();
      return;
    }
    const res = await getRoles();

    expect(res.status).toBe(401);
    expect(apiErrorEnvelopeSchema.parse(res.body).error.code).toBe(ErrorCode.UNAUTHENTICATED);
  });
});
