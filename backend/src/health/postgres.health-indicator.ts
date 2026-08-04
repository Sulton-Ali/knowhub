import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { HealthIndicatorService } from '@nestjs/terminus';
import { Pool } from 'pg';

import type { Env } from '../config/env.schema';

@Injectable()
export class PostgresHealthIndicator {
  constructor(
    private readonly health: HealthIndicatorService,
    private readonly config: ConfigService<Env, true>,
  ) {}

  async ping() {
    const check = this.health.check('postgres');
    const connectionString = this.config.get('DATABASE_URL', { infer: true });
    const pool = new Pool({
      connectionString,
      connectionTimeoutMillis: 3_000,
      max: 1,
    });

    try {
      await pool.query('SELECT 1');
      return check.up();
    } catch (error) {
      const message = error instanceof Error ? error.message : 'postgres_unreachable';
      return check.down({ message });
    } finally {
      await pool.end().catch(() => undefined);
    }
  }
}
