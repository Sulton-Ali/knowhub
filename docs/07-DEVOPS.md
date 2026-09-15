# 07 — DevOps

Deployment is deliberately unfashionable: two static frontends on Netlify, everything
else in Docker Compose on one 8 GB VPS behind Caddy. No Kubernetes, no Helm, no
Terraform. One person directing agents cannot also operate a control plane, and a real
running URL is worth more than an unused chart (ADR-008).

## Topology

| Component                           | Where                                 | Why                                                                                                 |
| ----------------------------------- | ------------------------------------- | --------------------------------------------------------------------------------------------------- |
| `web/` (Angular SSR)                | Netlify + `@netlify/angular-runtime`  | Global CDN, atomic deploys, deploy previews per PR, free TLS. Takes all static traffic off the VPS. |
| `admin/` (Angular SPA)              | Netlify, separate site                | Different domain, different auth posture, independent deploys                                       |
| `api`, `worker`                     | VPS — Docker Compose                  | Needs Postgres/Redis/MinIO/Meilisearch co-located; long-lived stateful process                      |
| Postgres, Redis, Meilisearch, MinIO | VPS — Docker Compose                  | Local disk, local network, no egress cost                                                           |
| Caddy                               | VPS                                   | TLS termination, automatic Let's Encrypt renewal, reverse proxy                                     |
| Mobile                              | EAS Build → TestFlight / Play Console |                                                                                                     |

Domains:

| Host                             | Serves                                             |
| -------------------------------- | -------------------------------------------------- |
| `knowhub.app`, `www.knowhub.app` | `web/` (Netlify)                                   |
| `admin.knowhub.app`              | `admin/` (Netlify)                                 |
| `api.knowhub.app`                | Caddy → `api` (VPS)                                |
| `cdn.knowhub.app`                | Caddy → MinIO (public read of image variants only) |

## Local development

```bash
cp infra/.env.example infra/.env     # then fill in the secrets
pnpm install
pnpm dev:infra                       # docker compose up -d
pnpm --filter backend db:migrate
pnpm --filter backend db:seed
pnpm --filter backend db:seed:demo   # optional: realistic demo data — run AFTER db:seed
pnpm --filter backend dev            # api  → :3000
pnpm --filter backend dev:worker     # email + media.process (required for cover variants);
                                     # also ticks attempts.sweep every minute once running —
                                     # docs/04-DATA-MODEL.md § 7, and scoring.rebuild nightly
                                     # at 03:00 UTC, rewriting every user_stats row —
                                     # docs/04-DATA-MODEL.md § 8
pnpm --filter web dev                # → :4200
pnpm --filter admin dev              # → free port if 4200 is taken (often :4201)
pnpm --filter mobile start           # Expo — later phase; shell only until Phase 8
```

| URL                   | Purpose                                                    |
| --------------------- | ---------------------------------------------------------- |
| http://localhost:4200 | Public web (SSR)                                           |
| http://localhost:4201 | Typical admin SPA port when 4200 is busy                   |
| http://localhost:3000 | NestJS API (`/auth`, `/v1/…`)                              |
| http://localhost:8025 | Mailpit — catch verify / reset email (no real mail in dev) |
| http://localhost:9001 | MinIO console                                              |

### Demo data (`db:seed:demo`)

`pnpm --filter backend db:seed:demo` fills the database with a realistic demo dataset —
categories/tags, content and library items in every status, moderation history and
reports, question banks and tests (single/multi choice, true/false, short answer), a
learning path, and a graded attempt with a certificate. It runs **after** `db:seed` and
reuses its default category, badge catalogue and system certificate template. It never
touches `auth_*` columns directly — every account you can log in as is created through
better-auth's own signup/verify API (a handful of extra leaderboard-filler accounts are
insert-only and never log in). Running it twice, back to back, is a no-op the second
time; it is not safe to re-run after a crash mid-way through the first run — restore from
a fresh `db:migrate` before re-seeding in that case.

The demo certificate's PDF is rendered asynchronously by the `certificate.render` worker
sweep (`docs/04-DATA-MODEL.md` § 8), not by the seed itself — until `dev:worker` has run
at least one sweep, `GET /certificates/{id}/download` for it returns `409
CERTIFICATE_NOT_RENDERED`.

Every account below shares the password **`Knowhub-Test-2026!`**.

| Email                      | Role(s)                                                               |
| -------------------------- | --------------------------------------------------------------------- |
| `superadmin@knowhub.local` | `super_admin`                                                         |
| `moderator@knowhub.local`  | `moderator`                                                           |
| `teacher@knowhub.local`    | `teacher` (approved, verified, owns most demo content, notifications) |
| `teacher2@knowhub.local`   | `teacher` (approved, verified)                                        |
| `applicant@knowhub.local`  | `student` (pending teacher application)                               |
| `rejected@knowhub.local`   | `student` (rejected teacher application, notification)                |
| `student@knowhub.local`    | `student` (attempts, points, a badge, a certificate)                  |
| `student2@knowhub.local`   | `student` (no activity)                                               |
| `unverified@knowhub.local` | `student` (email NOT verified)                                        |

