import path from 'node:path';

import { Test } from '@nestjs/testing';
import { eq } from 'drizzle-orm';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { AppConfigModule } from '../config/app-config.module';
import { validEnvFixture } from '../config/env.schema';
import { closeDbClient, createDbClient } from '../db/client';
import { auth_user } from '../db/schema/auth.schema';
import { audit_log } from '../db/schema/identity.schema';
import {
  isContainerRuntimeAvailable,
  startInfraTestContainers,
  type StartedInfraTestContainers,
} from '../testing/infra-containers';
import { UsersModule } from './users.module';
import { UsersRolesService } from './users-roles.service';

const actorId = '01932f5a-0000-7000-8000-000000000001';
const targetUserId = '01932f5a-0000-7000-8000-000000000002';

describe('UsersRolesService (Testcontainers)', () => {
  let infra: StartedInfraTestContainers | undefined;
  let dockerAvailable = false;
  let service: UsersRolesService;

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

    const moduleRef = await Test.createTestingModule({
      imports: [AppConfigModule, UsersModule],
    }).compile();
    service = moduleRef.get(UsersRolesService);
  }, 180_000);

  afterAll(async () => {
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
});
