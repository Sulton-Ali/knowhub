import { Inject, Injectable, Logger, type OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { ErrorStatusCode, Meilisearch, type Settings } from 'meilisearch';
import { MeilisearchApiError } from 'meilisearch';

import type { Env } from '../config/env.schema';
import {
  bootstrappedSettingsMatch,
  meiliIndexUid,
  PHASE_3_SEARCH_INDEX_LOGICAL_NAMES,
  settingsForLogicalIndex,
} from './index-settings';
import {
  createMeilisearchClient,
  MEILISEARCH_CLIENT,
  type MeilisearchClient,
} from './meilisearch.client';

function isIndexNotFound(error: unknown): boolean {
  return (
    error instanceof MeilisearchApiError && error.cause?.code === ErrorStatusCode.INDEX_NOT_FOUND
  );
}

function isIndexAlreadyExists(error: unknown): boolean {
  return (
    error instanceof MeilisearchApiError &&
    error.cause?.code === ErrorStatusCode.INDEX_ALREADY_EXISTS
  );
}

/**
 * Ensures the index exists, then applies settings when they differ from `desired`.
 * @returns `true` if settings were updated, `false` if already matched (no-op).
 */
export async function ensureIndexWithSettings(
  client: Meilisearch,
  indexUid: string,
  desired: Settings,
): Promise<boolean> {
  try {
    await client.getRawIndex(indexUid);
  } catch (error: unknown) {
    if (isIndexNotFound(error)) {
      try {
        await client.createIndex(indexUid, { primaryKey: 'id' }).waitTask();
      } catch (createError: unknown) {
        if (!isIndexAlreadyExists(createError)) {
          throw createError;
        }
      }
    } else {
      throw error;
    }
  }

  const index = client.index(indexUid);
  const current = await index.getSettings();
  if (bootstrappedSettingsMatch(desired, current)) {
    return false;
  }

  await index.updateSettings(desired).waitTask();
  return true;
}

/** Idempotently creates Phase 3 indexes (`content`, `library`) and applies architecture settings. */
export async function bootstrapPhase3SearchIndexes(
  client: Meilisearch,
  indexPrefix: string,
): Promise<void> {
  for (const logicalName of PHASE_3_SEARCH_INDEX_LOGICAL_NAMES) {
    const uid = meiliIndexUid(indexPrefix, logicalName);
    const settings = settingsForLogicalIndex(logicalName);
    await ensureIndexWithSettings(client, uid, settings);
  }
}

@Injectable()
export class SearchBootstrapService implements OnModuleInit {
  private readonly logger = new Logger(SearchBootstrapService.name);

  constructor(
    @Inject(MEILISEARCH_CLIENT) private readonly client: MeilisearchClient,
    private readonly config: ConfigService<Env, true>,
  ) {}

  async onModuleInit(): Promise<void> {
    const prefix = this.config.get('MEILI_INDEX_PREFIX', { infer: true });
    await bootstrapPhase3SearchIndexes(this.client, prefix);
    this.logger.log('search_indexes_bootstrapped');
  }
}

export function meilisearchClientFactory(config: ConfigService<Env, true>): MeilisearchClient {
  return createMeilisearchClient(
    config.get('MEILI_URL', { infer: true }),
    config.get('MEILI_MASTER_KEY', { infer: true }),
  );
}
