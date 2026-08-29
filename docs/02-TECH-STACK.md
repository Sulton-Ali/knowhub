# 02 — Tech Stack

All versions below were verified against the npm registry and Docker Hub on
**2026-08-04**. Where a package is pre-1.0 or fast-moving (Drizzle, Expo SDK point
releases, Spartan), pin the exact version in `package.json` rather than a caret range.

**Rule for agents:** never bump a pinned version because training data suggests a newer
one exists. Check the registry, check the peer dependencies, then propose the bump in a
PR of its own.

## Local prerequisites

| Tool             | Version              | Notes                                                              |
| ---------------- | -------------------- | ------------------------------------------------------------------ |
| Node.js          | 24.19.0 (Active LTS) | Node 26 is Current but does not go LTS until Oct 2026. Stay on 24. |
| pnpm             | 10.20.x              | **The package manager. Never npm, never yarn.**                    |
| Docker + Compose | 29.x                 | Runs the whole local stack.                                        |
| Angular CLI      | 22.1.x               | `pnpm dlx @angular/cli@22` — do not install globally.              |

## Tooling (repo root)

Pinned exact versions in the root `package.json` (verified against the npm registry on
**2026-08-04**). Shared TypeScript base is `tsconfig.base.json`; ESLint is flat-config
`eslint.config.mjs`; Prettier is `.prettierrc.json`.

| Tool                              | Version | Notes                                                              |
| --------------------------------- | ------- | ------------------------------------------------------------------ |
| TypeScript                        | 6.0.3   | Whole monorepo. **Not 7** — see § Language above.                  |
| Prettier                          | 3.9.6   | `pnpm format` / `pnpm format:check`                                |
| ESLint                            | 10.8.0  | Flat config                                                        |
| `@eslint/js`                      | 10.0.1  | Recommended base rules                                             |
| `typescript-eslint`               | 8.66.0  | Peer: `typescript >=4.8.4 <6.1.0`, `eslint ^8.57 \|\| ^9 \|\| ^10` |
| `globals`                         | 17.9.0  | Node globals for ESLint                                            |
| `eslint-config-prettier`          | 10.1.8  | Disables ESLint rules that fight Prettier                          |
| husky                             | 9.1.7   | Installs local git hooks via `prepare`                             |
| `@commitlint/cli`                 | 21.2.1  | `commit-msg` hook rejects non-Conventional Commits                 |
| `@commitlint/config-conventional` | 21.2.0  | Conventional Commits ruleset; scope = module name                  |

## Language: TypeScript 6.0.x everywhere

TypeScript **7.0.2** (the Go-native compiler) is the current `latest` tag, and it is
**not an option here**: `@angular/compiler-cli@22.1.0` declares
`"typescript": ">=6.0 <6.1"`. Angular 22 will not compile against TS 7 at all.

Rather than run two compiler major versions across one monorepo — which breaks shared
types in `packages/` — the whole workspace stays on **TypeScript 6.0.x**, strict mode,
`noUncheckedIndexedAccess` on. Revisit when Angular ships TS 7 support (expected with
Angular 23); NestJS's decorator-heavy code is the other reason to wait, since tsgo has
had reported perf regressions there.

## Backend

