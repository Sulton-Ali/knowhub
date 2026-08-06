# 🎓 KnowHub

An open teaching platform where anyone with knowledge worth sharing — teachers,
professors, mentors, practitioners — publishes it and proves that people actually
learned it.

Students read posts, watch video, browse a curated library of books, articles, laws and
norms, then take **tests**, earn **points and a rating**, unlock **badges**, and receive
**verifiable certificates**. Trilingual (Uzbek / Russian / English), with a public web
app, an admin panel, and a student mobile app.

**Node 24 · NestJS 11.1 · Angular 22 (×2) · Expo SDK 57 · PostgreSQL 18 · Meilisearch · Redis · MinIO · Netlify + VPS**

---

## The distinction: this one is AI-native

The other three projects in this portfolio (PayFlow, GridPulse, Askly) were built with AI
as a **mentor** — the owner wrote every line by hand to build the skill.

KnowHub inverts that on purpose. The owner writes **zero production code**. Architecture,
decomposition, review and acceptance are human; every line of implementation comes from
directed agents — an orchestrator that decomposes and dispatches, implementers scoped to
named files, reviewers that report but never fix, and cheap agents for bulk mechanical
work.

That process is a deliverable, not a footnote. It is specified in
[`docs/08-AI-WORKFLOW.md`](./docs/08-AI-WORKFLOW.md), enforced by
[`AGENTS.md`](./AGENTS.md), and measured — including the numbers that look bad.

The portfolio question this answers is not "can this person code?" — the other three
answer that. It is **"can this person direct an agent fleet to ship a real multi-app
product?"**

## Docs — read these before any code

| Doc                                               | Contents                                            |
| ------------------------------------------------- | --------------------------------------------------- |
| [`01-OVERVIEW.md`](./docs/01-OVERVIEW.md)         | Pitch, personas, user stories, definition of done   |
| [`02-TECH-STACK.md`](./docs/02-TECH-STACK.md)     | Pinned versions (verified 2026-08-04) and rationale |
| [`03-ARCHITECTURE.md`](./docs/03-ARCHITECTURE.md) | Module map, key flows, ADR-001…009                  |
| [`04-DATA-MODEL.md`](./docs/04-DATA-MODEL.md)     | Full schema, indexes, the traps                     |
| [`05-API.md`](./docs/05-API.md)                   | REST contract, error codes, pagination, auth        |
| [`06-ROADMAP.md`](./docs/06-ROADMAP.md)           | **Living state** — phased plan with Done-when bars  |
| [`07-DEVOPS.md`](./docs/07-DEVOPS.md)             | Local stack, CI/CD, Caddy, CSP, backups, runbook    |
| [`08-AI-WORKFLOW.md`](./docs/08-AI-WORKFLOW.md)   | The agent fleet, the loop, failure modes            |

## Architecture at a glance

```
Netlify                         VPS (8 GB, Docker Compose)
├── web/    Angular 22 SSR      ├── Caddy — TLS, reverse proxy
└── admin/  Angular 22 SPA      ├── api    — NestJS, HTTP only
                                ├── worker — BullMQ: PDFs, images, email
EAS Build                       ├── PostgreSQL 18 — system of record
└── mobile/ Expo 57 (students)  ├── Meilisearch — derived search index
                                ├── Redis 8 — cache, queues, rate limits
                                └── MinIO — images, certificate PDFs
```

Deliberately **not** used: Kubernetes, a vector database, a video pipeline, a payment
provider, and an LLM. Each was considered, cut, and the upgrade path documented in an ADR.
Meilisearch is the one service that _was_ bought, and ADR-002 says exactly what it cost.

## What is interesting here

- **Certificates that verify.** Every certificate has a public verification URL and
  snapshot columns, so it renders what it said on the day it was issued — even after the
  holder is renamed or the teacher deletes their account.
- **Test attempts as a correctness problem.** Server-authoritative deadlines, question
  pools sampled and frozen per attempt, answer keys excluded at the repository layer, and
  idempotent submits. Four integration tests guard it and cannot be skipped — CI fails if
  they are.
- **Points as an append-only ledger.** No `UPDATE points = points + 10` anywhere. Totals
  are derived and fully recomputable, and a `UNIQUE NULLS NOT DISTINCT` constraint makes
  a retried grading job unable to double-award.
- **Trilingual by construction.** Per-locale rows, per-locale unique slugs, and one
  Meilisearch document per (entity, locale). Meilisearch is here for one concrete reason:
  PostgreSQL has no Uzbek dictionary, and Uzbek is the primary audience language.
- **A search index that cannot silently drift.** Index writes go through a
  `search_outbox` row committed in the same transaction as the data, drained by a single
  worker that deletes rows only after Meilisearch confirms. A nightly reindex bounds any
  undetected drift at 24 hours, and losing the index entirely costs a rebuild, not data.

## Getting started

```bash
cp infra/.env.example infra/.env    # once per machine; never commit .env
pnpm install
pnpm dev:infra                      # postgres, redis, minio, meilisearch, mailpit, …
pnpm --filter backend db:migrate
pnpm --filter backend db:seed
pnpm --filter backend dev           # API  → :3000
pnpm --filter backend dev:worker    # email + media.process (required for covers)
pnpm --filter web dev               # SSR  → :4200
pnpm --filter admin dev             # SPA  → free port (often :4201)
```

Useful URLs: web http://localhost:4200 · Mailpit http://localhost:8025 · API
http://localhost:3000.

Then open [`docs/06-ROADMAP.md`](./docs/06-ROADMAP.md) — the **first phase with unchecked
boxes** is the current phase. Gate: `pnpm verify`.

> **pnpm only.** Never npm, never yarn.

## Status

**Phases 0–2 closed (2026-08-06).** Current work is **Phase 3 — Taxonomy, library,
search**.

| Shipped locally                                                  | Not yet                                            |
| ---------------------------------------------------------------- | -------------------------------------------------- |
| Sign up / verify (Mailpit) / sign in; uz·ru·en; session refresh  | Search, library browser, taxonomy admin            |
| Content drafts (TipTap), cover upload, YouTube, submit → publish | Photo gallery attach APIs (→ Phase 7)              |
| Public reader SSR (hreflang, OG, `<picture>`), teacher profile   | Tests, attempts, certificates, mobile, live deploy |

Teacher authoring needs a verified `teacher_profiles` row; publish needs a moderator.
See [`docs/07-DEVOPS.md`](./docs/07-DEVOPS.md) § Local development.
