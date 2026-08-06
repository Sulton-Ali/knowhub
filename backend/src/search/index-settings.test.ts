import { describe, expect, it } from 'vitest';

import {
  bootstrappedSettingsEqual,
  bootstrappedSettingsMatch,
  contentIndexSettings,
  extractBootstrappedSettings,
  libraryIndexSettings,
  meiliIndexUid,
  PHASE_3_SEARCH_INDEX_LOGICAL_NAMES,
  SEARCHABLE_ATTRIBUTES,
  settingsForLogicalIndex,
} from './index-settings';

describe('index-settings', () => {
  it('defines only Phase 3 logical index names', () => {
    expect(PHASE_3_SEARCH_INDEX_LOGICAL_NAMES).toEqual(['content', 'library']);
  });

  it('builds prefixed Meilisearch UIDs', () => {
    expect(meiliIndexUid('knowhub', 'content')).toBe('knowhub_content');
    expect(meiliIndexUid('staging', 'library')).toBe('staging_library');
  });

  it('orders searchableAttributes by importance', () => {
    for (const logical of PHASE_3_SEARCH_INDEX_LOGICAL_NAMES) {
      expect(settingsForLogicalIndex(logical).searchableAttributes).toEqual([
        ...SEARCHABLE_ATTRIBUTES,
      ]);
    }
  });

  it('sets content filterable and sortable fields per architecture', () => {
    expect(contentIndexSettings().filterableAttributes).toEqual([
      'locale',
      'type',
      'categoryId',
      'tagIds',
      'authorId',
    ]);
    expect(contentIndexSettings().sortableAttributes).toEqual(['publishedAt', 'viewCount']);
  });

  it('sets library filterable and sortable fields per architecture', () => {
    expect(libraryIndexSettings().filterableAttributes).toEqual([
      'locale',
      'itemType',
      'categoryId',
      'contentLocale',
    ]);
    expect(libraryIndexSettings().sortableAttributes).toEqual(['publishedYear']);
  });

  it('enables typo tolerance with empty disableOnAttributes', () => {
    const settings = contentIndexSettings();
    expect(settings.typoTolerance).toMatchObject({
      enabled: true,
      disableOnAttributes: [],
    });
  });

  it('does not declare a filterable status field', () => {
    for (const logical of PHASE_3_SEARCH_INDEX_LOGICAL_NAMES) {
      const filterable = settingsForLogicalIndex(logical).filterableAttributes ?? [];
      expect(filterable).not.toContain('status');
    }
  });

  it('compares bootstrapped settings with order-sensitive searchable attributes', () => {
    const expected = extractBootstrappedSettings(contentIndexSettings());
    const reordered = extractBootstrappedSettings({
      ...contentIndexSettings(),
      searchableAttributes: ['summary', 'title', 'body', 'tags'],
    });
    expect(bootstrappedSettingsEqual(expected, reordered)).toBe(false);
    expect(bootstrappedSettingsMatch(contentIndexSettings(), contentIndexSettings())).toBe(true);
  });
});
