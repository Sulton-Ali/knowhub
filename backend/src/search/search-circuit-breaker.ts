import { Injectable, Logger } from '@nestjs/common';

import type { SearchPort, SearchPortQuery, SearchPortResult } from './search.port';
import { MeilisearchAdapter } from './meilisearch.adapter';
import { PostgresFallbackAdapter } from './postgres-fallback.adapter';

const FAILURE_THRESHOLD = 1;
const COOLDOWN_MS = 30_000;

@Injectable()
export class SearchCircuitBreaker implements SearchPort {
  private readonly logger = new Logger(SearchCircuitBreaker.name);
  private consecutiveFailures = 0;
  private openUntil = 0;

  constructor(
    private readonly meilisearch: MeilisearchAdapter,
    private readonly fallback: PostgresFallbackAdapter,
  ) {}

  private isOpen(now: number): boolean {
    return now < this.openUntil;
  }

  private recordSuccess(): void {
    this.consecutiveFailures = 0;
    this.openUntil = 0;
  }

  private recordFailure(now: number): void {
    this.consecutiveFailures += 1;
    if (this.consecutiveFailures >= FAILURE_THRESHOLD) {
      this.openUntil = now + COOLDOWN_MS;
    }
  }

  async search(query: SearchPortQuery): Promise<SearchPortResult> {
    const now = Date.now();
    if (this.isOpen(now)) {
      return this.fallback.search(query);
    }

    try {
      const result = await this.meilisearch.search(query);
      this.recordSuccess();
      return result;
    } catch (error: unknown) {
      this.recordFailure(now);
      const message = error instanceof Error ? error.message : String(error);
      this.logger.warn(`Meilisearch search failed — using Postgres fallback: ${message}`);
      return this.fallback.search(query);
    }
  }
}
