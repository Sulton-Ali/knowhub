import 'reflect-metadata';

import { ConfigService } from '@nestjs/config';
import { NestFactory } from '@nestjs/core';
import helmet from 'helmet';

import { AppModule } from './app.module';
import type { Env } from './config/env.schema';
import { loadInfraEnvFiles } from './config/infra-env';
import { ApiExceptionFilter } from './http/api-exception.filter';
import { routesOutsideV1Prefix } from './http-routes-outside-v1';

export async function bootstrapApi(): Promise<void> {
  loadInfraEnvFiles();

  const app = await NestFactory.create(AppModule, { bufferLogs: true });

  const config = app.get(ConfigService<Env, true>);
  const corsOrigins = config.get('CORS_ORIGINS', { infer: true });

  app.setGlobalPrefix('v1', { exclude: [...routesOutsideV1Prefix] });
  // Single reverse-proxy hop (Caddy on the VPS — docs/07-DEVOPS.md § Caddy).
  app.getHttpAdapter().getInstance().set('trust proxy', 1);
  app.useGlobalFilters(new ApiExceptionFilter());
  app.use(helmet());
  app.enableCors({
    origin: corsOrigins,
    credentials: true,
  });

  const port = config.get('API_PORT', { infer: true });
  await app.listen(port);
}

void bootstrapApi();