### Phase 3 search latency (seeded)

Baseline wall-clock for `GET /v1/search` on the **local Compose** stack. Recorded so Phase 3
Done-when can cite real numbers (not estimates).

| Field        | Value                                                                                                                                                                                                                                                                                                                                                  |
| ------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| **Measured** | 2026-08-06 (UTC+5), single developer laptop, Docker Compose via `pnpm dev:infra`                                                                                                                                                                                                                                                                       |
| **API**      | `http://127.0.0.1:3000/v1/search`                                                                                                                                                                                                                                                                                                                      |
| **Dataset**  | `pnpm --filter backend db:seed` — **12** published `content` posts + **8** published `library` links (`seed-search-corpus` author). After `search.drain`, Meilisearch held **12** content + **8** library documents (`knowhub_content` / `knowhub_library` index UIDs with default prefix).                                                            |
| **Query**    | `q=matematik` (intentional typo; `Accept-Language: uz`) — normal mode returned **4** hits (Meilisearch fuzzy); degraded mode **1** hit (Postgres `pg_trgm` fallback).                                                                                                                                                                                  |
| **Method**   | **5** warmup requests (discarded), then **80** timed requests. **2.1 s** pause between requests to stay under the **`search` throttler (30/min**, `docs/05-API.md`). Each sample is full request wall time (client `fetch` → response body). **p50 / p95**: linear interpolation on sorted millisecond samples (`scripts/measure-search-latency.mjs`). |

| Mode                               | p50         | p95         | Notes                                                                              |
| ---------------------------------- | ----------- | ----------- | ---------------------------------------------------------------------------------- |
| **Normal** (Meilisearch up)        | **20.4 ms** | **25.2 ms** | `meta.degraded: false`; highlights present                                         |
| **Degraded** (Meilisearch stopped) | **14.4 ms** | **17.6 ms** | `meta.degraded: true` confirmed before timing; `docker stop knowhub-meilisearch-1` |

Degraded latency on this tiny corpus can be **lower** than Meilisearch — multi-index `multiSearch`
plus hydration still dominates normal mode; trigram fallback on ~20 rows is cheap locally. Re-run
after the corpus grows.

**Reproduce**

```bash
pnpm dev:infra
pnpm --filter backend db:migrate
pnpm --filter backend db:seed
pnpm --filter backend dev          # :3000 — bootstraps Meilisearch indexes
pnpm --filter backend dev:worker   # drains search_outbox (wait until empty)

# Confirm index ready (outbox depth 0, non-degraded hit)
docker exec knowhub-postgres-1 psql -U knowhub -d knowhub -t -c 'SELECT count(*) FROM search_outbox;'
curl -s 'http://127.0.0.1:3000/v1/search?q=matematik' -H 'Accept-Language: uz' | jq '.meta.degraded, (.data | length)'

# Normal mode timing
node scripts/measure-search-latency.mjs --q matematik

# Degraded mode — stop Meili, do not restart API
docker stop knowhub-meilisearch-1
curl -s 'http://127.0.0.1:3000/v1/search?q=matematik' -H 'Accept-Language: uz' | jq '.meta.degraded'
node scripts/measure-search-latency.mjs --q matematik --expect-degraded
docker start knowhub-meilisearch-1
```

Optional: `--samples 50 --warmup 3 --delay-ms 2100` on slower hosts. The helper exits non-zero
if `meta.degraded` does not match `--expect-degraded` or if HTTP ≠ 200 (including **429** when
requests are too fast).

### What you can exercise after Phase 2

- **Auth:** register → Mailpit verify → sign in; uz/ru/en switch; session survives refresh
  (web + admin).
- **Content:** teacher drafts at `/author/content` (TipTap, translations, cover upload,
  YouTube); submit; moderator publish; public `/content/:slug` with SSR meta / hreflang /
  cover `<picture>` / privacy embed; teacher profile at `/teachers/:id`.
- **Not yet:** Meilisearch-backed search UI, library, taxonomy CRUD, gallery attach,
  assessments, certificates, mobile, public deploy URL.

### Local roles (no admin “verify teacher” UI yet)

Authoring routes require `@Auth('teacher')` → `teacher_profiles.status = 'verified'`.
Publish requires a `moderator` (or `super_admin`) in `user_roles`. After sign-up, grant
them in Compose Postgres (replace the user ids from `GET /auth/get-session` or the DB):

