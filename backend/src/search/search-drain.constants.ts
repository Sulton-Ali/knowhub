/** BullMQ queue for draining `search_outbox` into Meilisearch (ADR-002). */
export const SEARCH_DRAIN_QUEUE = 'search.drain';

export const SEARCH_DRAIN_JOB_NAME = 'drain';

export const SEARCH_DRAIN_SWEEP_JOB_ID = 'search-drain-sweep';

/** Postgres-visible claim marker prefix (`last_error`); timestamp suffix enables stale reclaim. */
export const OUTBOX_CLAIM_PREFIX = '__search_drain_claim:';

/** Meili `waitTask` timeout (120s) plus buffer — reclaim orphaned claims after worker death. */
export const OUTBOX_CLAIM_LEASE_MS = 150_000;
