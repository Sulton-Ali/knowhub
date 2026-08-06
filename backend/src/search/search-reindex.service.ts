import { Inject, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ErrorStatusCode, MeilisearchApiError, type Task } from 'meilisearch';

import type { Env } from '../config/env.schema';
import {
  meiliIndexUid,
  PHASE_3_SEARCH_INDEX_LOGICAL_NAMES,
  settingsForLogicalIndex,
  type Phase3SearchIndexLogicalName,
} from './index-settings';
import { MEILISEARCH_CLIENT, type MeilisearchClient } from './meilisearch.client';
import { ensureIndexWithSettings } from './search-bootstrap.service';
import { SearchDrainDocumentBuilder } from './search-drain-document.builder';
import { MEILI_REINDEX_TASK_TIMEOUT_MS } from './search-reindex.constants';

function taskFailed(task: Task): boolean {
  return task.status === 'failed' || task.status === 'canceled';
}

function isIndexNotFound(error: unknown): boolean {
  return (
    error instanceof MeilisearchApiError && error.cause?.code === ErrorStatusCode.INDEX_NOT_FOUND
  );
}

function taskErrorIsIndexNotFound(task: Task): boolean {
  return task.error?.code === ErrorStatusCode.INDEX_NOT_FOUND;
}

function reindexTempIndexUid(liveUid: string): string {
  return `${liveUid}_reindex_${Date.now()}`;
}

@Injectable()
export class SearchReindexService {
  private readonly logger = new Logger(SearchReindexService.name);

  /** @internal Vitest-only seam — abort before swap so live index stays untouched. */
  private failBeforeSwapForTests = false;

  constructor(
    @Inject(MEILISEARCH_CLIENT) private readonly meili: MeilisearchClient,
    private readonly config: ConfigService<Env, true>,
    private readonly documentBuilder: SearchDrainDocumentBuilder,
  ) {}

  /** @internal Integration tests only (requires `VITEST=true`). */
  setFailBeforeSwapForTests(fail: boolean): void {
    if (fail && process.env['VITEST'] !== 'true') {
      throw new Error('setFailBeforeSwapForTests is only available under Vitest');
    }
    this.failBeforeSwapForTests = fail;
  }

  async reindexOnce(): Promise<{ indexesSwapped: number }> {
    const indexPrefix = this.config.get('MEILI_INDEX_PREFIX', { infer: true });
    let indexesSwapped = 0;
    for (const logicalName of PHASE_3_SEARCH_INDEX_LOGICAL_NAMES) {
      await this.reindexLogicalIndex(logicalName, indexPrefix);
      indexesSwapped += 1;
    }
    return { indexesSwapped };
  }

  private async reindexLogicalIndex(
    logicalName: Phase3SearchIndexLogicalName,
    indexPrefix: string,
  ): Promise<void> {
    const liveUid = meiliIndexUid(indexPrefix, logicalName);
    const tempUid = reindexTempIndexUid(liveUid);
    const settings = settingsForLogicalIndex(logicalName);
    const entityBatchSize = this.config.get('SEARCH_DRAIN_BATCH_SIZE', { infer: true });

    this.logger.log(`search_reindex_start logical=${logicalName} live=${liveUid} temp=${tempUid}`);

    try {
      await ensureIndexWithSettings(this.meili, liveUid, settings);
      await ensureIndexWithSettings(this.meili, tempUid, settings);
      await this.loadPublishedIntoIndex(logicalName, tempUid, entityBatchSize);

      if (this.failBeforeSwapForTests) {
        throw new Error('search_reindex_test_abort_before_swap');
      }

      const swapTask = await this.meili
        .swapIndexes([{ indexes: [liveUid, tempUid], rename: false }])
        .waitTask({ timeout: MEILI_REINDEX_TASK_TIMEOUT_MS });
      if (taskFailed(swapTask)) {
        throw new Error(
          `meili_swap_failed live=${liveUid} temp=${tempUid} task=${swapTask.uid} error=${swapTask.error?.message ?? 'unknown'}`,
        );
      }

      const deleteTask = await this.meili
        .deleteIndex(tempUid)
        .waitTask({ timeout: MEILI_REINDEX_TASK_TIMEOUT_MS });
      if (taskFailed(deleteTask)) {
        throw new Error(
          `meili_delete_old_failed uid=${tempUid} task=${deleteTask.uid} error=${deleteTask.error?.message ?? 'unknown'}`,
        );
      }

      this.logger.log(`search_reindex_done logical=${logicalName} live=${liveUid}`);
    } catch (error) {
      await this.deleteTempIndexConfirmed(tempUid);
      throw error;
    }
  }

  /** Failure-path cleanup: wait for Meili delete; tolerate missing temp index. */
  private async deleteTempIndexConfirmed(tempUid: string): Promise<void> {
    try {
      const deleteTask = await this.meili
        .deleteIndex(tempUid)
        .waitTask({ timeout: MEILI_REINDEX_TASK_TIMEOUT_MS });
      if (taskFailed(deleteTask)) {
        if (taskErrorIsIndexNotFound(deleteTask)) {
          return;
        }
        this.logger.warn(
          `search_reindex_temp_delete_task_failed uid=${tempUid} task=${deleteTask.uid} error=${deleteTask.error?.message ?? 'unknown'}`,
        );
      }
    } catch (cleanupError: unknown) {
      if (isIndexNotFound(cleanupError)) {
        return;
      }
      this.logger.warn(
        `search_reindex_temp_delete_failed uid=${tempUid} error=${cleanupError instanceof Error ? cleanupError.message : String(cleanupError)}`,
      );
    }
  }

  private async loadPublishedIntoIndex(
    logicalName: Phase3SearchIndexLogicalName,
    indexUid: string,
    entityBatchSize: number,
  ): Promise<void> {
    const index = this.meili.index(indexUid);
    await this.documentBuilder.forEachPublishedDocumentBatch(
      logicalName,
      entityBatchSize,
      async (documents) => {
        if (documents.length === 0) {
          return;
        }
        const task = await index
          .addDocuments(documents, { primaryKey: 'id' })
          .waitTask({ timeout: MEILI_REINDEX_TASK_TIMEOUT_MS });
        if (taskFailed(task)) {
          throw new Error(
            `meili_reindex_add_failed index=${indexUid} task=${task.uid} error=${task.error?.message ?? 'unknown'}`,
          );
        }
      },
    );
  }
}