```sql
INSERT INTO teacher_profiles (user_id, status)
VALUES ('<teacher-user-id>', 'verified')
ON CONFLICT (user_id) DO UPDATE SET status = 'verified';

INSERT INTO user_roles (user_id, role)
VALUES ('<moderator-user-id>', 'moderator')
ON CONFLICT DO NOTHING;
```

Example via Docker:

```bash
docker exec -i knowhub-postgres-1 psql -U knowhub -d knowhub
```

### Web SSR notes

- `web/angular.json` → `security.allowedHosts` includes **`localhost`**. Add the real
  deploy host before Netlify production SSR; or set `NG_ALLOWED_HOSTS`.
- Production SSR bundle: set `KNOWHUB_API_BASE_URL` (API origin) and
  `KNOWHUB_PUBLIC_ORIGIN` (canonical site origin for OG/hreflang).
- `web/` depends on **`zod@4.4.3`** so Vite SSR can resolve `@knowhub/contracts`.

**Live DB tests (optional, not in `pnpm verify`).** Some backend suites (`*.live.test.ts`)
assert the migrated Compose Postgres schema (auth tables, enums, identity tables). They
skip unless `KNOWHUB_LIVE_DB=1`. After `pnpm dev:infra` and `pnpm --filter backend
db:migrate`, run:

```bash
pnpm verify:live   # KNOWHUB_LIVE_DB=1, DATABASE_URL from env or infra/.env
```

`pnpm verify` does not run these files — they are gated separately, by `KNOWHUB_LIVE_DB`,
not by container-runtime availability. That said, `pnpm verify` is not Docker-free either:
per § The gate, `scripts/guards.sh` fails the run when the container runtime is
unreachable, unless you opt in with `KNOWHUB_ALLOW_SKIPPED_INTEGRATION=1`. Use
`verify:live` when you change Drizzle schema or migrations and want confidence against
your local Compose database.

Local HTTP auth: Angular dev servers proxy `/auth` API calls and `/v1` to `:3000` so
session cookies stay same-origin (`SameSite=Lax`, not `Secure`); GET/HEAD of the
Angular auth screens (`/auth/sign-in`, `/auth/sign-up`, etc.) are not proxied.
Production keeps
`Secure; SameSite=None; Domain=.knowhub.app` (see § CORS).

`infra/docker-compose.yml` brings up:

| Service                         | Port               | Notes                                                                                                                                                                                                                                                                                                                                                       |
| ------------------------------- | ------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `postgres`                      | 5432               | 18.4, extensions preloaded by `infra/postgres/init.sql`. Volume mounts at `/var/lib/postgresql` (Postgres 18+ image layout — not `.../data`). If an old local volume was created with the previous mount, recreate it once (`docker compose -f infra/docker-compose.yml down` then `docker volume rm knowhub_postgres_data`) before `pnpm dev:infra` again. |
| `redis`                         | 6379               | 8.10                                                                                                                                                                                                                                                                                                                                                        |
| `meilisearch`                   | 7700               | v1.52; indexes bootstrapped by the api on boot                                                                                                                                                                                                                                                                                                              |
| `minio`                         | 9000 / 9001        | buckets created by `infra/minio/init.sh` via `mc`                                                                                                                                                                                                                                                                                                           |
| `mailpit`                       | 8025               | catches all outbound email locally — **no real email is ever sent in dev**                                                                                                                                                                                                                                                                                  |
| `otel-collector`                | 4317               | traces and metrics                                                                                                                                                                                                                                                                                                                                          |
| `grafana`, `prometheus`, `loki` | 3001 / 9090 / 3100 | optional profile: `--profile observability`                                                                                                                                                                                                                                                                                                                 |

The observability stack sits behind a Compose profile so a normal `pnpm dev:infra` on a
laptop does not start five extra containers.

## VPS memory budget (8 GB)

Every container gets an explicit `mem_limit`. Without limits, one runaway Node heap takes
down Postgres, and the failure looks like a database problem for an hour before anyone
checks.

| Container        | Limit        | Notes                                                             |
| ---------------- | ------------ | ----------------------------------------------------------------- |
| `postgres`       | 2.0 GB       | `shared_buffers=1GB`, `effective_cache_size=3GB`, `work_mem=16MB` |
| `meilisearch`    | 1.0 GB       | Memory-mapped index; wants free page cache more than heap         |
| `worker`         | 1.0 GB       | sharp, pdf-lib and the index drain are the memory-hungry paths    |
| `api`            | 768 MB       | `--max-old-space-size=640`                                        |
| `redis`          | 512 MB       | `maxmemory 384mb`, `maxmemory-policy noeviction`                  |
| `minio`          | 512 MB       |                                                                   |
| `otel-collector` | 256 MB       |                                                                   |
| `caddy`          | 128 MB       |                                                                   |
| **Total**        | **≈ 6.2 GB** | ~1.8 GB left for the OS and page cache                            |

