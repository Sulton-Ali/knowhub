import type { Settings, TypoTolerance } from 'meilisearch';

/** Phase 3 indexes only — `tests`, `paths`, and `teachers` are deferred. */
export const PHASE_3_SEARCH_INDEX_LOGICAL_NAMES = ['content', 'library'] as const;

export type Phase3SearchIndexLogicalName = (typeof PHASE_3_SEARCH_INDEX_LOGICAL_NAMES)[number];

/**
 * Meilisearch index UID = `{MEILI_INDEX_PREFIX}_{logicalName}` (e.g. `knowhub_content`).
 * Logical names match `docs/03-ARCHITECTURE.md` § Index layout; the prefix isolates envs
 * on a shared Meilisearch instance (`MEILI_INDEX_PREFIX` in env).
 */
export function meiliIndexUid(
  prefix: string,
  logicalName: Phase3SearchIndexLogicalName,
): string {
  return `${prefix}_${logicalName}`;
}

export const SEARCHABLE_ATTRIBUTES = ['title', 'summary', 'body', 'tags'] as const;

/** Architecture: typo tolerance on, nothing disabled on attributes. */
export const TYPO_TOLERANCE: TypoTolerance = {
  enabled: true,
  disableOnAttributes: [],
};

const CONTENT_FILTERABLE = ['locale', 'type', 'categoryId', 'tagIds', 'authorId'] as const;
const CONTENT_SORTABLE = ['publishedAt', 'viewCount'] as const;

const LIBRARY_FILTERABLE = ['locale', 'itemType', 'categoryId', 'contentLocale'] as const;
const LIBRARY_SORTABLE = ['publishedYear'] as const;

/** Settings applied at bootstrap for the `content` index. */
export function contentIndexSettings(): Settings {
  return {
    searchableAttributes: [...SEARCHABLE_ATTRIBUTES],
    filterableAttributes: [...CONTENT_FILTERABLE],
    sortableAttributes: [...CONTENT_SORTABLE],
    typoTolerance: { ...TYPO_TOLERANCE, disableOnAttributes: [] },
  };
}

/** Settings applied at bootstrap for the `library` index. */
export function libraryIndexSettings(): Settings {
  return {
    searchableAttributes: [...SEARCHABLE_ATTRIBUTES],
    filterableAttributes: [...LIBRARY_FILTERABLE],
    sortableAttributes: [...LIBRARY_SORTABLE],
    typoTolerance: { ...TYPO_TOLERANCE, disableOnAttributes: [] },
  };
}

export function settingsForLogicalIndex(logicalName: Phase3SearchIndexLogicalName): Settings {
  switch (logicalName) {
    case 'content':
      return contentIndexSettings();
    case 'library':
      return libraryIndexSettings();
  }
}

/** Subset compared field-for-field after `getSettings()` (integration + idempotent apply). */
export type BootstrappedIndexSettings = {
  searchableAttributes: readonly string[];
  filterableAttributes: readonly string[];
  sortableAttributes: readonly string[];
  typoTolerance: {
    enabled: boolean;
    disableOnAttributes: readonly string[];
  };
};

export function extractBootstrappedSettings(settings: Settings): BootstrappedIndexSettings {
  const typo = settings.typoTolerance ?? { enabled: true, disableOnAttributes: [] };
  const filterable = (settings.filterableAttributes ?? []).map((entry) =>
    typeof entry === 'string' ? entry : entry.attributePatterns.join('.'),
  );
  return {
    searchableAttributes: settings.searchableAttributes ?? [],
    filterableAttributes: filterable,
    sortableAttributes: settings.sortableAttributes ?? [],
    typoTolerance: {
      enabled: typo.enabled ?? true,
      disableOnAttributes: typo.disableOnAttributes ?? [],
    },
  };
}

function arraysEqual(a: readonly string[], b: readonly string[], orderMatters: boolean): boolean {
  if (a.length !== b.length) {
    return false;
  }
  if (orderMatters) {
    return a.every((value, index) => value === b[index]);
  }
  const sortedA = [...a].sort();
  const sortedB = [...b].sort();
  return sortedA.every((value, index) => value === sortedB[index]);
}

export function bootstrappedSettingsEqual(
  expected: BootstrappedIndexSettings,
  actual: BootstrappedIndexSettings,
): boolean {
  if (!arraysEqual(expected.searchableAttributes, actual.searchableAttributes, true)) {
    return false;
  }
  if (!arraysEqual(expected.filterableAttributes, actual.filterableAttributes, false)) {
    return false;
  }
  if (!arraysEqual(expected.sortableAttributes, actual.sortableAttributes, false)) {
    return false;
  }
  if (expected.typoTolerance.enabled !== actual.typoTolerance.enabled) {
    return false;
  }
  return arraysEqual(
    expected.typoTolerance.disableOnAttributes,
    actual.typoTolerance.disableOnAttributes,
    false,
  );
}

export function bootstrappedSettingsMatch(
  expected: Settings,
  actual: Settings,
): boolean {
  return bootstrappedSettingsEqual(
    extractBootstrappedSettings(expected),
    extractBootstrappedSettings(actual),
  );
}
