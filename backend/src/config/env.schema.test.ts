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

  it('rejects MOBILE_TRUSTED_ORIGINS containing exp:// when NODE_ENV is production', () => {
    expect(() =>
      parseEnv({
        ...validEnvFixture,
        NODE_ENV: 'production',
        MOBILE_TRUSTED_ORIGINS: 'knowhub://,exp://',
      }),
    ).toThrow(/MOBILE_TRUSTED_ORIGINS/);
  });

  it('rejects MOBILE_TRUSTED_ORIGINS containing an exp:// LAN address (Expo Go, physical device) in production', () => {
    expect(() =>
      parseEnv({
        ...validEnvFixture,
        NODE_ENV: 'production',
        MOBILE_TRUSTED_ORIGINS: 'knowhub://,exp://192.168.1.23:8081',
      }),
    ).toThrow(/MOBILE_TRUSTED_ORIGINS/);
  });

  it('rejects CORS_ORIGINS containing an exp:// origin in production', () => {
    expect(() =>
      parseEnv({
        ...validEnvFixture,
        NODE_ENV: 'production',
        CORS_ORIGINS: 'https://knowhub.app,exp://192.168.1.23:8081',
      }),
    ).toThrow(/CORS_ORIGINS/);
  });

  it('allows MOBILE_TRUSTED_ORIGINS with exp:// in development', () => {
    const env = parseEnv({ ...validEnvFixture, MOBILE_TRUSTED_ORIGINS: 'knowhub://,exp://' });
    expect(env.MOBILE_TRUSTED_ORIGINS).toEqual(['knowhub://', 'exp://']);
  });

  it('allows CORS_ORIGINS with an exp:// LAN address in development', () => {
    const env = parseEnv({
      ...validEnvFixture,
      CORS_ORIGINS: 'http://localhost:4200,exp://192.168.1.23:8081',
    });
    expect(env.CORS_ORIGINS).toEqual(['http://localhost:4200', 'exp://192.168.1.23:8081']);
  });

  it('allows MOBILE_TRUSTED_ORIGINS and CORS_ORIGINS without exp:// in production', () => {
    const env = parseEnv({
      ...validEnvFixture,
      NODE_ENV: 'production',
      CORS_ORIGINS: 'https://knowhub.app',
      MOBILE_TRUSTED_ORIGINS: 'knowhub://',
    });
    expect(env.MOBILE_TRUSTED_ORIGINS).toEqual(['knowhub://']);
    expect(env.CORS_ORIGINS).toEqual(['https://knowhub.app']);
  });
});
