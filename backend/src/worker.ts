import 'reflect-metadata';

import { type INestApplicationContext } from '@nestjs/common';
import { NestFactory } from '@nestjs/core';

import { WorkerAppModule } from './notifications/worker-app.module';
import { loadInfraEnvFiles } from './config/infra-env';

export async function bootstrapWorker(): Promise<INestApplicationContext> {
  loadInfraEnvFiles();

  const app = await NestFactory.createApplicationContext(WorkerAppModule, {
    bufferLogs: true,
  });

  app.enableShutdownHooks();
  return app;
}

if (require.main === module) {
  void bootstrapWorker();
}
