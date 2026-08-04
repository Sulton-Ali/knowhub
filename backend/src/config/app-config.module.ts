import { Global, Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';

import { getInfraEnvFilePaths } from './infra-env';
import { parseEnv } from './env.schema';

@Global()
@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      envFilePath: getInfraEnvFilePaths(),
      validate: (config) => parseEnv(config as Record<string, unknown>),
    }),
  ],
  exports: [ConfigModule],
})
export class AppConfigModule {}
