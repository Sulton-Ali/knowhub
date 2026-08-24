/**
 * `attempts.sweep` (Phase 5, roadmap task T8-A — see `attempts-sweep.service.ts`'s own
 * header) processes due attempts in fixed-size batches rather than all at once, so one
 * sweep run cannot hold an unbounded number of rows in memory or run an unbounded number
 * of grading transactions back to back without the caller (the future BullMQ job, not
 * built here) getting a chance to reschedule.
 */
export const ATTEMPTS_SWEEP_BATCH_SIZE = 200;

/** BullMQ queue for `attempts.sweep` (T8-B — docs/04-DATA-MODEL.md § 7). */
export const ATTEMPTS_SWEEP_QUEUE = 'attempts.sweep';

export const ATTEMPTS_SWEEP_JOB_NAME = 'sweep';

export const ATTEMPTS_SWEEP_SCHEDULER_JOB_ID = 'attempts-sweep';

/**
 * One-minute cadence (owner ruling, 2026-08-24) — deliberately far more frequent than
 * `library.linkcheck`'s weekly one. While an expired attempt is still `in_progress`,
 * `one_active_attempt_per_test` blocks that student from starting a new attempt on the
 * same test, so this interval IS the worst-case lockout window after a student's time
 * runs out — not just a background-job tuning knob. The query behind it is a cheap
 * indexed read on `attempts_sweep (deadline_at)` and does nothing when no attempts are
 * due, so ticking every minute costs almost nothing, unlike linkcheck's outbound HTTP
 * probes. No env knob — hard-coded on purpose (offered, not chosen).
 */
export const ATTEMPTS_SWEEP_INTERVAL_MS = 60_000;
