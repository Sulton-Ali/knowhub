---
name: phase-6-review-carryforwards
description: Opus T1 review findings that must land in later Phase 6 task briefs (T4/T5/T6/T8) + the missing docker-compose.prod.yml deploy risk
metadata:
  node_type: memory
  type: project
  originSessionId: 2eb439e2-07fb-4bc8-9b69-55815c7ed5ed
  modified: 2026-08-30T10:59:10.547Z
---

From the Opus second review of `phase-6/t1-scoring-certs-schema` (2026-08-28). The schema
was approved; these are consequences the LATER tasks must handle. Fold each into the
matching task brief when dispatching.

- **T4 leaderboard:** cursor/upsert identity is `(rank, user_id)` within a
  `(scope, scope_id, period)` partition — `rank` alone is not a total order (RANK() ties).
  Recorded in the doc amendment. Also: `scope`/`period` are free text with no CHECK tying
  `scope='global'` to `scope_id IS NULL` — a `scope='category', scope_id=NULL` row is an
  insertable phantom; the job/service must validate. `ON CONFLICT` must name the
  constraint or the full column set (works with NULLS NOT DISTINCT on PG15+).
- **Before T7 (grading wiring): a small db task must add an index on
  `test_attempts (user_id)`** — `rebuildForUser` filters attempts and certificates by
  user_id; certificates is served by its UNIQUE's leading column, test_attempts by
  nothing (its indexes lead with test_id). Without it, per-submit rebuild = seq scan.
  Schema change via drizzle generate, NOT part of any fix pass.