**Prometheus, Loki and Grafana do not run on the VPS.** Adding Meilisearch (~1 GB) to the
original budget would have left under 700 MB of headroom, so the observability stack moved
to **Grafana Cloud's free tier** — the OTel collector on the VPS ships to it. This is the
trade ADR-002 committed to, and it is the right one: observability is designed to be
remote, a search index next to its database is not.

They stay in `docker-compose.yml` behind the `observability` profile for local
development, where the memory budget does not apply.

**Meilisearch memory note:** its index is memory-mapped, so the container's RSS is not the
real story — it benefits from free page cache, which is why the remaining ~1.8 GB is left
unallocated rather than handed to Postgres. If search latency degrades as the corpus grows,
give the _host_ more RAM before raising `mem_limit`.

If the budget gets tight again, shrink `postgres` `shared_buffers` before touching
Meilisearch: Postgres degrades gracefully under memory pressure, Meilisearch does not.

## Caddy

`infra/caddy/Caddyfile`:

```caddyfile
api.knowhub.app {
	encode zstd gzip
	reverse_proxy api:3000 {
		health_uri /v1/health/live
		health_interval 10s
	}
	header {
		Strict-Transport-Security "max-age=31536000; includeSubDomains; preload"
		X-Content-Type-Options "nosniff"
		Referrer-Policy "strict-origin-when-cross-origin"
		-Server
	}
	request_body {
		max_size 20MB
	}
}

cdn.knowhub.app {
	encode zstd gzip
	# public read of processed image variants only — never the originals bucket
	reverse_proxy minio:9000
	header Cache-Control "public, max-age=31536000, immutable"
}
```

`/metrics` is **not** exposed through Caddy. The OTel collector scrapes
`api:3000/v1/metrics` on the internal Docker network and forwards to Grafana Cloud.

## Security configuration

### CORS

Explicit allow-list, credentials enabled, no wildcard — required because the SPA and API
are on different subdomains (ADR-008):

```
Access-Control-Allow-Origin: https://knowhub.app | https://admin.knowhub.app
Access-Control-Allow-Credentials: true
```

Session cookies: `HttpOnly; Secure; SameSite=None; Domain=.knowhub.app`. `SameSite=None`
is mandatory here and is only safe because it is paired with `Secure`, a strict origin
allow-list, and CSRF protection on state-changing requests.

### Content Security Policy

Set by Netlify for the frontends. The embed origins are the part agents break:

```
default-src 'self';
script-src 'self';
style-src 'self' 'unsafe-inline';
img-src 'self' data: https://cdn.knowhub.app https://i.ytimg.com https://i.vimeocdn.com;
font-src 'self';
connect-src 'self' https://api.knowhub.app;
frame-src https://www.youtube-nocookie.com https://player.vimeo.com;
frame-ancestors 'none';
base-uri 'self';
form-action 'self';
```

`frame-src` must list `youtube-nocookie.com` — not `youtube.com` — because ADR-004
specifies privacy-mode embeds. Getting this wrong shows up as a silently blank video
player, which is easy to misdiagnose as a broken URL parser.

### Secrets

Never in the repo. Three stores, no overlap:

| Store                                            | Holds                                                                                                                    |
| ------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------ |
| GitHub Actions secrets                           | `SSH_HOST`, `SSH_KEY`, `NETLIFY_AUTH_TOKEN`, `NETLIFY_SITE_ID_*`                                                         |
| VPS `/opt/knowhub/.env` (mode `600`, root-owned) | `DATABASE_URL`, `REDIS_URL`, `MEILI_MASTER_KEY`, `BETTER_AUTH_SECRET`, `RESEND_API_KEY`, `MINIO_*`, OAuth client secrets |
| Netlify env vars                                 | `API_URL` and other public build-time values only                                                                        |

`infra/.env.example` lists every variable with a dummy value. CI fails if a variable
exists in `.env.example` but is missing from the Zod env schema, and vice versa — the
two drift apart otherwise.

## CI/CD

### Status: both workflows are LIVE — a push to `main` deploys

**Corrected 2026-08-28.** This section previously said CI was "not on" and the workflows
were "dormant" until Phase 8, and that "pushing to origin does not mean checks ran
remotely". All of that was wrong, and it was wrong in the dangerous direction: it made
`git push` read as an inert sync. Both workflow files carry real triggers and both fire.

| Workflow         | Fires on                                                                                    | Effect                                                                  |
| ---------------- | ------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------- |
| `ci.yml`         | every `pull_request`, and every push to `main`                                              | lint → typecheck → tests                                                |
| `deploy-api.yml` | push to `main` touching `backend/**`, `packages/**`, `infra/**` or the workflow file itself | builds images → SSH to the VPS → **runs migrations** → swaps containers |

