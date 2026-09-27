# AGENTS.md

Source of truth for how AI assistants operate in this repo. Tool-specific files
(`CLAUDE.md`) point back here — if they conflict, **this file wins**.

## What this is

KnowHub is an open teaching platform: teachers publish posts, videos, photo materials and
curated library links; students take tests, earn points and badges, and receive verifiable
certificates. Trilingual (uz/ru/en), two Angular apps (public + admin), a student mobile
app, NestJS backend, PostgreSQL as the system of record, Meilisearch as a derived search
index.

## Operating mode — READ THIS FIRST

**This project is AI-native. You write the code.**

That is the opposite of the owner's other repos (PayFlow, GridPulse, Askly), where the
AI is a mentor and the owner writes everything. Do not carry those habits here. Here the
owner architects, decomposes, reviews and accepts; you implement.

But "you write the code" is not "you decide the product." The constraints below are what
make delegation safe:

- **The docs are the specification.** `docs/` is normative. Code that disagrees with it
  is a bug in the code — unless the owner rules the doc wrong, in which case fix the doc
  first, in its own commit.
- **Stay inside your task's file scope.** If a task names the files you may touch, that
  is the boundary. Needing something outside it means the decomposition was wrong: stop
  and say so. Do not go exploring and do not "also fix" adjacent things.
- **Ask, don't guess.** An ambiguity in a spec goes back to the owner. A guess that turns
  out right is still a process failure. See § Escalate to the owner.
- **One task, one PR, one concern.** An unrelated improvement in the same PR gets the
  whole PR sent back, however good the improvement is.
- **Tests ship with the code**, in the same PR, written by whoever wrote the code.
- **Never tick a roadmap box.** Only the `/phase-done` skill does that, after verifying
  the phase's Done-when bar.
- **Reviewers report; they never fix.** If you are reviewing, produce findings. Editing
  what you are reviewing destroys the gate.
- **No agent merges its own work.** Agents do merge — the owner delegated that. But the
  session that wrote the code is never the session that merges it. The gate is the
  separation, not the human.

**Plain English with the owner.** Keep replies at CEFR B1/B2: short sentences, common
words, explain jargon the first time it appears. Docs, code and comments stay in normal
technical English.

## Karpathy guidelines (compact)

