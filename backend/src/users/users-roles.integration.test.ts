import path from 'node:path';

import { Test } from '@nestjs/testing';
import { and, eq } from 'drizzle-orm';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { AuditRepository } from '../audit/audit.repository';
import { createBetterAuth } from '../auth/create-better-auth';
import { AppConfigModule } from '../config/app-config.module';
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
      imports: [AppConfigModule, UsersModule],
    })
      // `.overrideModule` — the one required pattern for every integration suite, not
      // `IntegrationConfigModule.register()` in `imports` (see its own doc). `UsersModule`
      // doesn't currently import `AppConfigModule` transitively, but the guard in
      // `scripts/guards.sh` enforces this same pattern everywhere so there is one rule to
      // remember, not a per-suite judgement call about what a module happens to import today.
      .overrideModule(AppConfigModule)
      .useModule(IntegrationConfigModule.register())
      .compile();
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
        mobileTrustedOrigins: config.get('MOBILE_TRUSTED_ORIGINS', { infer: true }),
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

  it('sequentially revoking a super_admin role, when more than one holder exists, still succeeds', async (context) => {
    if (!dockerAvailable) {
      context.skip();
    }

    const dbClient = moduleRef.get(DRIZZLE);
    const holderA = '01932f5a-0000-7000-8000-0000000000a1';
    const holderB = '01932f5a-0000-7000-8000-0000000000a2';
    await dbClient.db.insert(auth_user).values([
      {
        id: holderA,
        name: 'Sequential Holder A',
        email: 'seq-holder-a@example.com',
        emailVerified: true,
      },
      {
        id: holderB,
        name: 'Sequential Holder B',
        email: 'seq-holder-b@example.com',
        emailVerified: true,
      },
    ]);
    await service.grantRole({ targetUserId: holderA, role: 'super_admin', actorId });
    await service.grantRole({ targetUserId: holderB, role: 'super_admin', actorId });

    const removed = await service.revokeRole({
      targetUserId: holderB,
      role: 'super_admin',
      actorId,
    });
    expect(removed?.userId).toBe(holderB);

    const remaining = await dbClient.db
      .select()
      .from(user_roles)
      .where(and(eq(user_roles.userId, holderA), eq(user_roles.role, 'super_admin')));
    expect(remaining).toHaveLength(1);
  });

  it('mutual concurrent revoke of the last two super_admins has exactly one winner (race-free FOR UPDATE)', async (context) => {
    if (!dockerAvailable) {
      context.skip();
    }

    const dbClient = moduleRef.get(DRIZZLE);

    // The guard's "last one" check is GLOBAL across the whole `user_roles` table, not
    // scoped to this test's own fixture users. Clear any super_admin rows a previous
    // test left behind so the race below starts from EXACTLY the two participants it
    // creates — a leftover third super_admin would silently absorb both concurrent
    // revokes (count would never reach zero) and this test would prove nothing.
    await dbClient.db.delete(user_roles).where(eq(user_roles.role, 'super_admin'));

    const raceA = '01932f5a-0000-7000-8000-0000000000b1';
    const raceB = '01932f5a-0000-7000-8000-0000000000b2';
    await dbClient.db.insert(auth_user).values([
      { id: raceA, name: 'Race Admin A', email: 'race-admin-a@example.com', emailVerified: true },
      { id: raceB, name: 'Race Admin B', email: 'race-admin-b@example.com', emailVerified: true },
    ]);
    await service.grantRole({ targetUserId: raceA, role: 'super_admin', actorId });
    await service.grantRole({ targetUserId: raceB, role: 'super_admin', actorId });

    // The actual mutual race: A revokes B's super_admin, B revokes A's super_admin, at
    // the same time. Neither is a self-revoke (that separate guard lives one layer up,
    // in AdminUsersService, and is not what this test is proving) — this exercises only
    // the last-super-admin guard inside `UsersRolesService.revokeRole` itself.
    const [resultA, resultB] = await Promise.allSettled([
      service.revokeRole({ targetUserId: raceB, role: 'super_admin', actorId: raceA }),
      service.revokeRole({ targetUserId: raceA, role: 'super_admin', actorId: raceB }),
    ]);

    const fulfilled = [resultA, resultB].filter((r) => r.status === 'fulfilled');
    const rejected = [resultA, resultB].filter((r) => r.status === 'rejected');
    expect(fulfilled).toHaveLength(1);
    expect(rejected).toHaveLength(1);
    expect((rejected[0] as PromiseRejectedResult).reason).toMatchObject({
      code: 'CANNOT_REMOVE_LAST_SUPER_ADMIN',
    });

    const remaining = await dbClient.db
      .select()
      .from(user_roles)
      .where(eq(user_roles.role, 'super_admin'));
    expect(remaining).toHaveLength(1);
    expect([raceA, raceB]).toContain(remaining[0]!.userId);
  });
});
