---
name: phase-6-decisions
description: 'Owner rulings for Phase 6 (2026-08-28): badges delegated, deps approved, minimal template, streaks dropped, soft account deletion, leaderboard PK fix'
metadata:
  node_type: memory
  type: project
  originSessionId: 2eb439e2-07fb-4bc8-9b69-55815c7ed5ed
  modified: 2026-08-29T05:09:39.703Z
---

Owner rulings given 2026-08-28 while decomposing Phase 6. Normative until the task
commits land them in `docs/`; delete entries here once the doc records them.

1. **Badge set + award endpoint delegated to the orchestrator.** Owner: "Place them to
   proper location. Ship all necessary badges." Decision made: MVP rule types
   `tests_passed`, `total_points`, `perfect_score`, plus the documented
   `tests_passed_in_category`; seed ~6 badges with uz/ru/en translations; manual award
   endpoint is `POST /badges/{id}/award` (teacher, body `{userId, reason?}`). T5's
   implementer writes this into `docs/05-API.md` as commit 1 (Phase 5 precedent:
   spec commit before code).
2. **Dependencies approved** for certificate rendering: pdf-lib, @pdf-lib/fontkit, a QR
   library (qrcode proposed), plus a vendored Unicode font for Cyrillic. Owner wants
   exact versions **pinned, checked against the npm registry** at implementation time.
3. **certificate_templates.layout**: we define a minimal layout schema and seed the
   system default with it. Admin create/update of templates is wanted **later** (owner:
   "for now it is enough use minimal template") — record as deferred at phase close,
   do not build template-admin CRUD in Phase 6.
4. **Streaks dropped from Phase 6.** `user_stats` streak columns stay in the schema
   (already migrating) but nothing computes them; they remain 0/NULL. `/me/stats` may
   return them as-is. Record in the roadmap Deferred column at phase close.
5. **Account deletion is soft** in this app. So `certificates.issued_by ON DELETE
RESTRICT` is compatible with the Done-when clause "deleting the teacher's account
   does not change the certificate" — the T6 test exercises soft deletion, not a hard
   `DELETE FROM auth_user`.
6. **Stat counters are DISTINCT tests** (owner, 2026-08-28): `tests_attempted` = distinct
   tests tried, `tests_passed` = distinct tests with ≥1 passing attempt. Retakes never
   inflate them; per-attempt points stay governed by the § 7 award ruling.
7. **Double revoke is an idempotent no-op** (owner, 2026-08-28): second revoke returns
   200 with current state; the FIRST revocation's reason/timestamp are never overwritten.
8. **Manual certificate issue requires Idempotency-Key** (owner, 2026-08-28): persisted
   key store, same pattern as POST /media/upload-intent — replay returns the original
   certificate. T6 spec commit records all three in docs/05-API.md.
9. **totalPoints is SIGNED** (owner, 2026-08-29): penalties may drive it negative and
   /me/stats shows the honest sum — the contract's nonnegative() was wrong, dropped.
10. **Nightly scheduled full scoring.rebuild** (owner, 2026-08-29): repeatable job,
    attempts.sweep pattern — drift self-heals daily; the updated_at staleness guard on
    the upsert was deliberately NOT added (it would block repairing wrong-but-newer rows).
11. **certificates_count includes expired, excludes revoked** (owner, 2026-08-29):
    the counter means "certificates held"; pinned in 04 § 8 by the T3 fix pass.
12. **Inactive badges cannot be manually awarded** (owner, 2026-08-29): is_active=false
    blocks BOTH award paths; new error code on the award endpoint.
13. **A certificate past expires_at verifies `valid: false`** (owner, 2026-08-29):
    expiresAt explains why, revokedAt stays null; only revocation sets revokedAt.
14. **Certificate revoke AND manual issue are audited** (owner, 2026-08-29): @Audited
    decorator on both endpoints; global audit interceptor already exists.
15. **Idempotency-Key replay with a different body is REJECTED on manual issue**
    (owner, 2026-08-29): body hash stored in the idempotency record; mismatch = 409-class
    error. Deliberate divergence from the media precedent — stakes differ.
16. **revocation_reason stays holder-visible** (owner, 2026-08-29): documented in
    05-API so moderators write reasons accordingly; public verify still omits it.
17. **Leaderboard periods are CALENDAR periods in UTC** (owner, 2026-08-29): monthly =
    calendar month, weekly = ISO week. Refresh = **hourly repeatable job + T7's
    debounced on-submit recompute** (owner chose hourly over 15-min).
18. **Leaderboard attribution (orchestrator, under delegation):** global = all
    point_events in period; category/teacher scopes = only test_attempt-sourced events
    joined via their attempt's test (category_id / author_id). Ties share RANK();
    cursor/upsert identity stays (rank, user_id).
19. **Badge evaluation runs to a FIXPOINT** (orchestrator, 2026-08-29, under the badge
    delegation): deterministic ORDER BY slug, metrics re-read per pass, loop until a
    pass awards nothing — chained badges land in one evaluation. In 04 § 8.
20. **Public leaderboards show ACTIVE accounts only** (owner, 2026-08-29): soft-deleted
    AND suspended profiles are filtered at read time (user_profiles.status = 'active');
    rows stay in the cache. Certificates still verify for deleted users — unchanged.
21. **regenerator-runtime approved** (owner, 2026-08-29): fixes the fontkit Indic-shaper
    crash; registry-pinned; PLUS a per-field crash guard (strip + loud log) as last
    defense. Certificate render must never be poisonable by user text.
22. **Post-grading runs on every FRESH PASSING grade regardless of final status**
    (orchestrator under the § 7 expired-pass ruling, 2026-08-29): precedence row 4 (late
    submit graded to expired) gets badges/certificate/enqueues exactly like a swept pass;
    the 410 response shape is unchanged. Closes the T7 Opus CRITICAL.
23. **Certificate-issuance reconciliation lives in the T8 sweep** (orchestrator,
    2026-08-29): the 15-min certificates worker sweep also issues MISSING certificate
    rows for passing terminal attempts on grants_certificate tests (closes T7 Opus M-1);
    poison-row tracking via additive render-failure columns (migration 0019).
24. **leaderboard_entries has no PK** (doc's composite PK was impossible — PK columns
    are NOT NULL while scope_id must be NULL for global). Ruled: `UNIQUE NULLS NOT
   DISTINCT (scope, scope_id, period, user_id)`, same pattern as `idempotent_award`.
    T1 fixes the doc in its own commit — verify it landed.

See [[phase-6-start]] for phase context and the deploy warning.
