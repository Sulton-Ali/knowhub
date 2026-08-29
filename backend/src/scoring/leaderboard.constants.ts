/** BullMQ queue for `leaderboard.materialise` (docs/04-DATA-MODEL.md § 8, docs/05-API.md
 * § Scoring and gamification, roadmap Phase 6 T4). */
export const LEADERBOARD_MATERIALISE_QUEUE = 'leaderboard.materialise';

export const LEADERBOARD_MATERIALISE_JOB_NAME = 'materialise';

/** The hourly scheduler's repeatable-job id (`upsertJobScheduler` upserts BY this id —
 * same role as `SCORING_REBUILD_SCHEDULE_JOB_ID`). */
export const LEADERBOARD_MATERIALISE_SCHEDULE_JOB_ID = 'leaderboard-materialise-hourly';

/**
 * Top of every hour, UTC (owner ruling, 2026-08-29 — "hourly repeatable BullMQ job").
 * Follows `SCORING_REBUILD_CRON_PATTERN`'s own precedent exactly: a cron `pattern`
 * through `upsertJobScheduler`, not an `every` interval, because this is naturally a
 * "once around this clock time, every hour" job rather than a "every N ms" one — and
 * `tz: 'UTC'` is passed explicitly alongside it, in `LeaderboardMaterialiseQueueService`,
 * for the same reason `scoring.rebuild`'s does: cron-parser 5.x with no `tz` resolves in
 * the PROCESS timezone, not UTC, so an omitted `tz` here would silently detach "0 * * * *"
 * from the "hourly, UTC" it is named for — a trap already found once for the nightly
 * scheduler and worth not re-finding here.
 */
export const LEADERBOARD_MATERIALISE_CRON_PATTERN = '0 * * * *';

/**
 * Fixed `jobId` for `LeaderboardQueueService#enqueueDebouncedMaterialise`'s on-submit
 * call site (`AttemptsPostGradingService`, phase-6/t7). A constant id, not a
 * per-attempt one, is the whole mechanism: BullMQ's `add` no-ops (returns the existing
 * job id, does not throw, does not create a second job) when a job with the given
 * `jobId` already exists — so any number of fresh passes inside the debounce window
 * collapse into the ONE job this id names.
 */
export const LEADERBOARD_MATERIALISE_DEBOUNCE_JOB_ID = 'leaderboard-debounce';

/**
 * 60s debounce window (owner ruling, phase-6/t7, T4 second review NIT-A) for the
 * on-submit enqueue above — long enough that a burst of passing submits collapses into
 * one recompute, short enough that a fresh attempt still shows up on `/leaderboard`
 * well before the next hourly tick.
 */
export const LEADERBOARD_MATERIALISE_DEBOUNCE_DELAY_MS = 60_000;

/**
 * Transaction-scoped `pg_advisory_xact_lock` key `LeaderboardMaterialiseRepository`
 * takes at the top of `materialise` (2026-08-29 review, MINOR-3) — serializes overlapping
 * runs instead of letting two of them race the `DELETE FROM leaderboard_entries` +
 * `INSERT` swap and abort on `leaderboard_entry_unique`. Not load-bearing today (only the
 * hourly scheduler enqueues a run), but becomes so once a debounced on-submit enqueue
 * (docs/05-API.md § Scoring and gamification, "a later task") can fire alongside it.
 * `pg_advisory_xact_lock` releases automatically at transaction end (commit or rollback)
 * — no separate unlock call. The value itself is arbitrary; it only needs to be distinct
 * from every other advisory lock key this codebase takes, and there are no others yet.
 */
export const LEADERBOARD_MATERIALISE_ADVISORY_LOCK_KEY = 847_362_910;
