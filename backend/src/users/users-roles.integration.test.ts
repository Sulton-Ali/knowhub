import path from 'node:path';

import { Test } from '@nestjs/testing';
import { and, eq } from 'drizzle-orm';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { AuditRepository } from '../audit/audit.repository';
import { createBetterAuth } from '../auth/create-better-auth';
import { AppConfigModule } from '../config/app-config.module';
import { validEnvFixture } from '../config/env.schema';
import { closeDbClient, createDbClient } from '../db/client';
import { auth_user } from '../db/schema/auth.schema';
import { audit_log, user_roles } from '../db/schema/identity.schema';
import {
  isContainerRuntimeAvailable,
  startInfraTestContainers,
  type StartedInfraTestContainers,
} from '../testing/infra-containers';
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

    await client.db.insert(auth_user).values([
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

    await closeDbClient(client);

    moduleRef = await Test.createTestingModule({
      imports: [AppConfigModule, UsersModule],
    }).compile();
    service = moduleRef.get(UsersRolesService);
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

    const client = createDbClient(process.env['DATABASE_URL']!);
    const auth = createBetterAuth(
      client.db,
      {
        betterAuthSecret: process.env['BETTER_AUTH_SECRET']!,
        betterAuthUrl: process.env['BETTER_AUTH_URL']!,
        nodeEnv: 'test',
        accessTokenTtl: process.env['ACCESS_TOKEN_TTL']!,
        refreshTokenTtl: process.env['REFRESH_TOKEN_TTL']!,
        corsOrigins: process.env['CORS_ORIGINS']!.split(','),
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

    const auditRows = await client.db
      .select()
      .from(audit_log)
      .where(and(eq(audit_log.targetId, signedUpUserId), eq(audit_log.action, 'role.granted')));

    await closeDbClient(client);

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