| Concern               | Choice                              | Version                        | Rationale                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| --------------------- | ----------------------------------- | ------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Runtime               | Node.js                             | 24.19.0 LTS                    | Native `fetch`, stable ESM, `node:test` available, security support through 2027.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| Framework             | NestJS                              | 11.1.28                        | Module + DI structure keeps ten domains (auth, users, content, tests, attempts, scoring, certificates, library, moderation, media) from collapsing into one Express file. Its rigid conventions are also _why agents write it reliably_ — there is one obvious place for everything, so generated code converges instead of drifting.                                                                                                                                                                                                                                            |
| ORM                   | Drizzle ORM                         | 0.45.2 (+ drizzle-kit 0.31.10) | SQL-first and fully typed. Critical here: the scoring and leaderboard queries are genuinely SQL-shaped (window functions, lateral joins) and Drizzle lets them stay SQL instead of being fought through an abstraction. 1.0 is in beta — do not adopt.                                                                                                                                                                                                                                                                                                                           |
| Postgres client       | `pg`                                | 8.22.0                         | Node driver for Drizzle (`drizzle-orm/node-postgres`) and Nest `DbModule`. Pinned exact; `@types/pg` 8.20.3 in devDependencies.                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| Database              | PostgreSQL                          | 18.4                           | System of record. Extensions used: `pg_trgm`, `unaccent`, `citext`, `pgcrypto`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| Search                | Meilisearch                         | v1.52.0                        | See § Search below and ADR-002.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| Cache / queue backend | Redis                               | 8.10.0                         | Session lookups, rate-limit counters, leaderboard caching, BullMQ backend.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                       |
| Client for Redis      | ioredis                             | 6.0.0                          | BullMQ's required client.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| Job queue             | BullMQ (+ `@nestjs/bullmq`)         | 6.0.6 / 11.0.4                 | Email sending, image derivative generation, certificate PDF rendering, **Meilisearch outbox draining and reindexing**, leaderboard recomputation, digest fan-out. All must retry independently of the HTTP request that triggered them.                                                                                                                                                                                                                                                                                                                                          |
| Auth                  | better-auth                         | 1.6.25                         | Email+password with verification, password reset, refresh-token rotation with reuse detection, Google/Apple OAuth, and 2FA as a plugin. These are the parts you must not hand-roll. See ADR-003.                                                                                                                                                                                                                                                                                                                                                                                 |
| Password hashing      | argon2                              | 0.45.1                         | Argon2id. Used where better-auth delegates hashing.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| Validation            | Zod                                 | 4.4.3                          | One schema per DTO, shared with the frontends via `packages/contracts`. Zod 4 has native `z.toJSONSchema()` — feeds the OpenAPI document directly.                                                                                                                                                                                                                                                                                                                                                                                                                               |
| API docs              | `@nestjs/swagger`                   | 11.4.6                         | OpenAPI 3.1 served at `/docs`; the generated client in `packages/api-client` is built from it.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| Config                | `@nestjs/config`                    | 4.0.4                          | Env parsed and validated by a Zod schema **at boot** — the process refuses to start on a missing or malformed variable rather than failing at 3am on first use.                                                                                                                                                                                                                                                                                                                                                                                                                  |
| Rate limiting         | `@nestjs/throttler`                 | 6.5.0                          | Redis-backed. Strict buckets on auth, attempt-submit and search.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| Security headers      | helmet                              | 8.3.0                          | Plus a CSP tight enough to still allow the YouTube/Vimeo iframe origins — see `07-DEVOPS.md`.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| Health checks         | `@nestjs/terminus`                  | 11.1.1                         | `/health/live` and `/health/ready`; readiness checks Postgres, Redis, MinIO and Meilisearch. A failing Meilisearch check degrades search rather than failing readiness — see ADR-002.                                                                                                                                                                                                                                                                                                                                                                                            |
| Logging               | pino + nestjs-pino                  | 10.3.1 / 4.6.1                 | Structured JSON logs with a request-id, shipped to Loki.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| Email                 | Resend + React Email                | 6.18.1 / 6.9.1                 | 3,000/month free. Templates are React components rendered to HTML, **one per locale** — see `03-ARCHITECTURE.md` § Email.                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| Object storage client | `minio`                             | 8.0.7                          | Talks to the MinIO server over the S3 API. `@aws-sdk/client-s3` is the documented swap if you ever move to R2/S3 — the storage port is an interface for exactly that reason.                                                                                                                                                                                                                                                                                                                                                                                                     |
| Image processing      | sharp                               | 0.35.3                         | Resize + AVIF/WebP derivatives + strip EXIF (EXIF stripping is a privacy requirement, not an optimisation). Runs in the worker, never in the request path.                                                                                                                                                                                                                                                                                                                                                                                                                       |
| Blur hashing          | blurhash                            | 2.0.5                          | Encodes image placeholders in the worker, decodes in the browser — backend and web share one dependency.                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| PDF generation        | pdf-lib + @pdf-lib/fontkit + qrcode | 1.17.1 / 1.1.1 / 1.5.4         | Certificates are a fixed layout with six dynamic text fields and a QR code. pdf-lib draws that in a few MB of RAM. **Deliberately not Puppeteer** — a headless Chromium costs 300 MB+ resident and turns the worker into the biggest thing on the VPS. `@pdf-lib/fontkit` is required for ANY non-Latin glyph: pdf-lib's own bundled `StandardFonts` are Latin-only and cannot render a Cyrillic holder name (uz/ru), so the render worker embeds a vendored Noto Sans (Regular + Bold) TTF through fontkit instead — never a standard font for a name/title field (Phase 6 T8). |
| Bulk import           | exceljs                             | 4.4.0                          | CSV/XLSX question import. Chosen over SheetJS (`xlsx`), which left the public npm registry and has a rougher CVE history.                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| Telemetry             | `@opentelemetry/sdk-node`           | 0.221.0                        | Traces + metrics to the OTel collector.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                          |
| Testing               | Vitest + Testcontainers             | 4.1.10 / 12.0.4                | Vitest for unit; Testcontainers boots real Postgres 18.4, Redis **and Meilisearch** for integration tests. The scoring, outbox-sync and attempt-timer logic is not meaningfully testable against mocks.                                                                                                                                                                                                                                                                                                                                                                          |

