/** BullMQ queue for `scoring.rebuild` (docs/04-DATA-MODEL.md § 8, roadmap Phase 6 T3). */
export const SCORING_REBUILD_QUEUE = 'scoring.rebuild';

export const SCORING_REBUILD_JOB_NAME = 'rebuild';

/** The nightly full-rebuild scheduler's repeatable-job id (`upsertJobScheduler` upserts BY
 * this id — same role as `ATTEMPTS_SWEEP_SCHEDULER_JOB_ID`/`SEARCH_DRAIN_SWEEP_JOB_ID`). */
export const SCORING_REBUILD_SCHEDULE_JOB_ID = 'scoring-rebuild-nightly';

/**
 * 03:00 UTC daily (owner ruling, 2026-08-29). `attempts.sweep`'s own cadence is
 * interval-based (`every: 60_000`), not a fixed clock time, so it is not an off-peak-style
 * precedent to copy here; `library.linkcheck`'s weekly `every` is the closest existing
 * scheduler but is also interval-, not clock-, based. A nightly FULL rebuild is naturally a
 * "once around this time every day" job, not a "every N ms" one, so this uses BullMQ's cron
 * `pattern` instead of `every` — the one field difference from every other scheduler in this
 * codebase; the surrounding mechanism (`upsertJobScheduler`, a literal job id constant,
 * `removeOnComplete: 100` / `removeOnFail: 500`) is unchanged. `tz: 'UTC'` is passed
 * explicitly in the repeat options — cron-parser 5.x with no `tz` resolves in the
 * PROCESS timezone, not UTC, so leaving it out would silently detach this pattern from
 * the "03:00 UTC" it is named for. No env knob — hard-coded on purpose, same reasoning as
 * `ATTEMPTS_SWEEP_INTERVAL_MS` (offered, not chosen).
 */
export const SCORING_REBUILD_CRON_PATTERN = '0 3 * * *';