Behavioral defaults derived from [Andrej Karpathy's observations on LLM coding
pitfalls](https://x.com/karpathy/status/2015883857489522876). Bias: caution over speed;
for trivial tasks, use judgment. These reinforce the operating mode above — they do not
override `docs/` or the hard rules below.

1. **Think before coding.** State assumptions; if unsure, ask. Surface multiple
   interpretations and tradeoffs — do not pick silently. Name confusion and stop.
2. **Simplicity first.** Minimum code that solves the ask. No speculative features,
   single-use abstractions, or unrequested flexibility. If it could be a third of the
   size, rewrite it.
3. **Surgical changes.** Touch only what the task requires. Match existing style. Do not
   "improve" adjacent code. Clean up only orphans _your_ change created; mention other
   dead code, do not delete it.
4. **Goal-driven execution.** Turn the ask into a checkable outcome (tests, commands,
   Done-when behaviour). Plan multi-step work as step → verify. Loop until the check
   passes — weak goals ("make it work") are not done.

## Docs map

| Doc                       | Contents                                                                                         | Read it before...                                          |
| ------------------------- | ------------------------------------------------------------------------------------------------ | ---------------------------------------------------------- |
| `docs/01-OVERVIEW.md`     | Pitch, personas, user stories, definition of done                                                | Touching product scope or feature intent                   |
| `docs/02-TECH-STACK.md`   | Pinned versions and rationale                                                                    | Adding, bumping or importing any dependency                |
| `docs/03-ARCHITECTURE.md` | Module map, key flows, **ADR-001…009**                                                           | Designing anything cross-cutting                           |
| `docs/04-DATA-MODEL.md`   | Full schema, indexes, agent rules                                                                | Any DB or migration work                                   |
| `docs/05-API.md`          | REST contract, errors, pagination, auth                                                          | Adding or changing an endpoint                             |
| `docs/06-ROADMAP.md`      | **Living state** — the first phase with unchecked boxes is the current phase                     | Anything at all                                            |
| `docs/07-DEVOPS.md`       | Local stack, the `pnpm verify` gate, **branch/PR protocol**, CI/CD, Caddy, CSP, backups, runbook | Infra or security work, and **before creating any branch** |
| `docs/08-AI-WORKFLOW.md`  | The agent fleet, the loop, context discipline, failure modes                                     | Orchestrating or dispatching other agents                  |

## Stack (condensed)

`docs/02-TECH-STACK.md` is the authority — this is a quick-reference, not a substitute.
Versions verified 2026-08-04.

| Layer    | Choice                                                                                            |
| -------- | ------------------------------------------------------------------------------------------------- |
| Backend  | Node 24.19 LTS · NestJS 11.1.28 · TypeScript 6.0.x strict · Drizzle 0.45.2 · Zod 4.4.3            |
| Database | PostgreSQL 18.4 — `pg_trgm`, `unaccent`, `citext`, `pgcrypto`. **System of record. No pgvector.** |
| Search   | Meilisearch v1.52 + `meilisearch` 0.60 — **derived index, never a source of truth** (ADR-002)     |
| Jobs     | BullMQ 6.0.6 + Redis 8.10                                                                         |
| Auth     | better-auth 1.6.25 — owns `auth_*` tables (ADR-003)                                               |
| Storage  | MinIO (S3 API) · sharp 0.35.3 for derivatives                                                     |
| Email    | Resend 6.18.1 + React Email                                                                       |
| Web      | Angular 22.1.0 — `web/` **SSR** (Tailwind 4.3 + CDK), `admin/` **SPA** (Angular Material 22)      |
| i18n     | Transloco 8.4 (web) · i18next 26.3 (mobile) · shared JSON in `packages/i18n`                      |
| Mobile   | Expo SDK 57.0.9 (RN 0.86.3), NativeWind 4.2 — **students only**                                   |
| Hosting  | Netlify (both Angular apps) · Docker Compose on an 8 GB VPS · Caddy 2.11                          |

**TypeScript is 6.0.x, not 7.** `@angular/compiler-cli@22.1.0` requires
`typescript >=6.0 <6.1`. TS 7 will not compile the Angular apps. Do not "upgrade" it.

## Conventions

- **pnpm is the package manager — never npm, never yarn.**
- Monorepo: `backend/`, `web/`, `admin/`, `mobile/`, `packages/`, `infra/`, `docs/`.
- TypeScript strict everywhere, plus `noUncheckedIndexedAccess`.
- Angular 22: standalone components, signals, zoneless, `@if`/`@for`. **No NgModules in
  new code.**
- Conventional commits. Scope = module name (`feat(attempts): …`). Subject is
  informative but short; body at most a couple of lines when needed. **Never** add
  `Co-authored-by`, `Made-with`, or any agent/tool attribution trailer to
  commits or merges — the `commit-msg` hook rejects the known ones.
- Database: `snake_case`. TypeScript: `camelCase`. Drizzle handles the mapping.
- Request/response shapes live in `packages/contracts` as Zod schemas **first**;
  controllers import them and never declare their own.
- API errors return a machine-readable `code`. **Never a human sentence for display** —
  clients translate codes (`docs/03-ARCHITECTURE.md` § i18n).
- Tests: Vitest (unit), Testcontainers against real Postgres + Redis + Meilisearch
  (integration), Playwright (e2e).

## Hard rules — violating these fails review

1. **Never modify `auth_user`, `auth_session`, `auth_account`, `auth_verification`.**
   better-auth owns them (ADR-003). KnowHub profile data goes in `user_profiles`.
2. **Never write a migration by hand.** Edit `backend/src/db/schema/*.ts`, run
   `pnpm drizzle-kit generate`, review the generated SQL. **Exception (owner-approved
   2026-08-08):** a data-only backfill that a schema diff cannot express — no DDL, just
   moving/copying existing row values — may use `drizzle-kit generate --custom` instead.
   Schema DDL (`CREATE`/`ALTER`/`DROP` on a table, column or constraint) is never
   hand-written and never goes through `--custom`; it always comes from a plain
   `drizzle-kit generate` diff against the schema files.
3. **Never select `question_options.is_correct`, `short_answer_keys.*`,
   `question_translations.explanation`, `attempt_question_options.is_correct` or
   `attempt_question_answer_keys.answer_norm`/`.answer_text` in anything serving an
   in-progress attempt.** The `attempt_*` names read as attempt-scoped and therefore safe
   — they are not; they hold the same graded secrets, frozen. Use the dedicated
   repository read methods (ADR-007).
4. **Never trust client time.** `deadline_at` is computed and stored server-side at
   attempt start and re-checked on every write.
5. **Never accept HTML from a client.** Rich text arrives as ProseMirror JSON, is
   validated against a node/mark allow-list, and is rendered to HTML server-side. A
   disallowed node is a `400` — **do not sanitise and accept** (ADR-005).
6. **Never `UPDATE user_stats.total_points`.** Insert a `point_events` row; the stats job
   follows. Points are an append-only ledger.
7. **Never store a computed percentage as truth** (path progress, pass rate). Compute it,
   or cache it in a table clearly marked rebuildable.
8. **Never call Meilisearch from a request path.** Writes that should become searchable
   insert a `search_outbox` row **in the same transaction as the data change**; the worker
   indexes it. Search returns IDs — hydrate from Postgres and re-check visibility before
   responding (ADR-002).
9. **Never add a dependency or bump a pinned version** without owner approval, and never
   from memory — check the registry.
10. **Never expose `/metrics` publicly**, and never log passwords, tokens, cookies or
    attempt bodies.
11. **Never introduce an LLM call into the product.** Product AI is Phase 9 and
    explicitly out of MVP scope (ADR-009).

## Escalate to the owner

Stop and ask rather than deciding, for:

- Anything in `docs/01-OVERVIEW.md` § Non-goals
- New dependencies or version bumps
- New or reversed ADRs
- Non-additive schema changes; anything destructive
- Auth, authorization, rate limits, CSP, CORS
- Anything touching answer secrecy or attempt timing
- Anything that costs money or reaches a real user

## Workflow

Development is roadmap-phase-driven (`docs/06-ROADMAP.md`). **The first phase with
unchecked boxes is the current phase.** Work outside it needs owner approval.

A phase closes only when its **Done when** bar holds end to end — not when its tasks are
individually checked. Boxes are ticked exclusively by `/phase-done`.

Correctness-critical modules — `assessment`, `attempts`, `scoring`, `certificates`, and
ADR-005 rich-text allow-list / HTML render — require a second reviewer on a different
model.

**Harness models — `08-AI-WORKFLOW.md` § The fleet.** The fleet is Claude-only
(2026-08-28; Cursor/Grok/Composer dropped). The interactive session IS the orchestrator,
on **Fable 5.1** — the brain of the system. It reasons, decomposes, spawns subagents with
only the context they need, and tracks the roadmap. **It does not execute**: any work
product — code, docs, tests, gates, merges — is delegated to the proper agent. Role
defaults: reads, searches and mechanical edits → **Haiku**; implementation, db work and
delegated merges → **Sonnet**; review → **Opus** (ordinary branches), **Opus + Sonnet**
on different sessions for correctness-critical ones.

**Branch and merge mechanics — `07-DEVOPS.md` § Branch and PR protocol** (including
worktrees, early merge cadence, and review caps). Read it before creating a branch.
Operating constraints for parallel agents: `08-AI-WORKFLOW.md` § Operating constraints.

**The gate is `pnpm verify`** (format → lint → typecheck → test → guards), run locally
before every merge. It stays the gate: never treat a green remote run as a substitute for
it, and never merge on a gate you did not run yourself.

Both GitHub workflows still run: `ci.yml` on every PR and every push to `main`;
`deploy-api.yml` on a push to `main` touching `backend/**`, `packages/**`, `infra/**` or
itself.

**Owner ruling 2026-09-03: there is no production environment yet.** The owner will
create it after their full test of Phase 7.5. Until then a `deploy-api.yml` run fails at
the VPS step and reaches no real user — that failure is expected and harmless, so pushes
to `main` are currently a sync, done at the owner's direction.

**Once production exists, the old rule returns in full force:** a push is a production
deploy that runs migrations against the live database, and it is an owner decision
(§ Escalate). Two known blockers must be resolved before prod is created:
`infra/docker-compose.prod.yml` is referenced by the workflow but missing from the repo,
and the prod database needs the `citext` extension before migration 0017.

## Commands

Workspace packages on `main`: `backend/`, `web/`, `admin/`, `packages/contracts`,
`packages/i18n` (plus `infra/` and `docs/`). `mobile/` (Expo 57 student app) joined the workspace in Phase 8; its Jest suite runs in the gate.

```bash
pnpm verify                          # THE GATE: format:check → lint → typecheck → test → guards
pnpm dev:infra                       # docker compose up -d (from repo root)
pnpm dev:infra:down
cp infra/.env.example infra/.env     # once per machine; never commit .env
pnpm --filter backend db:migrate
pnpm --filter backend db:seed
pnpm --filter backend dev            # API on :3000
pnpm --filter backend dev:worker     # BullMQ: email + media.process (needed for covers)
pnpm --filter web dev                # public SSR app (default :4200)
pnpm --filter admin dev              # admin SPA — use a free port if 4200 is taken
# Mailpit UI: http://localhost:8025 — see docs/07-DEVOPS.md § Local development
pnpm lint
pnpm typecheck
pnpm test
```

Current roadmap phase: **Phase 8 — Mobile app & launch** is current as of 2026-09-16. Every account-free mobile task is merged and gated (main 4b003c1): email auth with bearer sessions, browse/read, library/search, profile/badges/certificates/leaderboard, take-a-test. Remaining: OAuth (blocked on Google/Apple secrets), deep links + EAS (blocked on Expo/Apple/Google accounts), launch operations L1–L8 (deferred 2026-09-15; owner ruling 2026-09-27: deploy tasks wait for end of MVP). `main` was pushed to origin on 2026-09-27 (a4b97b5); pushes stay owner-directed. Next: account-free backlog fixes (backend sign-up dateOfBirth validation, test-fixture dev-DB guard) and then SEO.

A phase's boxes stay unchecked until `/phase-done` runs, so mid-phase the roadmap
understates how far the work has got. **`git log --oneline` is the truth about what has
merged**; the roadmap is the truth about what has been verified.

## MCP

- **context7** — current library docs. This stack is at the current edge (Angular 22,
  NestJS 11.1, Expo 57, better-auth 1.6, Drizzle 0.45) and training data lags. Verify API
  surfaces against context7 before asserting how something works, and especially before
  "fixing" code that merely looks unfamiliar.
- **postgres** — `@modelcontextprotocol/server-postgres@0.6.2` in `.mcp.json`, pointed at
  the local Compose database (`infra/.env.example` credentials). Requires `pnpm
dev:infra` so Postgres is up. Read-only inspection for agents; schema changes still go
  through Drizzle generate.
