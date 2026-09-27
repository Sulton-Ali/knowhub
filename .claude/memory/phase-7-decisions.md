---
name: phase-7-decisions
description: 'Phase 7 owner rulings (2026-08-29): changes_requested = back-to-draft with reason; notifications in-app only; endpoint placement delegated'
metadata:
  node_type: memory
  type: project
  originSessionId: 2eb439e2-07fb-4bc8-9b69-55815c7ed5ed
  modified: 2026-08-30T19:24:22.151Z
---

**CHECKPOINT (2026-08-31): Phase 7 IMPLEMENTATION 11/11 COMPLETE, awaiting owner bar
run.** main at `8ffb405` (25 branches merged; Opus second passes on T4a/T4b/T13/T18/
T4c), clean, single worktree, ~298 commits ahead of origin (push = prod deploy, owner
decision, pre-push checks in [[phase-6-review-carryforwards]]). Migrations 0022–0026
unapplied on prod. Admin test suite now DETERMINISTIC (T22 isolate:true — no flake
exemptions remain). Dev DB was clean-reset + migrated + seeded (2026-08-31), then
infra DOWNED with volumes KEPT — resume with plain `pnpm dev:infra`, NO migrate/seed
needed. `TESTING-PHASE7.md` (untracked, repo root, 433 lines, final) is the bar-run
script incl. the T23 report-button steps and SQL super-admin bootstrap. Remaining
API-only by design: gallery attach, path-item mark-complete. NEXT: owner runs the
bar per the doc → fix findings → /phase-done. Boxes unchecked by design.

Owner rulings for Phase 7 (moderation & admin), 2026-08-29. Delete entries once task
commits record them in `docs/`.

1. **`changes_requested` = reject with a softer label** (owner 2026-08-29, as refined
   by commit 7f41314): BOTH decisions set the target's status to `rejected` (the state
   diagram's one transition); the teacher's subsequent edit moves rejected→draft; the
   moderation_reviews.decision label carries the tone. (Earlier "back-to-draft"
   phrasing was imprecise — the doc is authoritative.)
   1b. **T4a round-2 rulings (owner, 2026-08-29):** direct publish routes DELEGATE to the
   moderation decide flow (same URLs, full records); decide() becomes ONE transaction
   (target UPDATE + outbox + review row atomic; notify/audit best-effort outside);
   the author reads rejection reasons via the latest review EMBEDDED in
   GET /content/mine/{id}. Plus: the rejected→draft edge must exist for EVERY
   moderated type (tests got stranded — CRITICAL).
2. **Author/applicant notification is IN-APP ONLY this phase** (the new notifications
   table + /me/notifications). Email templates deferred — infra proven, cheap later.
3. **learning_path_items keeps a plain IMMEDIATE UNIQUE (path_id, sort_order)** (owner,
   2026-08-29): Drizzle can't generate DEFERRABLE; the doc is amended with a dated note
   (replacement-style PUT items doesn't need it; revisit as a hand-DDL exception only if
   in-place swap reordering ever arrives). No hand-written DDL.
4. **Self-revocation of super_admin is FORBIDDEN** (owner, 2026-08-29): DELETE
   /admin/users/{id}/roles rejects removing your own super_admin role with a machine
   code — someone else must do it; no lockout possible. Goes into T7's spec commit.
