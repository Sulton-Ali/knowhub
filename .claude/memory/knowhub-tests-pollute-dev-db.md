---
name: knowhub-tests-pollute-dev-db
description: OPEN harness gap — backend integration fixtures (t8-poison-attempt-* categories, grading-fixture-teacher-* users) have ended up in the local Compose dev DB; validEnvFixture points at localhost:5432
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
