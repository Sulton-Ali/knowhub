import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { HealthIndicatorService } from '@nestjs/terminus';
import { Meilisearch } from 'meilisearch';

import type { Env } from '../config/env.schema';
import { withHealthProbeDeadline } from './health-probe-deadline';

/**
 * Probes Meilisearch reachability. Per ADR-002 (`03-ARCHITECTURE.md` § Degraded mode),
 * Meilisearch being down degrades search — it never fails readiness. The controller is
 * responsible for keeping this indicator's result out of the pass/fail aggregate.
 */
@Injectable()
export class MeilisearchHealthIndicator {
  constructor(
    private readonly health: HealthIndicatorService,
    private readonly config: ConfigService<Env, true>,
  ) {}

  async ping() {
    const check = this.health.check('meilisearch');
    const host = this.config.get('MEILI_URL', { infer: true });
    const apiKey = this.config.get('MEILI_MASTER_KEY', { infer: true });

    try {
      // `new Meilisearch(...)` itself can throw synchronously (e.g. a malformed host) —
      // it stays inside this try/catch so `ping()` always resolves to up/down and never
      // rejects, regardless of what enforces `MEILI_URL`'s shape elsewhere.
      const client = new Meilisearch({ host, apiKey });
      await withHealthProbeDeadline(client.health());
      return check.up();
    } catch {
      return check.down({ message: 'meilisearch_unreachable' });
    }
  }
}