5. **T4b's real scope (discovered by T4a):** the published-edit→new-revision flow from
   03-ARCH § 2 exists NOWHERE — T4b must build it (content-authoring side), plus the
   revision snapshot-swap on approve, revision status updates (content_revisions.status
   is currently never updated post-decision), and the diff endpoint. T4a's other
   carried notes: tests + paths have NO search_outbox producer (pre-existing Phase 4
   deferral — approving a test publishes but doesn't index it); self-moderation is
   unrestricted (doc silent, flagged); moderation_reviews.revision_no is null for
   non-content targets; @Audited targetType is fixed 'moderation_decision' with the
   real type in after.targetType.
6. **Last-super-admin protection** (owner, 2026-08-29): revoking a super_admin role is
   rejected (machine code) if it would leave ZERO super_admins — checked INSIDE the
   revoke transaction (race-free), closing the mutual-concurrent-revoke hole. Stacks
   with the self-revocation ban.
7. **Active-account gate on the teacher pipeline** (owner, 2026-08-29): apply AND
   decide both require account_status='active' — the privilege path is stricter than
   visibility filters.
8. **Revoking the teacher role ALSO un-verifies** (owner, 2026-08-29): DELETE
   roles?role=teacher sets teacher_profiles.status→'rejected' (verified_at/by cleared)
   in the same transaction — implemented in T7's branch (it owns admin revoke).
9. **GET /me/teacher-application added** (owner, 2026-08-29): the caller's latest
   application (status + reason + dates) — closes the rejected-applicant reason loop.
10. **Demotion writes teacher_profiles.status = 'none'** (owner, 2026-08-29): the
    never-verified baseline — distinguishable from an application 'rejected', and a
    demoted teacher can reapply cleanly. (T7 polish changes it from 'rejected'.)
11. **T5-merge precondition (Opus NEW-3):** verify T5's approve path locks user_roles
    BEFORE teacher_profiles (same order as T7's revoke) — opposite order = deadlock
    cycle under concurrent approve+revoke of one user. The T5 merge brief must check.
    12a. **GET /admin/badges added** (owner, 2026-08-30): moderator-only, cursor-paginated,
    includes inactive — mirrors GET /admin/users. 05-API amended first, endpoint lands
    in T8's fix pass before its merge (T8 found the gap and correctly stopped).
    12b. **Diff endpoint = return both versions** (owner, 2026-08-30): GET
    /moderation/content/{id}/diff returns { live, pending } full payloads; admin UI
    renders the comparison client-side. Contract to be added contracts-first; builds on
    T4b's revision flow (T4b stopped correctly — no contract existed).
    12c. **Archive blocks on pending revision** (owner, 2026-08-30): archiving a published
    item with an in_review revision → 409 machine code; author waits for the decision.
    Landed in T4b's fix pass (doc first).
    12d. **learning_path_completions writer spec'd this phase** (owner, 2026-08-30): test
    items complete automatically on pass (post-grading write); content items via an
    explicit student mark-complete endpoint, 05-API first. Separate follow-up task
    (T9b) after T9 merges. Until then progress reads 0%.
    12e. **T9 findings carried:** search drain builder silently discards non-content/library
    outbox rows then deletes them — adding path/test producers WITHOUT fixing the drain
    loses rows; fix belongs in the search module (one task: drain support + producers
    for tests and paths). PATCH /paths folds submit+approve; rejects go through the
    generic moderation reject route (contract has no reason field on patch — accepted).
    12f. **Published paths immutable for MVP** (owner, 2026-08-30): no edit/archive after
    publish; 05-API gets a dated note (T9 fix pass). Path revisions ride a later phase.
    12g. **Self-moderation FORBIDDEN** (owner, 2026-08-30): decide() must reject when the
    moderator authored the target — ALL four target types; machine code (e.g.
    SELF_MODERATION_FORBIDDEN), doc'd in 03-ARCH/05-API. Dedicated small task AFTER
    Wave 4 merges; touches decide() → correctness-critical, two-model review. Flagged
    twice by reviewers (T4a, T9) before ruling.
    12h. **Completions-cascade trap (T9 review):** replaceItems delete+reinserts item rows
    (fresh UUIDs) and learning_path_completions cascades on path_item_id — any item
    edit will wipe learner progress once the T9b completions writer exists. T9b's brief
    MUST address it (e.g. only published paths accrue completions AND published paths
    are immutable — verify the two rules together actually close the hole).
    12i. **No archive/delete while ANY review pending** (owner, 2026-08-30): archive AND
    soft-delete both 409 REVISION_PENDING whenever an in_review revision exists — first
    submissions included (teacher waits; withdraw endpoint is future work). Race-safe
    via item row lock. T4b round-2.
    12j. **T4b round-2 context:** Opus CRITICAL — one-pending-per-item invariant enforced
    NOWHERE (partial unique index + FOR UPDATE staging = the remedy, also fixes
    edit-vs-edit lost update and the READ COMMITTED archive gap). A data-only backfill
    (--custom) ships WITH the branch: pre-branch DBs hold stale in_review revision rows
    for decided items (deploy runs migrations on prod before container swap). Roadmap
    box "Revision diff view — review the change, not the whole document" is satisfied
    by endpoint {live,pending} + ADMIN UI computing the delta — /phase-done must check
    the UI side (Opus finding 12).
    12k. **T11a findings (2026-08-30):** admin/ was Phase-1 auth scaffolding ONLY (no
    HttpClient, no contracts dep, no feature screens — briefs must not assume house
    admin components; T11a's moderation components are now the precedent for T11b/c).
    BACKEND GAP: no moderator-readable detail endpoint for ANY target type — the queue
    payload (5 fields) is all a moderator sees before deciding; needs a dedicated
    backend task AFTER T4b merges (it touches the moderation module). T11a's diff view
    uses a LOCAL mirror schema of t4b's contract — swap to @knowhub/contracts import
    once T4b merges (fold into T11b or the detail-read task). admin/package.json gained
    @knowhub/contracts (workspace) + zod@4.4.3 (existing pin) + provideHttpClient.
    12l. **T10 accepted MINORs:** empty-gallery placeholder shows even with a cover
    (accepted); per-item media validation is N+1 with unbounded array — cap/batch is a
    carry-forward if galleries grow.
    12m. **GET /admin/categories AND /admin/tags added** (owner, 2026-08-30 ×2): both
    moderator-only, all three locales EXPLICIT per row (no fallback resolution) —
    same pattern as GET /admin/badges (12a). Motive: T11c CRITICAL — admin edit
    prefill from fallback-resolving public reads resurrects borrowed text as real
    translations on save (all three screens). Both ride branch t12; T11c's fix pass
    then swaps prefill to them (badges filters on its existing translationFallback
    flag) + adds form-validity guards, arm-confirm taxonomy deletes, manual-kind
    rule reset. T11c merge needs care: branch is pre-T11b — routes/nav conflicts.
    12n. **latestReview embeds mirrored to tests + library** (owner, 2026-08-30): the
    reason loop closes for every teacher-authorable moderated type (T16, backend
    first; web surfacing follows T15's merge). Paths skipped (no web authoring UI).
    12o. **Residual from T13 review (follow-up, not this phase):** a moderator-author can
    edit their own in_review item's FIELDS via the moderator PATCH bypass
    (library/paths) — the self-moderation ban covers only decisions. Pre-existing
    design; docs now state the delegate routes' pre-write behavior precisely.
    Also: T11c merge noted backend skip-count 26 vs 07-DEVOPS's documented 25 —
    doc-baseline drift, fix with the next backend doc touch.
    12p. **Library PATCH transition whitelist** (owner, 2026-08-30): closes the Opus-found
    laundering hole (archive-then-publish own item bypassing decide()); INVALID_TRANSITION
    gate mirroring paths; rides T13's branch.
    12q. **Application self-decide FORBIDDEN** (owner, 2026-08-30): a moderator cannot decide
    their own teacher application (was open — self-grant of the teacher role); T17 branch.
    12r. **T13 Opus notes for the record:** the self-ban binds super_admin too, NO override —
    on a single-admin instance nobody can self-publish (deliberate); a dual-role
    teacher+moderator cannot SUBMIT their own path via HTTP (paths PATCH guard quirk —
    pre-existing, owner-visible follow-up); the moderation queue still lists a
    moderator's own targets (admin UI should hide/disable the action — UI follow-up).
    12s. **moderation_reviews needs an index on (target_type, target_id [, created_at])**
    (T18 Opus find, 2026-08-30): the table's only index is the PK — every latestReview
    lookup (content mine, test list/detail, library mine, moderation detail) is a seq
    scan growing with all decisions ever. Additive schema change, small db task after
    T18 merges (Phase 6 test_attempts(user_id) precedent — generate, never hand-write).
    Design against the actual read shapes (latest per target: (target_type, target_id,
    created_at DESC, id DESC) covers the ORDER BY too).
    12t. **Pre-bar gaps found by the test-doc scribe (2026-08-30):** no web apply-to-teach
    form existed (bar-blocking — T20 dispatched, no ruling needed) and no path-builder
    UI (owner ruled: build minimal UI this phase — T21). Seed creates NO super_admin
    and no known passwords — the test doc needs the dev-only SQL bootstrap line for
    the first super_admin; the owner's Phase 6 bar accounts may persist in the dev DB.
    Doc gets a final scribe pass after T20/T21 merge (replace curl steps with UI).
12. Endpoint placement stays delegated (Phase 6 precedent: "place them to proper
    location") — e.g. the teacher-apply endpoint goes where the spec commit puts it,
    with the doc updated first.

Phase 7 decomposition: waves recorded in the session; T1 schema (migration 0022:
moderation_reviews, reports, notifications, learning_path×4) + T2 contracts first.
Carry-forwards that MUST fold into Phase 7 briefs: [[phase-6-review-carryforwards]]
(badge-admin prerequisites, deleted-account publish boundary, per-user rebuild enqueue
on manual/revoke/reconciliation paths could ride the admin work).