### Search: Meilisearch

| Concern       | Choice             | Version | Rationale                                                                         |
| ------------- | ------------------ | ------- | --------------------------------------------------------------------------------- |
| Search engine | Meilisearch        | v1.52.0 | Typo tolerance, prefix-as-you-type, and multilingual tokenisation out of the box. |
| Client        | `meilisearch` (JS) | 0.60.0  | Official SDK; used by the api for queries and by the worker for indexing.         |

The deciding factor is **Uzbek**. PostgreSQL has no Uzbek dictionary — its `simple`
configuration does no stemming at all, so `kitoblar` would never match `kitob`, and
trigram similarity is a patch over that, not a fix. Meilisearch's typo tolerance and
prefix matching handle Uzbek far better without a language-specific dictionary, and it
tokenises Latin and Cyrillic scripts in the same index — which matters when a single
platform carries all three languages.

Everything else it brings is a bonus: sub-50 ms queries, faceted filtering by category
and tag, and `multiSearch` across content and library in one round trip.

**The cost is real and is paid in `03-ARCHITECTURE.md` ADR-002:** a second datastore to
run, back up and keep consistent with Postgres. That consistency problem is solved with a
transactional outbox plus a nightly reindex, not with best-effort writes — see
`03-ARCHITECTURE.md` § Search and `04-DATA-MODEL.md` § 11.

Postgres keeps `pg_trgm` and a `title_norm` column, but **only** as a degraded-mode
fallback for when Meilisearch is unavailable. It reads live table data, so it can never
be stale, and it is not a parallel search system to maintain. There are **no `tsvector`
columns and no GIN full-text indexes** — they would be write cost for nothing.

## Web — two Angular 22 applications

Both apps are Angular **22.1.0**, standalone components, signals, zoneless change
detection, and the new control-flow syntax (`@if` / `@for`). No NgModules in new code.

