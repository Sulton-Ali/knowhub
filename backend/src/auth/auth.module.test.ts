import { Test } from '@nestjs/testing';
import { ConfigModule } from '@nestjs/config';
import { beforeAll, describe, expect, it } from 'vitest';

import { parseEnv, validEnvFixture } from '../config/env.schema';
import { BETTER_AUTH } from './auth.constants';
import { AuthModule } from './auth.module';

describe('AuthModule', () => {
  beforeAll(() => {
    Object.assign(process.env, validEnvFixture);
  });

  it('provides a better-auth instance', async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({
          isGlobal: true,
          validate: (config) => parseEnv(config as Record<string, unknown>),
        }),
        AuthModule,
      ],
    }).compile();

    const auth = moduleRef.get(BETTER_AUTH);
    expect(auth).toBeDefined();
    expect(typeof auth.handler).toBe('function');

    await moduleRef.close();
  });
});
