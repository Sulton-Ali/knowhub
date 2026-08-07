import { afterEach, beforeAll, describe, expect, it } from 'vitest';

import { validEnvFixture } from './config/env.schema';
import { isContainerRuntimeAvailable } from './testing/infra-containers';
import { bootstrapWorker } from './worker';

// This is not a Testcontainers suite like the 21 under backend/src (no ephemeral
// containers are started here): `bootstrapWorker()` clears process.env of every
// `validEnvFixture` key and relies on `loadInfraEnvFiles()` falling back to
// `infra/.env`/`infra/.env.example`, whose values are the *fixed* ports of the
// `pnpm dev:infra` Compose stack (docs/07-DEVOPS.md), not dynamic testcontainers
// ports. Spinning ephemeral containers here would defeat exactly what this test
// checks. It still needs a real runtime reachable (Postgres for `AppModule`, Redis
// for the BullMQ queues `WorkerAppModule` wires up), so it is gated the same way:
// skip every test when the container runtime is unreachable, same as the rest.
describe('bootstrapWorker', () => {
  const fixtureKeys = Object.keys(validEnvFixture);
  let savedEnv: Record<string, string | undefined> = {};
  let dockerAvailable = false;

  beforeAll(async () => {
    dockerAvailable = await isContainerRuntimeAvailable();
  });

  afterEach(async () => {
    for (const key of fixtureKeys) {
      if (savedEnv[key] === undefined) {
        delete process.env[key];
      } else {
        process.env[key] = savedEnv[key];
      }
    }
    savedEnv = {};
  });

  it('boots when required env vars are only in infra files', async (context) => {
    if (!dockerAvailable) {
      context.skip();
    }

    savedEnv = Object.fromEntries(fixtureKeys.map((key) => [key, process.env[key]]));
    for (const key of fixtureKeys) {
      delete process.env[key];
    }

    const app = await bootstrapWorker();
    expect(app).toBeDefined();
    await app.close();
  });
});
