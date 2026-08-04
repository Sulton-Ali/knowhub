import { describe, expect, it } from 'vitest';

import { parseEnv, validEnvFixture } from './env.schema';

describe('envSchema', () => {
  it('accepts the infra/.env.example fixture', () => {
    const env = parseEnv(validEnvFixture);
    expect(env.API_PORT).toBe(3000);
    expect(env.CORS_ORIGINS).toEqual(['http://localhost:4200', 'http://localhost:4201']);
  });

  it('rejects missing required variables with a clear message', () => {
    const incomplete = { ...validEnvFixture };
    delete incomplete.NODE_ENV;
    expect(() => parseEnv(incomplete)).toThrow(/Environment validation failed/);
    expect(() => parseEnv(incomplete)).toThrow(/NODE_ENV/);
  });

  it('rejects an invalid API_PORT', () => {
    expect(() => parseEnv({ ...validEnvFixture, API_PORT: 'not-a-number' })).toThrow(
      /Environment validation failed/,
    );
  });

  it('rejects MEILI_MASTER_KEY shorter than 16 bytes', () => {
    expect(() => parseEnv({ ...validEnvFixture, MEILI_MASTER_KEY: 'short' })).toThrow(
      /MEILI_MASTER_KEY/,
    );
  });
});