Consequences that must not be rediscovered the hard way:

- **As of 2026-09-03, there is no production environment yet** — the owner creates it
  after Phase 7.5 testing. Until then `deploy-api.yml` runs but fails harmlessly at the
  VPS step. Once production exists, pushing `main` is a production deploy that runs
  migrations against the live database, and it is an owner decision (`AGENTS.md` § Escalate).
- **Migrations in the pushed range run against production** before the new containers
  start. Check the range first: `git diff --name-only origin/main..main -- backend/drizzle/`.
  An empty result means the deploy swaps code only, which is the safe case.
- `pnpm verify` on the developer machine is still THE gate. CI running remotely does not
  replace it, and a merge decision is never made on a remote result alone.

The rule that makes this safe: **the local gate and the CI job run the same command.**
When `ci.yml` is switched on in Phase 8 it must not introduce a check that has never run
locally, and `pnpm verify` must not drift into checking less than the workflow does.

### The gate — `pnpm verify`

```bash
pnpm verify     # format:check → lint → typecheck → test → scripts/guards.sh
```

Live Compose schema tests (`KNOWHUB_LIVE_DB`-gated `*.live.test.ts` suites) are **not**
part of this gate. Run `pnpm verify:live` after infra is up and migrations are applied
(see § Local development).

Green before any branch is merged. No exceptions, and no merging "just this once" with a
red gate — a gate that is skipped once stops being a gate.

**The guards must run locally, not only in CI.** `scripts/guards.sh` holds the
non-negotiable checks — no skipped test in a correctness-critical module, `.env.example`
and the Zod env schema in step, no npm or yarn lockfile. `ci.yml`'s `guards` job calls the
same script rather than repeating the logic inline.

**A green gate must be evidence, not just an exit code.** Every Testcontainers-backed
integration suite under `backend/src` (auth, content, library, assessment, search,
taxonomy, users, media, health, `db/schema`, `testing`) checks
`isContainerRuntimeAvailable()` and calls `context.skip()` on its own tests when Docker
(or a compatible runtime) is unreachable. That per-test skip is correct and stays — a
laptop without Docker must still be able to run the unit suite. Left unchecked, though,
it means `pnpm test` exits 0 whether those suites ran real assertions or ran none at all,
and a Done-when claim in `docs/06-ROADMAP.md` needs to know which one happened.

`scripts/guards.sh` re-probes the same runtime the suites check (via testcontainers'
`getContainerRuntimeClient()`, the exact function `isContainerRuntimeAvailable()` wraps)
and, if it is unreachable, **fails the gate** with an explanation. Because `guards.sh`
runs last in the pipeline above, this check fires only after `pnpm test` has already run
and the suites have already skipped — it is a correctness backstop, not a fast-fail. There
is one escape hatch, for the laptop-without-Docker case only:

```bash
KNOWHUB_ALLOW_SKIPPED_INTEGRATION=1 pnpm verify
```

This does not make the run pass silently — it prints a loud banner and still exits 0,
but a run made this way **is not Done-when evidence**. It must not be cited to close a
roadmap phase, and `/phase-done` must not tick a box against it. Without the variable
set, `pnpm verify` on a Docker-down machine fails outright rather than reporting green
for a suite that never ran.

**The skip count is a number, and it is worth reading.** A green backend run reports a fixed
count of skipped tests — 26 on `main` as of 2026-09-15. Those are the deliberately and
permanently skipped cases, not integration suites that gave up. A run whose skip count is
HIGHER than that baseline means a suite skipped itself even though the guard found a
container runtime: the totals still read green, and the run is exactly the false pass this
section exists to prevent. Treat any rise as a failure and find the file that skipped before
trusting the run. The baseline moves only when a test is deliberately added to or removed
from the skip list, and the change to this number belongs in the same commit as the reason
for it. The +1 (from 25 to 26) reflects a live-DB test added to `content.tables.live.test.ts`
proving the `content_revisions_one_pending_idx` unique index rejects duplicate in_review rows
(commit bb46e7a, 2026-08-30).

**A failed step means the steps after it never ran.** `pnpm verify` is a plain `&&` chain,
so `guards.sh` — which runs last — is skipped entirely whenever an earlier step fails. That
matters most in the case that looks least alarming: a flaky test failing for reasons
unrelated to the diff. The run is correctly red, someone re-runs the one file, it passes,
and the branch moves on — but the answer-secrecy guard never executed against that tip at
all. **When the gate fails at `test`, either re-run the whole chain or run
`bash scripts/guards.sh` on its own before treating the branch as checked.** Reporting "the
only failure was an unrelated flake" is not the same as reporting a green gate, and the
difference is exactly one unrun security check.

