---
name: knowhub-push-deploys-to-prod
description: "OWNER RULING 2026-09-03: no production environment exists yet — pushes to main are a sync until the owner creates prod after Phase 7.5 testing; then deploy-api.yml's push trigger becomes a live prod deploy again"
metadata:
  node_type: memory
  type: project
  originSessionId: 7feb6955-456a-4fb9-b34f-8bc188838dbb
  modified: 2026-09-03T14:35:07.425Z
---

**SUPERSEDED 2026-09-03 by an owner ruling: there is NO production environment yet.**
The owner (verbatim): "There is no production environment, I only push to the main.
After all my test I am going to create production environment." So deploy-api.yml fires
on a push to main but fails harmlessly at the VPS step. `main` was pushed at 730e11c
(2026-09-03, 366 commits) on the owner's order. Until prod exists, pushes to main are a
sync — still owner-directed, never on agent initiative. **Once the owner creates prod
(after Phase 7.5 testing), everything below becomes live again**, and two blockers must
be resolved first: infra/docker-compose.prod.yml is missing from the repo, and prod
Postgres needs the citext extension before migration 0017. This ruling is recorded in
AGENTS.md and docs/07-DEVOPS.md (commit 730e11c). Historical detail follows.

**`AGENTS.md` said "CI workflows stay dormant until Phase 8". That was FALSE as of
2026-08-20** — and believing it could deploy to production by accident.

`.github/workflows/deploy-api.yml` triggers on `push: branches: [main]` filtered to
`backend/**`, `packages/**`, `infra/**`, `.github/workflows/deploy-api.yml`. Any realistic
push of merged work matches. What it then does, in order: builds and pushes images to
`ghcr.io`, SCPs `infra/*` to the VPS, SSHes in and runs
`docker compose -f infra/docker-compose.prod.yml run --rm api pnpm db:migrate` **against
the production database**, swaps `api` and `worker` containers, then health-checks and
rolls back the containers on failure — but a migration that already ran is NOT rolled back.
`.github/workflows/ci.yml` also runs on `push: branches: [main]` and on every PR.

**How to apply — never `git push origin main` here on your own initiative.** A production
migration is not reversible by `git revert`, and `AGENTS.md` § Escalate lists "anything
that costs money or reaches a real user" as an owner decision. Even when the owner says
"push", confirm they mean _deploy_: on 2026-08-20 the owner asked for a push, was shown
what the workflow actually does, and chose **"Do not push yet"** — `main` stayed 22 commits
ahead of an unpushed `origin/main` (last pushed `a3f9af9`, 2026-08-11). Treat that as the
standing state until they say otherwise.

Options that were put to the owner and remain available: push to a backup ref like
`sync/main-<date>` to get work off the machine without touching `main`; or make
`deploy-api.yml` `workflow_dispatch`-only so deploying becomes deliberate until Phase 8,
which is what the dormant-until-Phase-8 rule implies was intended.

`gh` is NOT installed on this machine, so you cannot check from here whether the
`production` environment, `SSH_HOST`/`SSH_USER`/`SSH_KEY` secrets, or an approval gate are
configured — i.e. you cannot tell whether the deploy would reach a real server or fail at
the SSH step. Absence of that knowledge is a reason to ask, not to try it.

**Unresolved:** either the workflows or `AGENTS.md` is wrong about dormancy. Nobody has
ruled which. See [[knowhub-harness-gaps]] and [[phase-5-state]].
