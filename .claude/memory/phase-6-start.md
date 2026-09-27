---
name: phase-6-start
description: 'Phase 6 CLOSED 2026-08-29 (all 11 boxes, bar exercised live twice + owner phone scan); Phase 7 is current; main ~110 commits ahead of origin UNPUSHED — push = prod deploy + migrations 0017–0021'
metadata:
  node_type: memory
  type: project
  originSessionId: 2eb439e2-07fb-4bc8-9b69-55815c7ed5ed
  modified: 2026-08-29T11:52:32.302Z
---

**Phase 6 (scoring, badges, certificates) CLOSED 2026-08-29** — commit `97e6e5e`, all 11
boxes ticked by `/phase-done` after the Done-when bar was exercised against the running
stack (full walk + owner phone-scan of the QR + re-verification of two bar-caught fixes:
pdf-lib subsetter glyph corruption → subset:false; certificates_count staleness →
issuance-before-rebuild). First full phase under the Claude-only fleet: orchestrator on
Fable never executed; 0 human-written production lines; ~13 branches, every one through
delegated review (Sonnet, + Opus for correctness-critical) and a fresh-session merge.

**Current phase: Phase 7 — Moderation & admin panel** (`docs/06-ROADMAP.md`). Start with
`/phase-start`.

## CRITICAL before any push

`main` is ~110 commits ahead of `origin/main`, deliberately UNPUSHED all phase. **A push
deploys to production and runs migrations 0017–0021 (DDL: six tables + indexes + render
columns).** Two unresolved pre-push checks (owner never answered):

1. `infra/docker-compose.prod.yml` does NOT exist in the repo but `deploy-api.yml` uses
   it on the VPS — did the Phase 5 deploy actually succeed? Check Actions history.
2. Prod Postgres must have the `citext` extension (migration 0017 is the first DDL to
   use the TYPE; `infra/postgres/init.sql` only runs on an empty data dir).
   Also: `db:seed` must run once post-deploy (badges + system certificate template — an
   unseeded template poisons renders; runbook has the recovery).

Open items: [[phase-6-review-carryforwards]] (harness gaps, follow-ups, Phase 7 notes).
Rulings history: [[phase-6-decisions]] (24 rulings — most now recorded in docs).
See [[phase-5-state]] for older history.
