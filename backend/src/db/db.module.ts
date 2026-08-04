import { Injectable, Module, type OnModuleDestroy } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';

import type { Env } from '../config/env.schema';
import { closeDbClient, createDbClient, type DbClient } from './client';
import { DRIZZLE } from './db.constants';

@Injectable()
class DbClientService implements OnModuleDestroy {
  private client: DbClient | undefined;

  constructor(private readonly config: ConfigService<Env, true>) {}

  getClient(): DbClient {
    if (!this.client) {
      const url = this.config.get('DATABASE_URL', { infer: true });
      this.client = createDbClient(url);
    }
    return this.client;
  }

  async onModuleDestroy(): Promise<void> {
    if (this.client) {
      await closeDbClient(this.client);
    }
  }
}

@Module({
  providers: [
    DbClientService,
    {
      provide: DRIZZLE,
      inject: [DbClientService],
      useFactory: (holder: DbClientService): DbClient => holder.getClient(),
    },
  ],
  exports: [DRIZZLE],
})
export class DbModule {}
