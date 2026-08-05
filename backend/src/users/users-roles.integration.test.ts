import path from 'node:path';

import { Test } from '@nestjs/testing';
import { and, eq } from 'drizzle-orm';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { AuditRepository } from '../audit/audit.repository';
import { createBetterAuth } from '../auth/create-better-auth';
import { validEnvFixture } from '../config/env.schema';
import type { Env } from '../config/env.schema';
import { closeDbClient, createDbClient } from '../db/client';
import { DRIZZLE } from '../db/db.constants';
import { auth_user } from '../db/schema/auth.schema';
import { audit_log, user_roles } from '../db/schema/identity.schema';
import {
  isContainerRuntimeAvailable,
  startInfraTestContainers,
  type StartedInfraTestContainers,
} from '../testing/infra-containers';
import { IntegrationConfigModule } from '../testing/integration-config.module';
import { ConfigService } from '@nestjs/config';
import { UsersModule } from './users.module';
import { UsersRolesService } from './users-roles.service';

const UUID_V4 = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

const actorId = '01932f5a-0000-7000-8000-000000000001';
const targetUserId = '01932f5a-0000-7000-8000-000000000002';

describe('UsersRolesService (Testcontainers)', () => {
  let infra: StartedInfraTestContainers | undefined;
  let dockerAvailable = false;
  let service: UsersRolesService;
  let moduleRef: Awaited<ReturnType<typeof Test.createTestingModule.prototype.compile>>;

  beforeAll(async () => {
    dockerAvailable = await isContainerRuntimeAvailable();
    if (!dockerAvailable) {
      return;
    }

    infra = await startInfraTestContainers();
    Object.assign(process.env, validEnvFixture, infra.env);

    const client = createDbClient(process.env['DATABASE_URL']!);
    await migrate(client.db, { migrationsFolder: path.join(__dirname, '../../drizzle') });

    await closeDbClient(client);

    moduleRef = await Test.createTestingModule({
      imports: [IntegrationConfigModule.register(), UsersModule],
    }).compile();
    service = moduleRef.get(UsersRolesService);

    const dbClient = moduleRef.get(DRIZZLE);
    await dbClient.db.insert(auth_user).values([
      {
        id: actorId,
        name: 'Actor',
        email: 'actor-integration@example.com',
        emailVerified: true,
      },
      {
        id: targetUserId,
        name: 'Target',
        email: 'target-integration@example.com',
        emailVerified: true,
      },
    ]);
  }, 180_000);

  afterAll(async () => {
    await moduleRef?.close();
    await infra?.stop();
  });

  it('persists audit_log rows on grant and revoke', async (context) => {
    if (!dockerAvailable) {
      context.skip();
    }

    await service.grantRole({
      targetUserId,
      role: 'moderator',
      actorId,
    });

    await service.revokeRole({
      targetUserId,
      role: 'moderator',
      actorId,
    });

    const client = createDbClient(process.env['DATABASE_URL']!);
    const rows = await client.db
      .select()
      .from(audit_log)
      .where(eq(audit_log.targetId, targetUserId));
    await closeDbClient(client);

    const actions = rows.map((row) => row.action).sort();
    expect(actions).toEqual(['role.granted', 'role.revoked']);
    expect(rows.every((row) => row.actorId === actorId)).toBe(true);
  });

  it('writes role audit for better-auth uuid user ids', async (context) => {
    if (!dockerAvailable) {
      context.skip();
    }

    const config = moduleRef.get(ConfigService<Env, true>);
    const dbClient = moduleRef.get(DRIZZLE);
    const auth = createBetterAuth(
      dbClient.db,
      {
        betterAuthSecret: config.get('BETTER_AUTH_SECRET', { infer: true }),
        betterAuthUrl: config.get('BETTER_AUTH_URL', { infer: true }),
        nodeEnv: 'test',
        accessTokenTtl: config.get('ACCESS_TOKEN_TTL', { infer: true }),
        refreshTokenTtl: config.get('REFRESH_TOKEN_TTL', { infer: true }),
        corsOrigins: config.get('CORS_ORIGINS', { infer: true }),
      },
      {
        emailQueue: {
          enqueueVerificationEmail: async () => {},
          enqueuePasswordResetEmail: async () => {},
        },
        signupProvisioning: {
          provisionOnSignup: async () => {},
        },
      },
    );

    const signUp = await auth.api.signUpEmail({
      body: {
        name: 'Better Auth User',
        email: 'better-auth-uuid-role@example.com',
        password: 'ValidPass123!',
      },
      headers: new Headers(),
    });

    const signedUpUserId = signUp.user.id;
    expect(signedUpUserId).toMatch(UUID_V4);

    await service.grantRole({
      targetUserId: signedUpUserId,
      role: 'teacher',
      actorId,
    });

    const auditRows = await dbClient.db
      .select()
      .from(audit_log)
      .where(and(eq(audit_log.targetId, signedUpUserId), eq(audit_log.action, 'role.granted')));

    expect(auditRows).toHaveLength(1);
    expect(auditRows[0]?.targetId).toBe(signedUpUserId);
  });

  it('rolls back role grant when audit insert fails', async (context) => {
    if (!dockerAvailable) {
      context.skip();
    }

    const auditRepo = moduleRef.get(AuditRepository);
    const insertSpy = vi
      .spyOn(auditRepo, 'insert')
      .mockRejectedValueOnce(new Error('audit unavailable'));

    await expect(
      service.grantRole({
        targetUserId,
        role: 'super_admin',
        actorId,
      }),
    ).rejects.toThrow('audit unavailable');

    insertSpy.mockRestore();

    const client = createDbClient(process.env['DATABASE_URL']!);
    const roles = await client.db
      .select()
      .from(user_roles)
      .where(and(eq(user_roles.userId, targetUserId), eq(user_roles.role, 'super_admin')));
    await closeDbClient(client);

    expect(roles).toHaveLength(0);
  });
});
