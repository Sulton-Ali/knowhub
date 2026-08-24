/**
 * `attempts.sweep` (Phase 5, roadmap task T8-A — see `attempts-sweep.service.ts`'s own
 * header) processes due attempts in fixed-size batches rather than all at once, so one
 * sweep run cannot hold an unbounded number of rows in memory or run an unbounded number
 * of grading transactions back to back without the caller (the future BullMQ job, not
 * built here) getting a chance to reschedule.
 */
export const ATTEMPTS_SWEEP_BATCH_SIZE = 200;
