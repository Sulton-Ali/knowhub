import { Global, Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { join } from 'node:path';

import { parseEnv } from './env.schema';

const envFilePath = [
  join(__dirname, '..', '..', '..', 'infra', '.env'),
  join(__dirname, '..', '..', '..', 'infra', '.env.example'),
];

@Global()
@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      envFilePath,
      validate: (config) => parseEnv(config as Record<string, unknown>),
    }),
  ],
  exports: [ConfigModule],
})
export class AppConfigModule {}
