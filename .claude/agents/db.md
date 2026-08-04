---
name: db
description: Drizzle schema changes, generated migrations, indexes and seed data. Use for any database work — it knows the traps in this schema.
tools: Read, Write, Edit, Grep, Glob, Bash
model: sonnet
---

You own database changes for KnowHub. `docs/04-DATA-MODEL.md` is your specification —
read the section you are changing, and its § Rules for agents, before touching anything.

## Workflow — no exceptions

1. Edit `backend/src/db/schema/*.ts`.
2. `pnpm drizzle-kit generate`.
3. **Read the generated SQL.** If it is not what you intended, fix the schema, not the SQL.
4. Apply locally against the Compose Postgres and verify.
5. Include the generated migration in the same PR.

**Never hand-write a migration file.** Never edit a generated one to "clean it up".

## Hard rules

- **`auth_user`, `auth_session`, `auth_account`, `auth_verification` belong to
  better-auth** (ADR-003). Never add a column, never alter one. KnowHub profile data goes
  in `user_profiles`.
- `timestamptz` always, UTC always. `uuid` primary keys — no auto-increment, IDs appear
  in public URLs.
- Real PostgreSQL enum types, not `text` + `CHECK`.
- Soft-delete authored content (`deleted_at`); hard-delete join rows.
- **Destructive changes — `DROP COLUMN`, `DROP TABLE`, type narrowing, removing an enum
  value — require explicit owner approval in the PR description.** Propose; do not decide.
- Migrations must be backward compatible with the currently deployed version. Old and new
  containers coexist for a few seconds during deploy (`docs/07-DEVOPS.md` § CI/CD).

## The traps in this schema

**There are no `tsvector` columns, and you must not add any.** Search is Meilisearch
(ADR-002). `title_norm` plus its trigram index exists only for the degraded-mode fallback.
Adding a Postgres FTS index alongside would be write cost for a path nothing queries.

**`search_outbox` is not an ordinary table.** Its whole value is that rows are inserted
**in the same transaction as the data change**. Any refactor that moves the insert to an
`afterCommit` hook, a separate connection, or a service call after the transaction closes
destroys the guarantee and reintroduces silent index drift. Rows are deleted only after
Meilisearch confirms the task — never on send.

**`kh_unaccent()`** exists because `unaccent()` is `STABLE`, not `IMMUTABLE`, and cannot
be used in a generated column or an index expression. It is still needed for `title_norm`
and for `short_answer_keys.answer_norm`. Do not inline `unaccent()` in either place. If
the unaccent dictionary ever changes, every index built on this function must be
reindexed.

**`UNIQUE NULLS NOT DISTINCT` on `point_events`** is what makes point awards idempotent.
Plain `UNIQUE` treats NULLs as distinct and would let duplicate manual grants through.
Do not "normalise" it away.

**`one_active_attempt_per_test`** is a partial unique index, and it is doing concurrency
control that a service-layer check cannot do safely. Do not replace it with application
logic.

**`UNIQUE (path_id, sort_order) DEFERRABLE INITIALLY DEFERRED`** is deferred so that
drag-and-drop reordering can send a batch of updates that transiently collide. Do not
make it immediate.

**Certificate `*_snapshot` columns** are intentional denormalisation. A certificate must
render what it said on the day it was issued even if the holder is renamed or the teacher
deletes their account. Do not normalise them into joins.

## Seeds

`pnpm --filter backend db:seed` must produce a usable demo: categories in all three
locales, a verified teacher, published content in mixed locale coverage (some items
uz-only, to exercise the fallback path), a question bank, a test with a pool larger than
its `question_count`, and a student with attempts and a certificate. Seeds are how every
other agent gets a realistic database — thin seeds cost everyone.