| Concern   | Client app (`web/`)                                                                                                                                   | Admin app (`admin/`)                                                                                                                                                        |
| --------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Rendering | **SSR** via `@angular/ssr` 22.1.2                                                                                                                     | SPA only                                                                                                                                                                    |
| Why       | Public posts, library items and teacher profiles must be indexable and must render fast on 3G. Client-rendered content pages would forfeit both.      | Nothing behind an admin login needs SEO or a first-paint budget. SSR would be pure cost.                                                                                    |
| UI layer  | Tailwind CSS 4.3.3 + `@angular/cdk` 22.1.0                                                                                                            | Angular Material 22.1.0 + Tailwind for layout                                                                                                                               |
| Why       | Full visual freedom for a consumer-facing brand; the CDK supplies the hard parts (overlay, focus trap, a11y, virtual scroll) without imposing a look. | An admin panel is tables, sorting, pagination, filters and forms — exactly what Material already solves, first-party and accessible. Writing that by hand is wasted effort. |

Shared across both:

| Concern       | Choice                       | Version         | Rationale                                                                                                                                                                                                                                                                                                                                                                          |
| ------------- | ---------------------------- | --------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| i18n          | Transloco                    | 8.4.0           | **Runtime** language switching from JSON files. Angular's built-in `@angular/localize` is compile-time and would mean 3 locales × 2 apps = 6 separate Netlify builds and 6 deploy URLs. Transloco means one build and an instant in-app switch.                                                                                                                                    |
| Server state  | TanStack Query (Angular)     | 5.101.4         | Caching, background refetch, optimistic updates. Same mental model as the mobile app. Note: the Angular adapter is still published under `@tanstack/angular-query-experimental` — the name is scary, the API is stable, pin it.                                                                                                                                                    |
| Rich text     | TipTap                       | 3.29.2          | Framework-agnostic ProseMirror core, driven from an Angular component. Content is stored as **ProseMirror JSON** (the source of truth) plus a **server-sanitised HTML** rendering for fast reads. Never trust client-supplied HTML — see ADR-005. Version 3.29.2 covers the `@tiptap/*` package set: `@tiptap/core`, `@tiptap/pm` and `@tiptap/starter-kit` all publish at 3.29.2. |
| Forms         | Angular typed reactive forms | 22.1.0          | Zod schemas from `packages/contracts` validate at the boundary; reactive forms handle UI state.                                                                                                                                                                                                                                                                                    |
| Contracts SSR | Zod (direct on `web/`)       | 4.4.3           | Same pin as `packages/contracts`. Declared on `web/` so Vite SSR can resolve Zod when loading contracts (Phase 2). Do not bump without owner approval.                                                                                                                                                                                                                             |
| Testing       | Vitest + Playwright          | 4.1.10 / 1.62.1 | Angular 22's Vitest builder for unit; Playwright for the two e2e flows that matter (take a test end-to-end; publish through the moderation queue).                                                                                                                                                                                                                                 |

**Rejected:** PrimeNG 22 (good, but mixing it with Material in one repo means two theming
systems) and Spartan UI 1.3.0 (right idea — shadcn for Angular — but too young for a
project where agents rely on training-data density to write correct code).

## Mobile — Expo, students only

| Concern      | Choice                  | Version                        | Rationale                                                                                                                                         |
| ------------ | ----------------------- | ------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| Framework    | Expo SDK                | 57.0.9 (RN 0.86.2, React 19.2) | Managed workflow; EAS Build removes local Android/iOS toolchain setup entirely.                                                                   |
| Routing      | Expo Router             | 57.0.9                         | File-based, matches the web mental model.                                                                                                         |
| Styling      | NativeWind              | 4.2.6                          | The same Tailwind tokens as the web client — one design vocabulary, two platforms. v5 is in preview; do not adopt.                                |
| Server state | TanStack Query          | 5.101.4                        | Shared query-key conventions with web. Its persisted cache is also the mechanism behind offline reading (Phase 8).                                |
| i18n         | i18next + react-i18next | 26.3.6 / 17.0.11               | With `expo-localization` for device-locale detection. Same JSON translation files as Transloco consumes — one source of truth in `packages/i18n`. |
| Auth         | better-auth Expo client | matches server                 | Tokens in `expo-secure-store`, never `AsyncStorage`.                                                                                              |
| Push         | `expo-notifications`    | matches SDK                    | Phase 8.                                                                                                                                          |

## Shared packages (`packages/`)

