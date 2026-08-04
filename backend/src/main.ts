import 'reflect-metadata';

import { ConfigService } from '@nestjs/config';
import { NestFactory } from '@nestjs/core';
import helmet from 'helmet';

import { AppModule } from './app.module';
import type { Env } from './config/env.schema';
import { loadInfraEnvFiles } from './config/infra-env';

export async function bootstrapApi(): Promise<void> {
  loadInfraEnvFiles();

  const app = await NestFactory.create(AppModule, { bufferLogs: true });

  const config = app.get(ConfigService<Env, true>);
  const corsOrigins = config.get('CORS_ORIGINS', { infer: true });

  app.setGlobalPrefix('v1');
  app.use(helmet());
  app.enableCors({
    origin: corsOrigins,
    credentials: true,
  });

  const port = config.get('API_PORT', { infer: true });
  await app.listen(port);
}

void bootstrapApi();
