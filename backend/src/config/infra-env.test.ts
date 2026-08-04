import { existsSync } from 'node:fs';
import { describe, expect, it } from 'vitest';

import { parseEnv } from './env.schema';
import { getInfraEnvFilePaths, loadInfraEnvFiles } from './infra-env';

describe('infra env files', () => {
  it('points at infra/.env and infra/.env.example', () => {
    const paths = getInfraEnvFilePaths();
    expect(paths).toHaveLength(2);
    expect(paths[0]).toMatch(/infra[/\\]\.env$/);
    expect(paths[1]).toMatch(/infra[/\\]\.env\.example$/);
    const examplePath = paths.at(1);
    if (!examplePath) {
      throw new Error('expected infra/.env.example path');
    }
    expect(existsSync(examplePath)).toBe(true);
  });

  it('loads example defaults into an empty shell env', () => {
    const keysToClear = ['NODE_ENV', 'API_PORT', 'DATABASE_URL', 'MEILI_MASTER_KEY'];
    const saved = Object.fromEntries(keysToClear.map((key) => [key, process.env[key]]));
    for (const key of keysToClear) {
      delete process.env[key];
    }

    try {
      loadInfraEnvFiles();
      const env = parseEnv(process.env as Record<string, unknown>);
      expect(env.NODE_ENV).toBe('development');
      expect(env.API_PORT).toBe(3000);
    } finally {
      for (const key of keysToClear) {
        if (saved[key] === undefined) {
          delete process.env[key];
        } else {
          process.env[key] = saved[key];
        }
      }
    }
  });
});
