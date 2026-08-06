import { Inject, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { and, inArray, lt, sql } from 'drizzle-orm';
import type { Task } from 'meilisearch';

import type { Env } from '../config/env.schema';
import { DRIZZLE } from '../db/db.constants';
import type { DbClient } from '../db/client';
import { search_outbox } from '../db/schema/search.schema';
import { MEILISEARCH_CLIENT, type MeilisearchClient } from './meilisearch.client';
import { SearchDrainDocumentBuilder } from './search-drain-document.builder';
import type { SearchOutboxRow } from './search-drain.types';

const PHASE_3_ENTITIES = ['content', 'library'] as const;

const MEILI_TASK_TIMEOUT_MS = 120_000;

function taskFailed(task: Task): boolean {
  return task.status === 'failed' || task.status === 'canceled';
}

function errorMessage(error: unknown): string {
  if (error instanceof Error) {
    return error.message.slice(0, 2000);
  }
  return String(error).slice(0, 2000);
}

@Injectable()
export class SearchDrainService {
  private readonly logger = new Logger(SearchDrainService.name);

  /** @internal Integration-test seam — skip outbox DELETE after Meili success (simulates mid-batch kill). */
  private skipOutboxDeleteForTests = false;

  constructor(
    @Inject(DRIZZLE) private readonly dbClient: DbClient,
    @Inject(MEILISEARCH_CLIENT) private readonly meili: MeilisearchClient,
    private readonly config: ConfigService<Env, true>,
    private readonly documentBuilder: SearchDrainDocumentBuilder,
  ) {}

  /** @internal */
  setSkipOutboxDeleteForTests(skip: boolean): void {
    this.skipOutboxDeleteForTests = skip;
  }

  async drainOnce(): Promise<{ claimed: number; deleted: number }> {
    const batchSize = this.config.get('SEARCH_DRAIN_BATCH_SIZE', { infer: true });
    const maxAttempts = this.config.get('SEARCH_MAX_ATTEMPTS', { infer: true });
    const indexPrefix = this.config.get('MEILI_INDEX_PREFIX', { infer: true });

    const claimed = await this.claimBatch(batchSize, maxAttempts);
    if (claimed.length === 0) {
      return { claimed: 0, deleted: 0 };
    }

    try {
      const plans = await this.documentBuilder.planForRows(claimed, indexPrefix);
      await this.applyPlansToMeili(plans);
      if (this.skipOutboxDeleteForTests) {
        return { claimed: claimed.length, deleted: 0 };
      }
      await this.deleteOutboxRows(claimed.map((row) => row.id));
      return { claimed: claimed.length, deleted: claimed.length };
    } catch (error) {
      await this.recordBatchFailure(claimed, error);
      throw error;
    }
  }

  private async claimBatch(batchSize: number, maxAttempts: number): Promise<SearchOutboxRow[]> {
    return this.dbClient.db.transaction(async (tx) => {
      return tx
        .select()
        .from(search_outbox)
        .where(
          and(
            inArray(search_outbox.entity, [...PHASE_3_ENTITIES]),
            lt(search_outbox.attempts, maxAttempts),
          ),
        )
        .orderBy(search_outbox.id)
        .limit(batchSize)
        .for('update', { skipLocked: true });
    });
  }

  private async applyPlansToMeili(
    plans: Map<string, import('./search-drain.types').MeiliBatchPlan>,
  ): Promise<void> {
    for (const plan of plans.values()) {
      const index = this.meili.index(plan.indexUid);
      if (plan.upserts.length > 0) {
        const task = await index
          .addDocuments(plan.upserts, { primaryKey: 'id' })
          .waitTask({ timeout: MEILI_TASK_TIMEOUT_MS });
        if (taskFailed(task)) {
          throw new Error(
            `meili_add_failed index=${plan.indexUid} task=${task.uid} error=${task.error?.message ?? 'unknown'}`,
          );
        }
      }
      if (plan.deleteIds.length > 0) {
        const task = await index
          .deleteDocuments(plan.deleteIds)
          .waitTask({ timeout: MEILI_TASK_TIMEOUT_MS });
        if (taskFailed(task)) {
          throw new Error(
            `meili_delete_failed index=${plan.indexUid} task=${task.uid} error=${task.error?.message ?? 'unknown'}`,
          );
        }
      }
    }
  }

  private async deleteOutboxRows(ids: number[]): Promise<void> {
    if (ids.length === 0) {
      return;
    }
    await this.dbClient.db.delete(search_outbox).where(inArray(search_outbox.id, ids));
  }

  private async recordBatchFailure(rows: SearchOutboxRow[], error: unknown): Promise<void> {
    const message = errorMessage(error);
    const ids = rows.map((row) => row.id);
    await this.dbClient.db
      .update(search_outbox)
      .set({
        attempts: sql`${search_outbox.attempts} + 1`,
        lastError: message,
      })
      .where(inArray(search_outbox.id, ids));
    this.logger.warn(`search_drain_batch_failed rows=${ids.length} error=${message}`);
  }
}
