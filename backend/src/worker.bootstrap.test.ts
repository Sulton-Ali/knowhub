import { afterEach, beforeAll, describe, expect, it } from 'vitest';

import { validEnvFixture } from './config/env.schema';
import { isContainerRuntimeAvailable } from './testing/infra-containers';
import { bootstrapWorker } from './worker';

// This is not a Testcontainers suite like the other suites under backend/src (no
// ephemeral containers are started here): `bootstrapWorker()` clears process.env of every
// `validEnvFixture` key and relies on `loadInfraEnvFiles()` falling back to
// `infra/.env`/`infra/.env.example`, whose values are the *fixed* ports of the
// `pnpm dev:infra` Compose stack (docs/07-DEVOPS.md), not dynamic testcontainers
// ports. Spinning ephemeral containers here would defeat exactly what this test
// checks. It still needs a real runtime reachable (Postgres for `AppModule`, Redis
// for the BullMQ queues `WorkerAppModule` wires up), so it is gated the same way:
// skip every test when the container runtime is unreachable, same as the rest.
// Unlike those, though, a reachable runtime is necessary but not sufficient here:
// `isContainerRuntimeAvailable()` only probes the daemon, and this suite additionally
// needs the fixed-port `pnpm dev:infra` stack itself to be running, not just spinnable —
// daemon-up-but-stack-down still fails, uncaught. If that happens, the test does not
// skip and does not print guards.sh's crafted message; it throws a raw driver-level
// ECONNREFUSED. Run `pnpm dev:infra` and re-run if you hit that.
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
