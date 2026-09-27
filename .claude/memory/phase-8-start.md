---
name: phase-8-start
description: Phase 8 (Mobile app & launch) decomposition 2026-09-15 — 17 tasks M1–M9 mobile + L1–L8 launch; five owner questions pending (HTML render, token refresh, OAuth secrets, accounts, order)
metadata:
  type: project
---

Phase 8 became current 2026-09-15 (7.5 closed at 50c178d; main == origin at ab9b916).
Facts report: scratchpad/phase8-facts.md (session-local; key facts: mobile/ absent but
in pnpm-workspace; better-auth `bearer` plugin present, no JWT plugin; GOOGLE*/APPLE*
env keys exist but empty; docker-compose.prod.yml MISSING; citext before 0017; no
netlify.toml, no backup scripts, no k6, no sitemap/robots).
Decomposition sent to owner: M1 scaffold (Expo 57.0.9/Router/NativeWind 4.2.6/TanStack
5.101.4/i18next 26.3.6 + verify/ci wiring) → M2 auth (bearer, secure-store; 2 reviewers)
→ M3 OAuth (blocked on secrets) · M4 browse/read · M5 attempts (2 reviewers) · M6
profile/badges/certs (2 reviewers) · M7 library/search · M8 deep links (AASA/assetlinks
via web/public) · M9 EAS. L1 prod compose + citext (unblocks L3) · L2 CI branch
protection (owner admin) · L3 prod deploy (VPS/DNS/Netlify, costs money) · L4 backups +
real restore drill · L5 observability (Grafana Cloud) · L6 k6 · L7 security pass (2
reviewers) · L8 SEO. Account-free now: M1, M2, L1, L4, L6, L8.
OPEN QUESTIONS (asked 2026-09-15): 1 HTML render (recommend WebView); 2 token refresh
(recommend keep bearer session tokens + fix docs, doc-first); 3 OAuth secrets timing;
4 which accounts exist (VPS, domain, Netlify×2, Grafana Cloud, Expo/EAS, Apple team id,
Android package, GitHub admin); 5 start order.
**How to apply:** do not dispatch M3/M8/M9/L2/L3/L5 until the accounts exist; M4 waits on
Q1, M2 on Q2. Every mobile version from 02-TECH-STACK, registry-checked, never bumped.

## OWNER RULINGS 2026-09-15

- Launch operations (L1–L8) DEFERRED — mobile app first.
- Post bodies: WebView (no new dependency).
- Auth: bearer session tokens in expo-secure-store (better-auth session extension); docs
  05-API/03-ARCH to be corrected (doc-first) — no JWT plugin.
- OAuth (Google/Apple): deferred to the END of the phase, after secrets exist.
- Accounts: NONE yet (no Expo/EAS, Apple, Google Play) → build for Expo Go + local dev
  builds; EAS profiles (M9) and deep links (M8) wait for accounts.
- Dispatched: M1 scaffold (worktree m1-mobile-scaffold, branch phase-8/m1-mobile-scaffold)
  and the auth-docs correction (branch phase-8/m0-docs-mobile-auth).
- M0 facts (2026-09-15): better-auth plugins = [bearer] only; session.expiresIn = 30d
  (REFRESH_TOKEN_TTL), updateAge = better-auth default 1 day; bearer plugin exposes the
  session token via `set-auth-token` response header; sessions are EXTENDED IN PLACE (same
  token), no rotation. `ACCESS_TOKEN_TTL` env is DEAD config (never wired) — clean up in M2
  (backend, own commit). M0 branch phase-8/m0-docs-mobile-auth @ 27e69b2 (+ one line fix).
- M1 scaffold DONE 2026-09-15 @ 360a2d6 (branch phase-8/m1-mobile-scaffold): all pins
  exact; toolchain devDeps added (tailwindcss 3.4.19 — NativeWind 4 = Tailwind v3 engine;
  jest 29.7.0 + jest-expo 57.0.5 + @testing-library/react-native 14.0.1 + test-renderer
  1.2.0; @babel/core+generator 7.29.7 pinned vs phantom Babel 8). OWNER: deps "approve
  after review"; RN pin → 0.86.3 (doc first). Metro: watchFolders + symlinks + a narrow
  resolveRequest fallback (second symlink hop). DEFECT found: packages/i18n main entry
  uses `import(..., { with: { type: 'json' } })` → unparsable by Metro/Hermes; mobile uses
  the JSON subpath exports; fix packages/i18n before M2 needs more than raw JSON. No
  `nav.home` i18n key. No Geist on native (expo-font later). Tests live in mobile/src, never
  in app/ (Expo Router bundles app/\*\*).