Machine load is a real cause of those flakes. Some suites assert wall-clock deadlines — the
MinIO health probe expects a result inside 3.5s — and running two full verification passes
at once on a developer laptop is enough to blow that budget by three orders of magnitude
while the code is entirely correct. Run heavy verification serially rather than in parallel;
a spurious red costs more than the time it appeared to save.

This is the part of deferring CI that was easy to get wrong, and the reason it was
decided this way still holds. Phase 5 shipped the answer-secrecy and
deadline-enforcement tests, and `08-AI-WORKFLOW.md` calls the guard "the only automated
protection over the correctness-critical path". Those tests existed for the whole of
Phases 5 while nobody was reading a remote result — so a guard that lived only in the
workflow would have protected nothing across five phases. Keeping it inside
`pnpm verify` is what made it real, and that stays true now that CI is on: the local
gate is the one an agent must actually run.

Some steps are vacuous until the packages they cover exist: with no workspace packages,
`pnpm -r typecheck` and `pnpm -r test` pass by having nothing to do. That is expected
through Phase 0 and must never be mistaken for proof that the toolchain works. From
Phase 1 on, every new package ships `lint`, `typecheck` and `test` scripts, or it is
silently outside the gate.

### `.github/workflows/ci.yml` — live: every PR and every push to `main`

```
lint → typecheck → unit tests → integration tests (Testcontainers) → build all four apps
```

It runs, but it does not yet BLOCK anything: this repo merges locally rather than through
GitHub pull requests, and no branch-protection rule makes this a required status check.
So a red run on `main` is a signal to act on, not a gate that stopped anything — which is
another reason `pnpm verify` stays the real gate. Integration tests run against real
Postgres 18.4,
Redis **and Meilisearch**, never mocks — the scoring, outbox-sync and attempt-timer logic
is not meaningfully testable otherwise.

The **answer-secrecy** and **deadline-enforcement** tests from Phase 5 are part of this
job. If they are ever skipped or marked `.todo`, the build fails.

### `.github/workflows/deploy-api.yml` — push to `main`

1. Build and push `api` and `worker` images to GHCR, tagged with the commit SHA.
2. SSH to the VPS.
3. `docker compose pull` → run migrations in a one-shot container → `docker compose up -d`.
4. Poll `/v1/health/ready` for 60 s; roll back to the previous SHA on failure.

Migrations run **before** the new containers start, and every migration must be backward
compatible with the currently running version — the old and new images coexist for a few
seconds during the swap. This is why destructive migrations need explicit approval
(`04-DATA-MODEL.md` § Rules).

### Netlify

Both frontends deploy from the same repo with different base directories. Deploy previews
on every PR point at a staging API. `netlify.toml` lives in each app directory.

### Mobile

EAS Build with `development`, `preview` and `production` profiles. Release builds are
triggered manually — not on every merge to `main`.

## Branch and PR protocol

How agent-authored work reaches `main`. This is the SDLC loop from
`08-AI-WORKFLOW.md` § The loop, written down as concrete mechanics.

Until Phase 8, GitHub pull requests and required status checks are optional — the remote
is for sync, not for gating. "PR" below means **a branch plus a review pass** (locally,
or a real GitHub PR if you open one). The loop is otherwise identical, and it becomes a
required PR + CI gate unchanged when Phase 8 turns workflows on.

### The loop

| #   | Who                                          | Does                                                                               |
| --- | -------------------------------------------- | ---------------------------------------------------------------------------------- |
| 1   | Orchestrator                                 | Dispatches one task with its file scope                                            |
| 2   | **Implementer**                              | Creates the branch, writes code **and tests**, commits, runs `pnpm verify`         |
| 3   | **Reviewer** (fresh session)                 | `/phase-review` against `git diff main...HEAD`. **Reports findings. Never edits.** |
| 4   | Implementer (same or new session)            | Fixes the findings on the same branch → back to 3                                  |
| 5   | **Merging session** (wrote none of the diff) | Runs the merge checklist, merges `--no-ff`, deletes the branch                     |

Step 3 and 4 repeat until the review is clean. The fixer in step 4 may be the same
implementer that wrote the code — that is fine. Two things must stay separate sessions:
the **reviewer**, and whoever performs the **merge** (`08-AI-WORKFLOW.md` § Rules 1
and 2).

**The owner does not run this loop.** Merging is delegated to agents. The owner sets
scope, approves dependencies and ADRs, resolves ambiguity, and accepts or rejects a phase
once `/phase-done` reports — nothing per-branch. If a branch cannot clear the checklist
below without a human, that is an escalation (`AGENTS.md` § Escalate to the owner), not a
reason to hand the merge back.

### Worktrees and parallelism

