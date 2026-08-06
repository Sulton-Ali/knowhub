import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Meilisearch } from 'meilisearch';

import { validEnvFixture } from '../config/env.schema';
import {
  isContainerRuntimeAvailable,
  startInfraTestContainers,
  type StartedInfraTestContainers,
} from '../testing/infra-containers';
import {
  bootstrappedSettingsMatch,
  extractBootstrappedSettings,
  meiliIndexUid,
  PHASE_3_SEARCH_INDEX_LOGICAL_NAMES,
  settingsForLogicalIndex,
} from './index-settings';
import { createMeilisearchClient } from './meilisearch.client';
import { bootstrapPhase3SearchIndexes } from './search-bootstrap.service';

describe('search bootstrap (Testcontainers Meilisearch)', () => {
  let infra: StartedInfraTestContainers | undefined;
  let client!: Meilisearch;
  let dockerAvailable = false;
  const prefix = validEnvFixture.MEILI_INDEX_PREFIX ?? 'knowhub';

  beforeAll(async () => {
    dockerAvailable = await isContainerRuntimeAvailable();
    if (!dockerAvailable) {
      return;
    }

    infra = await startInfraTestContainers();
    Object.assign(process.env, validEnvFixture, infra.env);

    client = createMeilisearchClient(
      infra.env.MEILI_URL,
      validEnvFixture.MEILI_MASTER_KEY ?? 'knowhub-dev-master-key-min-16-bytes',
    );
    await bootstrapPhase3SearchIndexes(client, prefix);
  }, 180_000);

  afterAll(async () => {
    await infra?.stop();
  });

  it('creates only content and library indexes with expected settings', async (context) => {
    if (!dockerAvailable) {
      context.skip();
    }

    const { results } = await client.getRawIndexes();
    const uids = results.map((index) => index.uid).sort();

    expect(uids).toEqual([
      meiliIndexUid(prefix, 'content'),
      meiliIndexUid(prefix, 'library'),
    ]);

    for (const logicalName of PHASE_3_SEARCH_INDEX_LOGICAL_NAMES) {
      const uid = meiliIndexUid(prefix, logicalName);
      const expected = settingsForLogicalIndex(logicalName);
      const actual = await client.index(uid).getSettings();
      expect(bootstrappedSettingsMatch(expected, actual)).toBe(true);
      expect(extractBootstrappedSettings(actual)).toEqual(
        extractBootstrappedSettings(expected),
      );
    }
  });

  it('second bootstrap is a no-op (settings unchanged)', async (context) => {
    if (!dockerAvailable) {
      context.skip();
    }

    const before = await Promise.all(
      PHASE_3_SEARCH_INDEX_LOGICAL_NAMES.map(async (logicalName) => {
        const uid = meiliIndexUid(prefix, logicalName);
        return client.index(uid).getSettings();
      }),
    );

    await bootstrapPhase3SearchIndexes(client, prefix);

    const after = await Promise.all(
      PHASE_3_SEARCH_INDEX_LOGICAL_NAMES.map(async (logicalName) => {
        const uid = meiliIndexUid(prefix, logicalName);
        return client.index(uid).getSettings();
      }),
    );

    expect(after).toEqual(before);
  });
});
