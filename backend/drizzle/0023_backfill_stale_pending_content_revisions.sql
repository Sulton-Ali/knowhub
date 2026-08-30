-- Custom data-only migration (docs/04-DATA-MODEL.md § 6 / AGENTS.md hard rule 2's
-- owner-approved exception). No DDL — only correcting existing row values.
--
-- MAJOR fix (Opus review round 2, 2026-08-30, finding 3). Before this branch,
-- `content_revisions.status` was written once at `submitForReview` time and never
-- touched again by a decision — `ContentRepository#publishItem`/`rejectItem` only ever
-- changed `content_items.status`. So on any pre-branch database, a first-submission
-- revision whose item has since been published, rejected, archived, or edited back to
-- draft still sits at `status = 'in_review'` forever, even though it was decided long
-- ago. Left alone, this branch's new code would treat every one of those stale rows as a
-- genuinely pending review: `GET /moderation/queue` would list already-decided content
-- forever (`ModerationRepository#fetchContentPublishedEditCandidates`' inner join is on
-- `content_items.status = 'published' AND content_revisions.status = 'in_review'`, which
-- a stale row can satisfy for content that was published from a LATER, different
-- revision), a moderator could bogusly "approve" one, and — the sharper failure —
-- `ContentRepository#archiveItem`/`softDeleteItem`'s new "refuse while any revision is
-- in_review" gate (owner ruling, 2026-08-30, finding 5) would block archiving or
-- deleting that content forever, since the stale row never resolves on its own.
--
-- This runs once, as part of this same migration set, BEFORE the application code that
-- introduces `content_revisions.status` bookkeeping goes live (`0024`'s partial unique
-- index depends on it — see that migration's own header). At the moment this statement
-- runs, no genuinely pending PUBLISHED-EDIT revision can yet exist either (the feature
-- that creates one, `ContentRepository#stagePublishedEdit`, does not exist in any
-- deployed code before this release) — so every row this WHERE clause matches is
-- unambiguously stale, never a live in-flight edit this migration must not disturb.
--
-- Mapping: the item's CURRENT status tells us how its revision was actually decided.
-- `published`/`rejected` copy straight across. `archived` and `draft` have no revision
-- status of their own (a revision is only ever `in_review`, `published`, or `rejected`)
-- — both mean "this particular revision was not the one that ended up live", so both
-- backfill to `rejected`, the closest available "decided, not applied" value.
--
-- Idempotent: re-running finds no rows where `cr.status = 'in_review' AND ci.status <>
-- 'in_review'` once the first run has already corrected them.
UPDATE "content_revisions" AS cr
SET "status" = CASE ci."status"
  WHEN 'published' THEN 'published'
  WHEN 'rejected' THEN 'rejected'
  WHEN 'archived' THEN 'rejected'
  WHEN 'draft' THEN 'rejected'
  ELSE cr."status"
END
FROM "content_items" AS ci
WHERE cr."content_id" = ci."id"
  AND cr."status" = 'in_review'
  AND ci."status" <> 'in_review';