| Package      | Contents                                                                                  | Consumed by                 |
| ------------ | ----------------------------------------------------------------------------------------- | --------------------------- |
| `contracts`  | Zod schemas + inferred TS types for every request/response body, plus the error-code enum | backend, web, admin, mobile |
| `i18n`       | The uz/ru/en translation JSON files                                                       | web, admin, mobile          |
| `api-client` | Typed fetch client generated from the OpenAPI document                                    | web, admin, mobile          |

This is the payoff for choosing NestJS over Go: one language means the API contract is
_enforced by the compiler_ in all four apps, not maintained by hand in four places.

## Infrastructure

| Concern             | Choice                                       | Version                                                                                                                                                         |
| ------------------- | -------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Reverse proxy / TLS | Caddy                                        | 2.11.4-alpine — automatic Let's Encrypt, no certbot cron                                                                                                        |
| Container base      | `node:24.19.0-alpine`                        | multi-stage builds                                                                                                                                              |
| Object storage      | MinIO                                        | `minio/minio:RELEASE.2025-09-07T16-13-09Z` (S3 API); `minio/mc:RELEASE.2025-08-13T08-35-41Z` for bucket init                                                    |
| Local mail catcher  | Mailpit                                      | `axllent/mailpit:v1.30.6`                                                                                                                                       |
| Web hosting         | Netlify                                      | both Angular apps; `@netlify/angular-runtime` 4.0.0 for client SSR                                                                                              |
| Backend hosting     | Your VPS (8 GB)                              | Docker Compose                                                                                                                                                  |
| CI/CD               | GitHub Actions                               | lint → typecheck → test → build → deploy over SSH                                                                                                               |
| Mobile builds       | EAS Build                                    |                                                                                                                                                                 |
| Observability       | OTel Collector → Prometheus + Grafana + Loki | `otel/opentelemetry-collector-contrib:0.157.0` · `prom/prometheus:v3.13.2` · `grafana/loki:3.7.4` · `grafana/grafana:13.0.5` — memory budgets in `07-DEVOPS.md` |

Compose also pins `postgres:18.4-alpine`, `redis:8.10-alpine`, and `getmeili/meilisearch:v1.52.0`. **No `:latest` tags** anywhere under `infra/`.

**MinIO operational note:** recent community releases have de-emphasised the built-in
web console. Manage buckets and policies with the `mc` CLI (scripted in
`infra/minio/init.sh`), and do not build any operational procedure that assumes a
browser UI is present. Verify against current MinIO docs before relying on console
behaviour.

## Why this stack holds together

The load here is **read-heavy public content plus a small number of correctness-critical
writes**. Almost every request is "list published posts in Uzbek, page 3" — cheap, cacheable,
and fine on one Postgres instance. But a handful of operations must be exactly right:
a test attempt's timer, its answer secrecy, its score, and the certificate that results.

So the stack spends its complexity budget in exactly two places. First, the attempt path:
server-authoritative timing, repository-level answer secrecy, an append-only point ledger.
Second, **search** — because a trilingual platform whose Uzbek search does not work is a
platform that does not work for most of its users. That is why Meilisearch is here despite
being the one thing that breaks the "Postgres holds everything" simplicity, and why its
consistency is bought properly with a transactional outbox rather than hoped for.

Everything else is kept boring. Postgres is the single system of record — Meilisearch is a
derived index that can be dropped and rebuilt at any time, never a source of truth. BullMQ
absorbs everything slow and retryable so the request path stays short. TypeScript end to end
means the API contract is compiler-checked across four applications, which matters far more
than usual here, because the code is written by agents that will otherwise happily invent a
field name.

What we deliberately did **not** buy: Kubernetes, a vector database, a video pipeline, a
payment provider, and an LLM. Each was considered and each was cut, with the upgrade path
documented. On an 8 GB VPS run by one person directing agents, the scarce resource is
attention, not CPU — so the one service we did add has to earn its place, and Uzbek search
is what earns it.
