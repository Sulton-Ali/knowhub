import 'reflect-metadata';

import { NestFactory } from '@nestjs/core';

import { AppModule } from './app.module';
import { parseEnv } from './config/env.schema';

export async function bootstrapWorker(): Promise<void> {
  parseEnv(process.env as Record<string, unknown>);

  const app = await NestFactory.createApplicationContext(AppModule, {
    bufferLogs: true,
  });

  app.enableShutdownHooks();
}

void bootstrapWorker();
