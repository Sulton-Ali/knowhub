/** BullMQ queue for nightly full Meilisearch rebuild + atomic swap (ADR-002). */
export const SEARCH_REINDEX_QUEUE = 'search.reindex';

export const SEARCH_REINDEX_JOB_NAME = 'reindex';

export const SEARCH_REINDEX_SWEEP_JOB_ID = 'search-reindex-nightly';

/**
 * Nightly interval (~24h). Phase 3 uses a fixed scheduler interval rather than env tuning;
 * ops can still enqueue a one-off reindex job manually via BullMQ if needed.
 */
export const SEARCH_REINDEX_INTERVAL_MS = 86_400_000;

export const MEILI_REINDEX_TASK_TIMEOUT_MS = 120_000;