Parallel implementers **must not share one working tree**. Each concurrent writer gets
its own `git worktree` (prefer `.claude/worktrees/<task>/`, gitignored) checked out to
its branch. Serial work on a single checkout is fine. The merging session either uses
the primary checkout exclusively until merges finish, or a dedicated merge worktree —
never while an implementer can switch that tree's branch.

Reviewers may read diffs without checking out (`git diff main...<branch>` / `git show`).

### Merge cadence

Merge approved branches **early**, in dependency order (contracts → schema → services →
HTTP → clients). Do not accumulate a long unmerged tip pile. When two schema branches
would both emit the same Drizzle migration index, merge the first, then rebase the
second onto `main` and regenerate (`pnpm --filter backend db:generate`) — **never**
hand-rename a migration file.

### Review cadence

- **Ordinary modules:** one reviewer. APPROVE with only MINOR/NIT → merge; optional
  polish is a follow-up task, not another review loop on the same tip.
- **Correctness-critical + ADR-005 rich-text:** second reviewer on a different model;
  CRITICAL/MAJOR must close before merge (`08-AI-WORKFLOW.md` § Rules 10).

### Branch naming

```
phase-<n>/t<task-id>-<short-slug>

phase-0/t1-root-toolchain
phase-5/t12-attempt-deadline-recheck
docs/<slug>              # doc-only commits (see below)
```

One branch, one task, one concern. A branch that grows a second concern is split, not
extended.

### Commits

Conventional Commits, enforced by a local `commit-msg` hook (`husky` + `commitlint`).
Scope is the module name: `feat(attempts): re-check deadline on every answer write`.
Subjects stay informative but short; do not paste long checklists into every commit
subject. **Never** append `Co-authored-by`, `Made-with: Cursor`, or other agent/tool
attribution trailers — the `commit-msg` hook strips Cursor trailers, and Cursor
attribution settings must stay off.

Allowed types are the Conventional Commits defaults **plus** `merge` (for `--no-ff`
merge commits below).

**Doc fixes are their own commit and their own branch.** When code and docs disagree, the
doc is corrected first and separately, so the diff that changes behaviour never hides a
change to the specification (`AGENTS.md` § Operating mode).

### Merging

Merged with `--no-ff` by a session that wrote none of the diff. **Not squashed.**
Subject form:

```
merge(<scope>): <branch> — <one-line why>
```

Example: `merge(repo): phase-0/t3-verify-guards — add pnpm verify and shared guards`.
The merge commit body must state that the merge checklist below was checked.

Squashing is the usual default and it is the wrong one here. This project's thesis is that
the _process_ is the deliverable (`08-AI-WORKFLOW.md`), and the implement → review → fix
loop is only visible in history if the individual commits survive. A squashed branch
records that code arrived, not how it was gated.

### Merge checklist

The merging session merges only when all of these hold — and states in the merge commit
that it checked them:

- `pnpm verify` is green on the branch
- `/phase-review` reports no unresolved findings
- The branch stayed inside the file scope its task declared
- The checklist in `.github/pull_request_template.md` passes — it is the review checklist
  now, and becomes a literal PR template in Phase 8
- No roadmap checkbox was ticked (only `/phase-done` ticks)

### Merge session mechanics

- **Lock file:** take `/tmp/claude-1000/<project-hash>/knowhub-merge.lock` before touching the primary checkout; release it on success or failure; never leave it orphaned.
- **Wait for running gates:** poll with `ps -eo args= | grep -E '^node [^ ]*pnpm verify( |$)'` — never `pgrep -f "pnpm verify"` (matches itself → deadlock).
- **Long-running verify:** `pnpm verify` takes 15–20 min, longer than the 10-min foreground cap — run detached: `nohup setsid bash -c 'pnpm verify; echo EXIT_CODE=$?' > <log> 2>&1 < /dev/null &` — and poll the log for `EXIT_CODE`; never pipe the command (a pipe fakes a green).
- **OOM/harness kill:** wait 2 min, re-run once, then treat as red and reset main to the pre-merge commit.
- **On success:** remove the worktree, delete the branch, check no dev server started from that worktree is still running.
- **Hand-off:** rebase onto main before hand-off; the merge is `--no-ff`.

### Correctness-critical branches

Anything touching `assessment`, `attempts`, `scoring` or `certificates`, **or** ADR-005
rich-text allow-list / HTML render, needs a **second reviewer on a different model**
before step 5. Record that the gate was met in the merge commit body, as prose:

```
Reviewed by two independent sessions on different models; no unresolved findings.
```

**Not as a trailer.** `AGENTS.md` § Conventions bans `Co-authored-by`, `Reviewed-by` and
every other agent or tool attribution trailer on commits and merges, and that ban wins.
What the merge body must record is that the two-reviewer gate held — not who or what
performed it.

An unreviewed correctness-critical branch does not merge, however small the diff.

