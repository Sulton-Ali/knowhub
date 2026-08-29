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