- OWNER 2026-09-15: ALL mobile deps APPROVED (runtime peers + react-native-css-interop
  direct + jest/jest-expo/RNTL/test-renderer/tailwind 3.4.19/babel 7.29.7 pins);
  expo-router → 57.0.21, RN → 0.86.3 (Expo's remote SDK-57 native-modules list is the
  authority, not the frozen bundledNativeModules.json). M1 review (Opus): Metro hack was
  a phantom dep (declare css-interop → stock metro config); resolveDeviceLocale needs a
  unit test; jest roots guard; @react-native/metro-config must pin to the RN patch.
  M1b (packages/i18n): `loadTranslations` has ZERO callers → delete; add `nav.home`.
- M1 MERGED 2026-09-15 @ 41e6b95 (gate green incl. mobile 7 tests; expo export android OK).
  M0 auth docs merged @ a40d42f. M1b (packages/i18n: node-safe main + react-native
  condition entry + nav.home) reworking on branch phase-8/m1b-i18n-metro-safe-entry.
  M2 mobile auth DISPATCHED (worktree m2-mobile-auth, branch phase-8/m2-mobile-auth):
  @better-auth/expo + expo-secure-store; backend commit adds the expo server plugin +
  MOBILE_TRUSTED_ORIGINS (knowhub://, exp://); curl proof on a worktree backend on :3100;
  TWO reviewers (auth). Backlog: dead ACCESS_TOKEN_TTL env; Geist font on native;
  roadmap:58 ticked Phase 1 box claims "refresh rotation" (owner to rule).
- OWNER 2026-09-15: react-native-webview + expo-image APPROVED (Expo SDK-57 versions).
  M4 browse/read DISPATCHED in parallel with M2 (worktree m4-mobile-read, branch
  phase-8/m4-mobile-browse-read) — M4 owns src/api/public.ts + content/teacher screens;
  M2 owns src/auth, src/api/http.ts, app/(auth), Profile tab. M5–M7 after both merge.
- OWNER 2026-09-15: DROP the better-auth `expo()` SERVER plugin for now — it mounts a public
  open redirect `/auth/expo-authorization-proxy` (Opus proved 302 to any https + planted
  oauth_state cookie). Email+bearer works without it (no Origin header → no CSRF check).
  Re-add ONLY with OAuth, with the endpoint blocked at Caddy. `exp://` must never be a
  trusted origin in production (env refinement). M2 rework in progress; M2 review lesson:
  a failed sign-out must still clear local credentials (try/finally); 401 must drop every
  credential store. M4 review: react-native-webview needs `setSupportMultipleWindows=false`
  - narrow originWhitelist; Android has no `navigationType`; expo-image blurhash must be the
    object form. Prettier gate now covers tsx (merge 8027b9f).
- M4 browse/read final @ f748ad0 (57 tests) — MERGING. Lessons: react-native-webview
  originWhitelist entries are BARE ORIGINS (`https://www.youtube-nocookie.com`), the `/*`
  form never matches; Android sends no `navigationType`; expo-image blurhash = object form;
  Zod-parse route params inside queryFn (safeParse), never in a hook body; TanStack Query
  under Jest needs per-test QueryClient (gcTime 0) + clear()/unmount() or Jest hangs.
  `GET /teachers/{id}` has no cursor → mobile lists a teacher's content via
  `/content?authorId=` (backlog: add cursor to the endpoint or drop its embedded page).
- M4 merged @ 7952bbe + style fix eb3b73c (gate re-running). M7 library/search DISPATCHED
  (worktree m7-mobile-library-search, branch phase-8/m7-mobile-library-search). M2 rework
  @ 9746152 (expoClient dropped too; one credential store) in two re-checks. M1b i18n
  rework silent — nudged twice. Next after M2 merge: M5 attempts (2 reviewers), M6
  profile/badges/certs (2 reviewers).
- BACKLOG (found 2026-09-15 by the M2 Opus review): backend sign-up does NOT validate
  `dateOfBirth` — a bad/future value fails the user_profiles insert AFTER auth_user exists
  (hook not in the same transaction) → 500 + orphaned account with no profile/role;
  web avoids the format half via <input type=date> but shares the future-date half.
  Needs a backend task: validate in auth-signup-context (400) and/or make provisioning
  transactional. Mobile sign-up now omits the field. RN XHR defaults withCredentials=true:
  every mobile fetch must set `credentials: 'omit'` (cookie + no Origin = 403 in better-auth).
- 2026-09-15 late: Sonnet session limit hit (resets 22:00 Tashkent) — killed the i18n merge
  session mid-gate (merge 3598923 IS on main; gate re-run dispatched) and the M7 fix round
  (resumed). M2 final tip a0fee41 (dateOfBirth dropped, client tests, prefix exp:// guard)
  → both reviewers re-checking. Orphaned merge lock removed by the orchestrator. Main
  3598923 = M0, M1, M1c, M4 (+style), M1b. Pending merges: M2, M7. Then M5, M6.
- M5 attempts (worktree m5-mobile-attempts, branch phase-8/m5-mobile-attempts) and M6
  profile/badges/certs (worktree m6-mobile-profile, branch phase-8/m6-mobile-profile)
  DISPATCHED stacked on M2 tip a0fee41 — both correctness-critical (two reviewers each).
  Merge order: M2 → M7 → M5 → M6 (rebase each onto main before merge).
- M2 MERGED 2026-09-15 @ 8220b93 (mobile 86 tests; backend 1460). infra/.env now has
  MOBILE_TRUSTED_ORIGINS=knowhub:// (REQUIRED env since M2). M7 @ a0fb7a8 in re-check.
  M5/M6 are stacked on the PRE-rebase M2 tip a0fee41 — they must `git rebase main` before
  merge (their base commits were rewritten by the M2 rebase; expect a clean replay).
- M7 MERGED 2026-09-15 @ af57422 (gate green: mobile 129, backend 1460, admin 316, web
  471; export f45def35). Lesson: TanStack `isFetchNextPageError` implies `isError` — a
  full-list error state must check `isError && !isFetchNextPageError`. M5 @ 48fcba2:
  Sonnet second review = MERGEABLE (1 MINOR: no resume-prefill test); Opus primary still
  running. M6 fixes @ 1a535f8 (user-scoped `['me', userId]` keys + MeQueryCacheGuard in
  app/\_layout.tsx; cert detail from live list by id; deep link past page 1 404s — no
  `GET /certificates/{id}`) in two re-checks. Both must `git rebase main` (now af57422)
  before merge. Order: M5 → M6.
- M6 MERGED 2026-09-15 @ d3522ac (gate green: mobile 165, backend 1460, admin 316, web
  471; export 1bae4465). Lesson: a "cache was cleared" test needs gcTime: Infinity — with
  gcTime 0 TanStack's own GC deletes the entry and a no-op guard still passes. M5 fix
  round in progress (Opus: 3 MAJORs = untested guarantees — client-clock gate on submit,
  flushText before submit, client-side secrecy rejection; all survived mutation); must
  rebase onto d3522ac. Main is 41 commits ahead of origin (unpushed, owner-directed).
- M5 MERGED 2026-09-16 @ 4b003c1 (4th attempt; gate green detached: mobile 257, backend
  1460, admin 316, web 471, contracts 340; export 6edd60a8). ALL account-free mobile
  screens are on main (M1, M2, M4, M5, M6, M7). Main 46 commits ahead of origin,
  unpushed. Owner's dev servers (backend dev + worker, admin :4201) were STOPPED by the
  orchestrator 2026-09-16 to free swap — tell the owner to restart before manual testing.
  Remaining Phase 8: M3 OAuth (secrets), M8 deep links + M9 EAS (accounts), L1–L8 launch
  ops (deferred by owner). Owner's next step: manual test of admin/web/mobile.
- 2026-09-27: main a4b97b5 PUSHED to origin (owner-directed, 47 commits); owner moving development to Claude Code cloud sessions.
- 2026-09-27 OWNER RULING: Manual test of admin/web/mobile and all Phase 8 deploy/launch-operations tasks (CI/CD binding, production deploy, backups + restore, observability, k6) are deferred to the end of the MVP. Phase 8 remains current. Next work: account-free backlog fixes (backend sign-up dateOfBirth validation with 400 response, certificate-render test-fixture dev-DB pollution guard), then SEO (sitemap per locale, robots.txt, structured data), missing endpoints (GET /tests/{id}, GET /certificates/{id}), and in-app knowhub:// deep links.
- 2026-09-27 MERGED:
  - B0 (11b50fe): MinIO images switched to community fork (upstream CE stopped publishing Docker Hub 2025-10)
  - B1 (04d1204): sign-up rejects malformed/future/non-string dateOfBirth with 400 VALIDATION_FAILED (better-auth databaseHooks.user.create.before)
  - B2 (9dc7a42): all 32 integration suites override AppConfigModule + INTEGRATION_CONFIG_GUARD checks in IntegrationConfigModule + guards.sh enforcement
  - Gate: backend 1508 ✓/26 skipped, mobile 257 ✓, admin 316 ✓, web 471 ✓, contracts 340 ✓, i18n 5 ✓; guards OK
  - Gate preconditions: Node 24.19.0 (cloud container has 22.22.2), `pnpm dev:infra` must be up before test run
- 2026-09-27 work: B1 sign-up dateOfBirth 400 (branch `phase-8/b1-signup-dob` @ 2e8997d, Opus MERGEABLE) and B2 test dev-DB guard (branch `phase-8/b2-test-dev-db-guard` @ ffd59c8, Opus MERGEABLE) are LOCAL branches in worktrees `../kh-signup-dob` and `../kh-test-db-guard`, NOT merged: cloud env blocks `minio/minio` + `quay.io` pulls so Testcontainers suites and `pnpm verify` can't run. Lesson: the commit-msg hook doesn't block Claude trailers — check every agent commit for `Co-Authored-By`/`Claude-Session`. Backlog items from reviews added to 06-ROADMAP.
