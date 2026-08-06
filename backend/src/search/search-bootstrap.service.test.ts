import { MeilisearchApiError } from 'meilisearch';
import type { Meilisearch, Settings } from 'meilisearch';
import { describe, expect, it, vi } from 'vitest';

import {
  contentIndexSettings,
  libraryIndexSettings,
  meiliIndexUid,
  settingsForLogicalIndex,
} from './index-settings';
import { bootstrapPhase3SearchIndexes, ensureIndexWithSettings } from './search-bootstrap.service';

function indexNotFoundError(): MeilisearchApiError {
  const response = new Response(null, { status: 404, statusText: 'Not Found' });
  return new MeilisearchApiError(response, {
    message: 'Index not found',
    code: 'index_not_found',
    type: 'invalid_request',
    link: '',
  });
}

function createMockClient(handlers: {
  getRawIndex?: (uid: string) => Promise<unknown>;
  createIndex?: (uid: string) => { waitTask: () => Promise<unknown> };
  getSettings?: (uid: string) => Promise<Settings>;
  updateSettings?: (uid: string, settings: Settings) => { waitTask: () => Promise<unknown> };
}): Meilisearch {
  const indexMocks = new Map<
    string,
    {
      getSettings: ReturnType<typeof vi.fn>;
      updateSettings: ReturnType<typeof vi.fn>;
    }
  >();

  return {
    getRawIndex: vi.fn(async (uid: string) => {
      if (handlers.getRawIndex) {
        return handlers.getRawIndex(uid);
      }
      return { uid };
    }),
    createIndex: vi.fn((uid: string) => {
      if (handlers.createIndex) {
        return handlers.createIndex(uid);
      }
      return { waitTask: vi.fn(async () => undefined) };
    }),
    index: vi.fn((uid: string) => {
      if (!indexMocks.has(uid)) {
        indexMocks.set(uid, {
          getSettings: vi.fn(async () => {
            if (handlers.getSettings) {
              return handlers.getSettings(uid);
            }
            return {};
          }),
          updateSettings: vi.fn((settings: Settings) => {
            if (handlers.updateSettings) {
              return handlers.updateSettings(uid, settings);
            }
            return { waitTask: vi.fn(async () => undefined) };
          }),
        });
      }
      return indexMocks.get(uid);
    }),
  } as unknown as Meilisearch;
}

describe('ensureIndexWithSettings', () => {
  it('creates the index when missing, then applies settings', async () => {
    let indexExists = false;
    const waitTask = vi.fn(async () => undefined);
    const client = createMockClient({
      getRawIndex: async () => {
        if (!indexExists) {
          throw indexNotFoundError();
        }
        return { uid: 'knowhub_content' };
      },
      createIndex: () => {
        indexExists = true;
        return { waitTask };
      },
      getSettings: async () => ({}),
      updateSettings: () => ({ waitTask }),
    });

    const updated = await ensureIndexWithSettings(
      client,
      'knowhub_content',
      contentIndexSettings(),
    );

    expect(client.createIndex).toHaveBeenCalledWith('knowhub_content', { primaryKey: 'id' });
    expect(updated).toBe(true);
    expect(waitTask).toHaveBeenCalled();
  });

  it('returns false when settings already match (no updateSettings)', async () => {
    const desired = contentIndexSettings();
    const client = createMockClient({
      getSettings: async () => desired,
    });
    const index = client.index('knowhub_content');

    const updated = await ensureIndexWithSettings(client, 'knowhub_content', desired);

    expect(updated).toBe(false);
    expect(index.updateSettings).not.toHaveBeenCalled();
  });
});

describe('bootstrapPhase3SearchIndexes', () => {
  it('bootstraps content and library only', async () => {
    const prefix = 'knowhub';
    const touched: string[] = [];
    const updateCalls: Array<{ uid: string; settings: Settings }> = [];
    const client = createMockClient({
      getRawIndex: async (uid) => {
        touched.push(uid);
        return { uid };
      },
      getSettings: async (uid) => {
        if (uid === meiliIndexUid(prefix, 'content')) {
          return contentIndexSettings();
        }
        if (uid === meiliIndexUid(prefix, 'library')) {
          return libraryIndexSettings();
        }
        return {};
      },
      updateSettings: (uid, settings) => {
        updateCalls.push({ uid, settings });
        return { waitTask: vi.fn(async () => undefined) };
      },
    });

    await bootstrapPhase3SearchIndexes(client, prefix);

    expect(touched).toEqual([meiliIndexUid(prefix, 'content'), meiliIndexUid(prefix, 'library')]);
    expect(updateCalls).toEqual([]);
  });

  it('is idempotent when each index already has matching settings', async () => {
    const prefix = 'knowhub';
    const client = createMockClient({
      getSettings: async (uid) => {
        if (uid === meiliIndexUid(prefix, 'content')) {
          return settingsForLogicalIndex('content');
        }
        if (uid === meiliIndexUid(prefix, 'library')) {
          return settingsForLogicalIndex('library');
        }
        return {};
      },
    });

    await bootstrapPhase3SearchIndexes(client, prefix);

    expect(client.index(meiliIndexUid(prefix, 'content')).updateSettings).not.toHaveBeenCalled();
    expect(client.index(meiliIndexUid(prefix, 'library')).updateSettings).not.toHaveBeenCalled();
  });
});
