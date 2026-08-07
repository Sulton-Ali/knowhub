import path from 'node:path';

import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { closeDbClient, createDbClient, type DbClient } from './client';
import { assertSeedAssessmentInvariants, seedAssessment } from './seed-assessment';
import { seedDatabase } from './seed';
import {
  isContainerRuntimeAvailable,
  startInfraTestContainers,
  type StartedInfraTestContainers,
} from '../testing/infra-containers';
import { validEnvFixture } from '../config/env.schema';

describe('seedAssessment (Testcontainers)', () => {
  let infra: StartedInfraTestContainers | undefined;
  let dockerAvailable = false;
  let client: DbClient;

  beforeAll(async () => {
    dockerAvailable = await isContainerRuntimeAvailable();
    if (!dockerAvailable) {
      return;
    }

    infra = await startInfraTestContainers();
    Object.assign(process.env, validEnvFixture, infra.env);

    client = createDbClient(process.env['DATABASE_URL']!);
    await migrate(client.db, { migrationsFolder: path.join(__dirname, '../../drizzle') });
  }, 180_000);

  afterAll(async () => {
    if (client) {
      await closeDbClient(client);
    }
    await infra?.stop();
  });

  it('seeds bank, pool > question_count, and system certificate template', async (context) => {
    if (!dockerAvailable) {
      context.skip();
    }

    await seedDatabase(client);
    await assertSeedAssessmentInvariants(client);
  });

  it('re-runs seedAssessment without unique violations', async (context) => {
    if (!dockerAvailable) {
      context.skip();
    }

    await expect(seedAssessment(client)).resolves.toBeUndefined();
    await expect(seedDatabase(client)).resolves.toBeUndefined();
    await assertSeedAssessmentInvariants(client);
  });
});
