/** BullMQ queue for refreshing library URL reachability (docs/04-DATA-MODEL.md § 5). */
export const LIBRARY_LINKCHECK_QUEUE = 'library.linkcheck';

export const LIBRARY_LINKCHECK_JOB_NAME = 'linkcheck';

export const LIBRARY_LINKCHECK_SWEEP_JOB_ID = 'library-linkcheck-sweep';

/** Max non-deleted items probed per scheduled run. */
export const LIBRARY_LINKCHECK_BATCH_SIZE = 200;

/** Outbound HEAD/GET timeout per URL. */
export const LIBRARY_LINKCHECK_TIMEOUT_MS = 15_000;

/** Weekly sweep — docs/04-DATA-MODEL.md § 5 (no env knob yet). */
export const LIBRARY_LINKCHECK_INTERVAL_MS = 7 * 24 * 60 * 60 * 1000;