**Scope it by what the code does, not by which folder it sits in** (owner, 2026-08-07).
The bar exists for the attempt lifecycle and answer secrecy — start, answer write, resume,
grading, submit, sweep, and anything reading a secret column (ADR-007). A branch that
merely lives under one of those directories without touching that path takes **one**
reviewer: read-only analytics, seed data, an index-only migration, a client UI.

If it is genuinely arguable, take two. The cost of a second reviewer is minutes; the cost
of a wrong grade reaching a student is the phase.

## Backups and restore

Nightly, via a cron on the VPS:

- `pg_dump -Fc` → `/opt/knowhub/backups/`, retained 14 days, plus a weekly copy synced
  off-box.
- `mc mirror` of the MinIO buckets to off-box storage.
- **Meilisearch is not backed up.** It holds derived documents only (ADR-002); after any
  restore it is rebuilt with `search.reindex`. Backing it up would risk restoring an index
  that disagrees with the database — worse than having no index at all.

**A backup that has never been restored is not a backup.** The Phase 8 restore drill is
a checklist item precisely because it is the step everyone skips:

1. Spin up a scratch Postgres container.
2. `pg_restore` the most recent nightly dump into it.
3. Point a local `api` at it and boot.
4. Run `search.reindex` against the restored database and confirm search returns results.
5. Confirm a known certificate still verifies and a known test still loads.
6. Record the wall-clock duration in the phase log.

## Observability

- **Traces** — OpenTelemetry auto-instrumentation for HTTP, Postgres, Redis and BullMQ,
  exported to the collector. Every trace carries the `X-Request-Id`.
- **Metrics** — via the collector to Grafana Cloud. Beyond the RED basics, the ones that
  actually matter here: BullMQ queue depth and failure rate per queue, attempt submit
  latency, moderation queue depth, certificate render duration, search query duration,
  **`search_outbox` depth and drain lag**, and time spent in degraded search mode.
- **Logs** — pino JSON → Loki (Grafana Cloud), correlated by request id. **Never log** a
  password, a token, a session cookie, or the body of an attempt submission.
- **Alerts** — API 5xx rate; `/health/ready` failing; any queue depth growing monotonically
  for 15 minutes; **`search_outbox` above 1,000 rows or any row with `attempts >= 5`**;
  **search in degraded mode for more than 5 minutes**; disk above 80%; certificate render
  failures; Postgres connection saturation.

The two search alerts matter more than they look. A silently failing drain does not break
any page — it just quietly stops new content from being findable, and nobody notices until
a teacher asks why their post does not come up.

## Runbook

| Symptom                         | First move                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| ------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| API 502 through Caddy           | `docker compose ps`; `docker compose logs api --tail=200`. Usually OOM — check `mem_limit`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| Jobs queued, nothing processing | Worker container down, or Redis at `maxmemory`. Check `redis-cli info memory`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| Images upload but never appear  | `media.process` failures — sharp rejecting a file that is not really an image. Check `media_assets.failure_reason`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| Video player blank              | CSP `frame-src` missing `youtube-nocookie.com`, or the URL parser stored a `youtube.com` origin.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| Points look wrong               | Do not patch `user_stats`. Run `scoring.rebuild` — it recomputes from `point_events`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| Search slow                     | Check `meilisearch` container memory and host page cache first. If it is in degraded mode the response carries `"degraded": true` — that is the fallback, not slowness.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| Search results stale or missing | `SELECT count(*) FROM search_outbox` — sustained depth means the drain is failing. Check `search.drain` job errors and `search_outbox.last_error`. Run `search.reindex` to self-heal.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| Search returns 500              | The circuit breaker should have degraded instead. That is a bug — the fallback adapter is not wired.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| Certificate PDF missing         | Check the `certificate.render` queue for failures; the row exists before the PDF does, by design. If failures hit 5, the certificate is poison-protected (excluded permanently from the 15-minute sweep). Detect via `grep certificate_render_sweep_poisoned_skipped worker.log` and `grep certificate_render_sweep_reconcile_poisoned_skipped worker.log`. **Most likely mass cause:** stale system-default template layout (deploy before `db:seed` ran — see the re-seed note above). **After fixing the root cause:** `UPDATE certificates SET render_failure_count = 0 WHERE render_failure_count >= 5 AND pdf_media_id IS NULL;` and `DELETE FROM certificate_issuance_failures;` — the next sweep tick picks them up. |
| Disk filling                    | MinIO originals bucket. Originals older than 90 days with `ready` variants can be pruned.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |

After deploying `phase-6/t8-render-worker`, run `pnpm --filter backend db:seed` once — the
Phase 4 stub `certificate_templates` system-default layout predates the render worker's
layout schema and is unparseable by it; the seed upgrades the row in place.
