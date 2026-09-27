---
name: knowhub-tests-pollute-dev-db
description: Root cause found, fix reviewed (not merged) — ConfigModule.forRoot() snapshot ignored; need override in all 32 integration suites + INTEGRATION_CONFIG_GUARD checks + guards.sh gate
metadata:
  type: project
---

Seen 2026-09-13 (thousands of fixture users) and again 2026-09-15 (11 `t8-poison-attempt-*`
categories) in the DEV Compose Postgres after a wipe+reseed. Scribe trace (2026-09-15,
scratchpad/db-pollution.md): fixtures come from
`backend/src/certificates/render/certificate-render.integration.test.ts` via
`seedGradingFixture()`; `validEnvFixture.DATABASE_URL` in env.schema.ts is
`postgresql://knowhub:knowhub@localhost:5432/knowhub` = the dev DB, and the suite's
beforeAll does `Object.assign(process.env, validEnvFixture, infra.env)` with no guard.
Exact failure path NOT proven (a thrown beforeAll should skip the suite).

**Why:** the owner's manual-test data gets polluted between reseeds; UI screenshots show junk.

**How to apply:** fix later as its own branch — add a guard in the shared Testcontainers
helper (refuse any DATABASE_URL on localhost:5432 / infra/.env credentials) rather than
per-suite try/catch; then find the real path by running the certificate-render suite with
containers deliberately broken. Until fixed, expect a reseed before each owner test.
See [[knowhub-harness-gaps]].

Addendum 2026-09-15: backend has six `*.live.test.ts` suites gated by
`describe.skipIf(!runLiveDb)` (env `KNOWHUB_LIVE_DB`) that DELIBERATELY hit the Compose
DB. Check whether any agent/session ever exported that var (or whether the certificate
fixtures come from elsewhere) before blaming the Testcontainers helper.

## 2026-09-27 — root cause found, fix reviewed (not merged)

**Root cause:** `ConfigModule.forRoot()` in `backend/src/config/app-config.module.ts` validates env at import time from `infra/.env(.example)`, and `ConfigService.get()` prefers that snapshot over `process.env`, so `Object.assign(process.env, validEnvFixture, infra.env)` is ignored. `certificate-render.integration.test.ts` used `AppConfigModule` without `.overrideModule(AppConfigModule).useModule(IntegrationConfigModule.register())` → its seeding hit the dev DB/Redis/MinIO on every run with `dev:infra` up. `register()` in `imports` is NOT enough when any imported module (CertificatesModule, RateLimitModule) pulls `AppConfigModule`.

**Fix (local branch `phase-8/b2-test-dev-db-guard` @ ffd59c8, worktree `/home/user/kh-test-db-guard`):** override in all 32 Nest integration suites. `INTEGRATION_CONFIG_GUARD` in `IntegrationConfigModule` checks resolved `ConfigService` URLs (loopback + Compose ports, port-less defaults). `validEnvFixture` service URLs → `127.0.0.1:1` sentinels. `guards.sh` requires the override chain. **Opus review:** MERGEABLE. Waiting on a full `pnpm verify` where `minio/minio` can be pulled. Keep status OPEN until merged.
