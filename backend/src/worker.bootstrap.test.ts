import { afterEach, describe, expect, it } from 'vitest';

import { validEnvFixture } from './config/env.schema';
import { bootstrapWorker } from './worker';

describe('bootstrapWorker', () => {
  const fixtureKeys = Object.keys(validEnvFixture);
  let savedEnv: Record<string, string | undefined> = {};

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

  it('boots when required env vars are only in infra files', async () => {
    savedEnv = Object.fromEntries(fixtureKeys.map((key) => [key, process.env[key]]));
    for (const key of fixtureKeys) {
      delete process.env[key];
    }

    const app = await bootstrapWorker();
    expect(app).toBeDefined();
    await app.close();
  });
});
