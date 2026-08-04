import { Test } from '@nestjs/testing';
import { ConfigModule } from '@nestjs/config';
import { beforeAll, describe, expect, it } from 'vitest';

import { parseEnv, validEnvFixture } from '../config/env.schema';
import { DbModule } from './db.module';

describe('DbModule', () => {
  beforeAll(() => {
    Object.assign(process.env, validEnvFixture);
  });

  it('boots with validated application config', async () => {
    const moduleRef = await Test.createTestingModule({
      imports: [
        ConfigModule.forRoot({
          isGlobal: true,
          validate: (config) => parseEnv(config as Record<string, unknown>),
        }),
        DbModule,
      ],
    }).compile();

    expect(moduleRef.get(DbModule)).toBeDefined();

    await moduleRef.close();
  });
});
