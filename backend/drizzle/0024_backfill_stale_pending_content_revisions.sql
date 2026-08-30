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
-- REWRITTEN (Opus review ROUND 3, 2026-08-30, finding 1 CRITICAL / finding 2 MAJOR). The
-- first version of this file mapped a stale revision's status from the ITEM's CURRENT
-- status, gated on `ci.status <> 'in_review'`. That is broken two ways:
--
--   1. CRITICAL — it skips every revision of an item that is CURRENTLY `in_review`. A
--      plain pre-branch submit -> reject -> edit -> resubmit flow leaves the FIRST
--      (rejected) revision still literally `in_review` too (reject never touched
--      `content_revisions.status`, per the note above) — and with the item back at
--      `in_review` from the resubmission, `ci.status <> 'in_review'` is FALSE for BOTH
--      rows, so neither gets backfilled. `0024`'s partial unique index then fails to
--      build ("Key (content_id) is duplicated"), aborting a production deploy
--      mid-migration with `0023` already committed and `0024` failed.
--   2. MAJOR — even where it did fire, "revision status := item's CURRENT status"
--      falsifies history for a multi-revision item: a REJECTED first revision would be
--      backfilled to `published` once the item was later published from a SECOND,
--      different revision.
--
-- This version drives off `moderation_reviews` instead, which already records
-- per-revision decisions with `revision_no` for `content` targets on `main` (every
-- `in_review` -> `published`/`rejected` transition through the unified moderation
-- `decide()` flow writes one, in the SAME transaction as the target update — "decide()
-- owns ONE transaction", owner ruling 2026-08-29). Four cases per `in_review`
-- `content_revisions` row, applied in this order:
--
--   1. Its `revision_no` has a recorded `moderation_reviews` decision for this
--      `content_id` — use THAT decision (`approved` -> `published`;
--      `rejected`/`changes_requested` -> `rejected`, latest decision wins if more than
--      one is ever recorded for the same revision_no). This is the historically accurate
--      outcome for that SPECIFIC revision, independent of what the item is doing now —
--      fixes finding 2.
--   2. No recorded decision, AND it is the item's CURRENT top revision (`MAX(revision_no)`
--      for that `content_id`) AND the item is CURRENTLY `in_review` — genuinely still
--      pending; left untouched. This is the ONLY case that stays `in_review` — fixes
--      finding 1 (a stale first revision no longer hides behind the item's `in_review`
--      status; only the revision that is BOTH the top one AND actually undecided does).
--   3. No recorded decision, AND it is the item's CURRENT top revision, AND the item is
--      CURRENTLY `published` — `moderation_reviews` (case 1's source) was created by
--      migration `0022`, so a decision made BEFORE that migration existed has no review
--      row at all: a Phase 4/5 item published before Phase 7 T1 has exactly this shape
--      (one revision, no review row, item published). ROUND 3 review missed this and
--      fell through to the blanket "rejected" case 4 below, falsifying a real publish as
--      a rejection. Fixed by making the fallback item-aware for the item's OWN top
--      revision: the item's current status IS that revision's outcome when nothing else
--      records it.
--   4. Everything else with no recorded decision (a superseded lower revision — always
--      `rejected`, regardless of the item's current status, since it was never the
--      revision that ended up live; or a top revision whose item is neither `in_review`
--      nor `published` with no decision on record, e.g. `archived`/`draft`) -> `rejected`,
--      the closest "decided, not applied" value.
--
-- Case 2's "stays in_review" condition is UNCHANGED from the previous version of this
-- file — the only thing round 3 touched is case 3/4's fallback value, so the
-- at-most-one-`in_review`-row argument that makes `0024`'s index buildable still holds
-- exactly as before: every row this statement's `WHERE` matches leaves `status` set to
-- `published` or `rejected` (never `in_review`), so it can never create a SECOND
-- `in_review` row for a `content_id` that already has one surviving via case 2.
--
-- Ordered before `0024` in the journal — the partial unique index cannot build while
-- duplicate `in_review` rows exist for the same `content_id`.
--
-- Idempotent: every row this statement touches leaves `status = 'in_review'` (so a
-- re-run's `WHERE cr.status = 'in_review'` no longer matches it) except case 2, which is
-- deliberately a no-op both times.
UPDATE "content_revisions" AS cr
SET "status" = COALESCE(
  (
    SELECT CASE WHEN d."decision" = 'approved' THEN 'published' ELSE 'rejected' END::content_status
    FROM "moderation_reviews" AS d
    WHERE d."target_type" = 'content'
      AND d."target_id" = cr."content_id"
      AND d."revision_no" = cr."revision_no"
    ORDER BY d."created_at" DESC
    LIMIT 1
  ),
  CASE
    WHEN cr."revision_no" = (
      SELECT MAX("revision_no") FROM "content_revisions" AS cr3 WHERE cr3."content_id" = cr."content_id"
    )
    AND ci."status" = 'published'
    THEN 'published'::content_status
    ELSE 'rejected'::content_status
  END
)
FROM "content_items" AS ci
WHERE cr."content_id" = ci."id"
  AND cr."status" = 'in_review'
  AND NOT (
    NOT EXISTS (
      SELECT 1 FROM "moderation_reviews" AS d2
      WHERE d2."target_type" = 'content'
        AND d2."target_id" = cr."content_id"
        AND d2."revision_no" = cr."revision_no"
    )
    AND cr."revision_no" = (
      SELECT MAX("revision_no") FROM "content_revisions" AS cr2 WHERE cr2."content_id" = cr."content_id"
    )
    AND ci."status" = 'in_review'
  );