- **T5 badges:** an `automatic` badge with `rule = NULL` is insertable; the rule
  evaluator must not assume `rule` is present (skip + log, don't crash).
- **T6 certificates:** `POST /certificates` (manual issue) has ZERO DB replay
  protection — the UNIQUE is NULLs-distinct by design (manual certs have NULL
  test/attempt), so a double-clicked form makes two certs; service-level idempotency
  needed, and no Idempotency-Key is specified in 05-API — needs an owner ruling
  (also still open: double-revoke = idempotent no-op vs conflict code).
  Verify endpoint: `citext` gives case-insensitivity only — Crockford folding
  (I/L→1, O→0) must happen in the app before lookup. `verification_count` increment on
  a public endpoint = heap update per hit; batch/defer it.
- **T7 grading-wiring constraints (from the T5 Opus review):** call
  `evaluateBadgesForUser` strictly AFTER the grading transaction commits (it opens its
  own tx on a second pool connection — nesting under-awards and risks pool starvation);
  decide throw-vs-collect posture for post-commit failures (a throw turns a graded
  attempt into a 500); enqueue the per-user scoring.rebuild AFTER badge evaluation so
  badge points aren't missed by a day; BadgesModule is NOT in worker-app.module — if
  the sweep should award badges, register it and decide the locale source; submit's
  pointsEarned is the attempt award only, newBadges is {slug,name} — badge points are
  invisible to the student until rebuild (accepted).
- **HARNESS GAP — CONFIRMED with evidence (2026-08-29): the dev Postgres has ~663
  polluted certificates rows dating to 2026-08-08** — three weeks of Nest-bootstrapped
  integration tests silently hitting the dev stack instead of Testcontainers. Needs a
  dedicated task: fix AppConfigModule env-resolution order OR construct DbClient
  directly in Testcontainers tests. `pnpm dev:infra:down -v` for a clean dev slate.
  Original finding: **AppConfigModule captures process.env at file-import
  time** — ConfigModule.forRoot runs inside the @Module decorator, BEFORE Testcontainers
  beforeAll can override DATABASE_URL. With `pnpm dev:infra` running, Nest-built
  integration tests silently connect to the LOCAL dev Postgres, not the ephemeral
  container (raw createDbClient(url) connects correctly). Affects every Nest-bootstrapped
  Testcontainers test repo-wide. Fix belongs in AppConfigModule (lazy/factory config);
  until then, run integration suites with the dev stack DOWN or expect cross-talk. The
  local dev DB also accumulated disposable test rows — `pnpm dev:infra:down -v` for a
  clean slate.
- **MinIO CORS may block browser certificate downloads (T10 find):** the web download
  fetches the 302 target via XHR/fetch (house blob-download precedent), so the presigned
  MinIO GET is subject to CORS — nothing in certificate-storage or infra configures
  bucket CORS for browser origins. MUST be checked during /phase-done's live bar
  (download through the real web app, not curl); fix belongs in infra/certificates.
- **Latent double-subscription bug in library-list.component.ts and search.component.ts
  (T10 find):** the house combineLatest pattern subscribes queryParamMap twice — a
  navigation changing lang + another param double-fires with a stale first firing. The
  new leaderboard component fixed it locally; the two older components still carry it.
- **certificates_count lags until the nightly rebuild on three certificate paths**
  (T13 Opus find, pre-existing): reconciliation-sweep issuance, manual issue, and revoke
  none enqueue a per-user scoring.rebuild. Fresh-pass path is fixed (T13); follow-up
  task for the other three (enqueueUserRebuild after each).
- **Deleted-account boundary (bar-run find):** a user_profiles.status='deleted' account
  can still author and publish content — no API-level block. Phase 7 moderation scope.
- **03-ARCHITECTURE sequence diagram still shows certificate handling as a queued
  render enqueue in the submit flow** — actual code issues the row synchronously
  post-commit and the render worker is separate. Doc-drift follow-up.
- **For the future suspend-endpoint task (T5 Opus finds):** (a) the decide-side
  account gate reads status OUTSIDE the decide transaction (TOCTOU — pass tx to
  findAccountStatus, one arg); (b) T5's grant path takes no user_roles lock when the
  role pre-exists — a same-instant approve+revoke can resurrect capability-without-role
  (fix on the grant side: lock or let the insert arbitrate). Both unreachable until
  something writes user_profiles.status.
- **audit_log.id is bigserial mode:'number' in Drizzle (T7 find):** RESOLVED in T7's
  fix pass (mode:'bigint', no migration). Original note: precision would be
  lost at the driver before the contract's string conversion — fix is mode:'bigint'
  (TS-side only, no DDL/migration) + ripple through consumers. Tiny follow-up task.
- **UsersRolesService.grantRole is find-then-insert (T7 find):** narrow concurrent
  double-grant race in shared pre-existing code; ON CONFLICT DO NOTHING would close it.
- **teacherSessionGuard/profileSessionGuard duplication** — trivial dedupe follow-up.
- **Latest-review tie-break nondeterminism (T16b review, 2026-08-30):** both
  `ModerationRepository#findLatestReviewRevisionNos` and
  `LibraryRepository#findLatestReviews` pick "latest by created_at" with no ORDER BY /
  tie-break — plan-dependent under exact-timestamp ties (unreachable via live flow).
  Shared future fix: ORDER BY created_at DESC, id DESC. Also note: the moderation
  sibling fetches by target_id ACROSS target types (in-memory disambiguation) while
  the library one filters target_type in SQL — align on the stricter shape.
- **listMyBadges cursor-chain defect (T8 delta review, 2026-08-30):** `hasMore` derived
  from the post-translation-filter array, not the raw limit+1 fetch — a skipped row can
  falsely terminate pagination, making tail rows unreachable. listAdminBadges got the
  fix on the T8 branch; listMyBadges (badges.service.ts ~89-134) still carries it.
  Latent (no write path creates a translation-less badge) — small follow-up.
- **assessment-bank-detail.component.ts downloadImportTemplate() has the blob-error bug
  T10 fixed** — one line: swap knowhubApiErrorCode → knowhubApiErrorCodeAsync (the
  shared util is already blob-aware after T10's merge).
- **Deferred db task: covering index on leaderboard_entries (scope, scope_id, period,
  rank, user_id)** — design it against the CURRENT read, which now also joins
  user_profiles.status='active' (PK lookup, no extra scan). Also NIT: the boot-time
  enqueueMaterialise has no jobId dedup — fine today (advisory lock + idempotent), but
  the debounced on-submit enqueue reusing that call site MUST use a fixed jobId.
- **Hidden coupling (T4): leaderboard teacher-scope casts `tests.author_id::uuid` into
  `leaderboard_entries.scope_id` (uuid)** — safe ONLY because create-better-auth.ts sets
  `generateId: randomUUID`. Changing better-auth's id strategy silently breaks the
  materialisation job. Documented in leaderboard-materialise.repository.ts header.
- **Phase 7 badge-admin prerequisites:** points_reward needs validation (contract is
  nonnegative, DB has no CHECK — a negative value 500s /me/badges for every holder);
  re-read badge row inside the award tx (T5 fix does this) so admin edits can't race.
- **Repo-wide follow-ups from the T6 Opus review (pre-existing patterns, NOT Phase 6
  blockers):** (a) cursor pagination truncates timestamps to ms via toISOString() while
  Postgres stores µs — sub-ms neighbors get SKIPPED (verified live); affects
  assessment.service.ts and every cursor built from a Date round-trip; fix = carry
  full precision. (b) hand-crafted cursor ids bound to uuid columns yield a Postgres
  syntax error instead of 400 INVALID_CURSOR (content-public precedent). (c) media's
  idempotency store has the same crash-window duplicate + no-body-hash properties T6
  fixed for certificates — consider backporting.
- **Template admin (deferred):** `template_id` FK is RESTRICT — a used template is
  permanently undeletable; admin must archive/deactivate, never delete (no `is_active`
  column exists on certificate_templates today).
- **Schema fragilities noted, not fixed:** import cycle certificates.schema ↔
  assessment.schema (safe only via Drizzle lazy refs + barrel order); `citext`
  customType is module-private to certificates.schema.ts — export or redeclare when
  next needed.
- **Pre-push check #3 (T4b Opus, 2026-08-30):** before pushing main with migrations
  0023/0024, run on prod: `SELECT cr.content_id, count(*) FROM content_revisions cr
JOIN content_items ci ON ci.id=cr.content_id WHERE cr.status='in_review' AND
ci.status='in_review' GROUP BY 1 HAVING count(*)>1;` — nonzero rows would have
  broken the original backfill; the round-3 moderation_reviews-driven rewrite should
  handle them, but verify the count anyway (deploy runs migrations before swap).
- **DEPLOY RISK (pre-existing, verified 2026-08-28): `infra/docker-compose.prod.yml`
  does not exist in the repo**, but `deploy-api.yml` runs `docker compose -f
infra/docker-compose.prod.yml pull/run/up` on the VPS. Either the file lives on the
  VPS out-of-band or the deploy job fails after the pull step. ALSO: migration 0017 is
  the first DDL to use the `citext` TYPE — prod must have `CREATE EXTENSION citext`
  (it comes from `infra/postgres/init.sql`, which only runs on an empty data dir).
  Check `pg_extension` on prod AND the Actions history of the Phase 5 push BEFORE the
  next push to main. Owner told 2026-08-28; awaiting their answer.

See [[phase-6-decisions]] for the owner rulings and [[phase-6-start]] for phase context.
