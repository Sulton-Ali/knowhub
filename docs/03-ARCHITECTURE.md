# 03 — Architecture

## System context

```mermaid
flowchart LR
  subgraph Clients
    W["web/ — Angular 22 SSR<br/>public site"]
    A["admin/ — Angular 22 SPA<br/>moderation & ops"]
    M["mobile/ — Expo 57<br/>students only"]
  end

  subgraph Netlify
    W
    A
  end

  subgraph VPS["VPS — Docker Compose, 8 GB"]
    C["Caddy 2.11<br/>TLS + reverse proxy"]
    API["api — NestJS 11<br/>HTTP only"]
    WK["worker — NestJS 11<br/>BullMQ consumers"]
    PG[("PostgreSQL 18.4<br/>system of record")]
    RD[("Redis 8.10")]
    S3[("MinIO")]
    MS[("Meilisearch v1.52<br/>derived index")]
    OT["OTel Collector"]
  end

  YT["YouTube / Vimeo<br/>iframe embeds"]
  RS["Resend<br/>transactional email"]

  W --> C
  A --> C
  M --> C
  C --> API
  API --> PG
  API --> RD
  API --> S3
  API -. read-only queries .-> MS
  WK --> PG
  WK --> RD
  WK --> S3
  WK --> RS
  WK ==> |"writes the index"| MS
  API -.enqueue.-> RD
  RD -.consume.-> WK
  API --> OT
  WK --> OT
  W -.browser loads iframe.-> YT
  M -.webview.-> YT
```

Three things to read off this diagram:

- **`api` never does slow work.** Anything that takes more than a few hundred
  milliseconds — image derivatives, certificate PDFs, email, search indexing,
  leaderboard recomputation — is enqueued and handled by `worker`. They are the same
  codebase with a different entrypoint, so domain services are shared and no logic is
  duplicated.
- **Only the worker writes to Meilisearch.** `api` queries it and nothing more. Search
  documents are produced from the outbox by exactly one consumer, which is what keeps
  ordering sane and makes a full reindex a safe operation rather than a race.
- **Video never touches our infrastructure.** The browser loads the iframe directly from
  YouTube/Vimeo. We store a URL and an extracted video ID; that is the whole feature.

## Backend module map

NestJS modules map one-to-one onto the bounded contexts. An agent implementing a
feature works inside exactly one of these and touches others only through their exported
service interfaces.

| Module          | Owns                                                                         | Key rule                                                                        |
| --------------- | ---------------------------------------------------------------------------- | ------------------------------------------------------------------------------- |
| `auth`          | better-auth integration, sessions, OAuth, email verification, password reset | Never hand-rolls tokens or hashing                                              |
| `users`         | Profiles, roles, teacher applications & verification                         | Role changes always write to `audit_log`                                        |
| `content`       | Posts, video items, photo galleries, translations, publish lifecycle         | Never renders untrusted HTML — see ADR-005                                      |
| `library`       | Curated links, dedupe by URL hash, per-type metadata                         | URL normalised before hashing                                                   |
| `taxonomy`      | Category tree, tags, their translations                                      | Category tree depth capped at 3                                                 |
| `media`         | Upload intents, MinIO objects, derivative variants                           | Serves signed URLs only; no public bucket                                       |
| `assessment`    | Question banks, questions, options, tests, test composition                  | **Correct answers never leave this module unfiltered**                          |
| `attempts`      | Attempt lifecycle, timer, answer capture, grading                            | Server-authoritative — see ADR-007                                              |
| `scoring`       | Point ledger, user stats, leaderboards, badge rules                          | Points are append-only events, never `UPDATE total = total + n`                 |
| `certificates`  | Issue, render PDF, public verification, revoke                               | Verification endpoint is public and unauthenticated                             |
| `paths`         | Learning paths, ordering, per-user progress                                  | Progress derived from completions, never stored as truth                        |
| `moderation`    | Review queue, decisions, reports, audit log                                  | Every decision is an immutable row                                              |
| `notifications` | In-app notifications, email dispatch, push tokens                            | Only enqueues; never sends inline                                               |
| `search`        | Meilisearch queries, index settings, outbox drain, reindex                   | Behind a `SearchPort` interface. **Only the worker writes the index** — ADR-002 |

## Key flows

### 1. Test attempt — the correctness-critical path

```mermaid
sequenceDiagram
  participant S as Student
  participant API as api
  participant PG as Postgres
  participant Q as BullMQ

  S->>API: POST /tests/{id}/attempts
  API->>PG: check attempts_used < max_attempts, test published & in window
  API->>PG: sample N questions from pool, shuffle, snapshot into attempt_questions
  Note over API,PG: deadline_at = now() + time_limit_seconds — computed HERE, server-side
  API-->>S: 201 { attemptId, deadlineAt, questions[] }
  Note over API,S: questions[] contains NO is_correct, NO explanation, NO answer key

  loop each answer
    S->>API: PUT /attempts/{id}/answers/{questionId}
    API->>PG: reject if now() > deadline_at or status != in_progress
    API->>PG: upsert attempt_answers (no grading yet)
    API-->>S: 204
  end

  S->>API: POST /attempts/{id}/submit
  API->>PG: reject if now() > deadline_at + GRACE
  API->>PG: grade all answers in one transaction
  API->>PG: write point_events, update attempt status=submitted
  API->>PG: evaluate badges (post-commit), write point_events for each earned badge
  API->>Q: enqueue scoring.rebuild for this user
  alt passed and test grants certificate
    API->>Q: enqueue certificate.render
  end
  API->>Q: enqueue leaderboard.materialise (debounced)
  API-->>S: 200 { scorePercent, passed, review[] }
  Note over API,S: review[] NOW includes correct answers + explanations
```

The four invariants this flow exists to guarantee:

1. **Answer secrecy.** `is_correct`, `short_answer_keys`, `explanation`,
   `attempt_question_options.is_correct` and `attempt_question_answer_keys.answer_norm`/
   `.answer_text` are excluded from every response until `status != 'in_progress'`. The
   `attempt_*` copies read as attempt-scoped and therefore safe — they are not; they
   freeze the same graded secrets. `answer_text` is not itself a marking secret (marking
   only ever compares against `answer_norm`), but for a short-answer question it IS the
   entire correct-answer content, not a label next to a hidden correctness flag, so it
   gets the same pre-submission treatment as the rest of this list. Not filtered in the
   controller — filtered in the repository query, so no future endpoint can accidentally
   leak them.
2. **Server-authoritative time.** `deadline_at` is written at start and never trusted
   from the client. A submit past `deadline_at + 10s` grace, on an attempt still
   `in_progress`, grades it into `status = 'expired'` in the same request and responds
   `410 ATTEMPT_DEADLINE_PASSED` with no score in the body (owner ruling, 2026-08-10 —
   `04-DATA-MODEL.md` § 7, `05-API.md` § Assessment — taking a test).
3. **Frozen question set.** Sampling and shuffling happen once, at start, and are
   snapshotted into `attempt_questions` and `attempt_question_options` — the latter carries
   the option display order (its own `sort_order`); `attempt_questions.option_order` is
   NOT written (`04-DATA-MODEL.md` § 7 explains why it is redundant with that column and
   stays unwritten rather than dropped). A refresh, a reconnect, or a second device sees
   the identical paper.
4. **Idempotent submit.** Submitting twice returns the first result; grading runs in one
   transaction and never double-writes point events.

A crashed or abandoned attempt is swept by a scheduled job that marks anything past its
deadline as `expired` and grades whatever answers exist. That job must **not** write grading
itself — it must call the same grading service a submit calls, so that the row lock, the status
re-check and the conditional terminal `UPDATE` stay shared code rather than two
implementations that have to be kept in step (`04-DATA-MODEL.md` § 7). A submit and a sweep
firing near one deadline are the likeliest double-grade in production; sharing one path is
what makes that collision a no-op instead of a race.

**Services decide, controllers translate.** In this flow the grading transaction, the
terminal status, the deadline re-check and the reveal gate are all service-level. The
controller adds no branch of its own — it maps the service's outcome onto a status code and
a response shape, nothing more. That is why "`200` or `410`" is a controller concern while
"which terminal status does this attempt reach" is not, and it is what allows the sweep,
which has no HTTP surface at all, to reuse the entire decision path unchanged. A rule that decides
whether a student passes, sees an answer, or beats a deadline never belongs in a controller,
because a second caller then cannot reach it without duplicating the rule.

### 2. Content publish & moderation

```mermaid
stateDiagram-v2
  [*] --> draft: teacher creates
  draft --> in_review: teacher submits
  in_review --> published: moderator approves
  in_review --> rejected: moderator rejects (reason required)
  rejected --> draft: teacher edits
  published --> archived: teacher or moderator
  archived --> published: restore
  published --> in_review: teacher edits published item
```

Editing a published item creates a **new revision in `in_review`** while the live
version stays published — so a teacher fixing a typo never takes their post offline, and
a moderator always reviews the diff rather than the whole document.

`published --> archived` — and the soft-delete `DELETE /content/{id}` (not shown on this
diagram; it does not change `status`) — are BOTH refused with `409 REVISION_PENDING` while
ANY `content_revisions` row for the item is `in_review`, first submissions included (owner
ruling, 2026-08-30, widened 2026-08-30 Opus review round 2): not only a published-edit
revision, but also the item's OWN first-submission revision if it is archived/deleted while
still `in_review` awaiting its first decision. The pending decision must land first, so
neither action ever orphans a revision under content no decide endpoint can reach again.
The consequence for the teacher: an item mid-review — first submission or published edit —
cannot be archived or deleted until a moderator decides it one way or the other.

Every **moderation** transition writes a `moderation_reviews` row and an `audit_log` row, except a
library item's moderator `status` `PATCH` outside the `in_review` → `published`\|`rejected`
pair (e.g. `published` → `archived`), which is a plain field update with neither row —
see `05-API.md` § Library's scope note. A rejection without a reason is rejected by the
API, not by convention.

A moderator who is also the target's own author cannot decide it — `403
SELF_MODERATION_FORBIDDEN` for all four target types, checked before any of `decide()`'s
own writes (owner ruling, 2026-08-30; `05-API.md` § Moderation (admin panel) has the full
residual note on the `PATCH` delegate routes' own field writes, which are unaffected).

### 3. Image upload

```mermaid
sequenceDiagram
  participant T as Teacher (browser)
  participant API as api
  participant S3 as MinIO
  participant Q as BullMQ
  participant W as worker

  T->>API: POST /media/upload-intent { mime, size }
  API->>API: validate mime allow-list + size cap
  API->>S3: presign PUT for objects/original/{uuid}
  API-->>T: { mediaId, uploadUrl, expiresIn }
  T->>S3: PUT file directly (never through api)
  T->>API: POST /media/{id}/complete
  API->>Q: enqueue media.process
  W->>S3: GET original
  W->>W: sharp — verify real image, strip EXIF, build avif/webp variants
  W->>S3: PUT variants
  W->>API: mark media ready (or failed with reason)
```

The upload bypasses the API process entirely — a 10 MB file never occupies a Node
request handler. `media.process` also acts as the **content-type verifier**: a file
claiming `image/png` that sharp cannot decode is marked `failed` and never linked.

### 4. Search — Meilisearch, kept honest by a transactional outbox

Postgres is the system of record. Meilisearch is a **derived index**: it can be deleted
and rebuilt at any time, and nothing in it is ever the only copy of anything.

The hard part is not querying — it is guaranteeing the index does not silently drift from
the database. A naive `await meili.addDocuments()` after a commit loses the update
whenever the process dies in between, and nothing ever notices. So writes go through an
outbox in the **same transaction** as the data:

```mermaid
sequenceDiagram
  participant S as Service
  participant PG as Postgres
  participant Q as BullMQ
  participant W as worker
  participant MS as Meilisearch

  rect rgb(240,246,255)
  Note over S,PG: one transaction — both rows commit or neither does
  S->>PG: UPDATE content_translations …
  S->>PG: INSERT INTO search_outbox (entity, entity_id, locale, op)
  end
  S->>Q: enqueue search.drain (best effort — a lost enqueue is harmless)
  W->>PG: claim a batch in one UPDATE — stamps a claim marker, candidates from ORDER BY id LIMIT 200 FOR UPDATE SKIP LOCKED, eligibility re-checked as it locks
  W->>PG: build documents (join translations, tags, category, author)
  W->>MS: addDocuments / deleteDocuments (batched)
  MS-->>W: taskUid
  W->>MS: waitForTask(taskUid)
  W->>PG: DELETE the drained outbox rows
```

Why each piece is there:

- **The outbox row commits with the data.** If the transaction rolls back, no index update
  is scheduled. If it commits, the work is durably recorded even if the process dies one
  millisecond later.
- **The BullMQ enqueue is best-effort on purpose.** It only makes draining prompt. A
  scheduled sweep drains the outbox anyway, so a lost enqueue costs latency, not
  correctness.
- **The claim is ONE statement**, not a `SELECT` followed by an `UPDATE`. Skip-locked
  reads let the drain scale past one consumer, but on their own they are not exclusive: under
  READ COMMITTED a second drain's `SELECT` can take its snapshot before the first drain's
  claim commits and reach its lock attempt after that lock is released, so both claim the
  same row. Repeating the eligibility predicate on the outer `UPDATE` is what closes it —
  the loser blocks on the row lock, re-evaluates against the winner's committed version,
  sees the claim marker and updates nothing.
- **A claim marker in `last_error` gives each claim a lease.** The marker is
  `__search_drain_claim:<epoch-ms>`, and a row is claimable again once that timestamp is
  older than the lease (`OUTBOX_CLAIM_LEASE_MS`, 150 s), so a drain that dies mid-batch
  cannot strand its rows forever. A drain that fails normally does not wait for the lease:
  `recordBatchFailure` overwrites `last_error` with the real error, which no longer matches
  the claim prefix and so frees the row at once. Reading the timestamp back out of the marker is
  deliberately `substring(last_error from <pos>::int)` — **the `::int` is load-bearing.**
  Bound as a bare parameter the position selects `substring(text, text)`, the POSIX-_regex_
  overload, which searches the marker for that pattern instead of reading from that
  position; the lease then expires instantly or never, depending on the marker's digits.
- **Outbox rows are deleted only after `waitForTask` confirms** Meilisearch accepted the
  batch. Deleting on send would lose documents whenever Meilisearch rejects a batch.
- **A nightly `search.reindex` job rebuilds every index from Postgres** into a new index
  and swaps it in atomically. This is the self-healing backstop: any drift that slips
  through is gone within 24 hours, and it is also the recovery procedure after restoring
  a backup.

#### Index layout

One index per entity type. A document is one **(entity, locale)** pair, keyed
`{entityId}_{locale}` — so a post with Uzbek and Russian translations is two documents,
and a locale-filtered query returns the right one rather than a blended mess.

> **The separator is an underscore, not a colon.** Meilisearch primary keys accept only
> `a-z A-Z 0-9 -` and `_`; a `:` is rejected with
> `Document identifier ... is invalid`, and the whole batch fails. Verified against
> v1.52.0. UUIDs already contain hyphens, so `_` keeps the two parts readable.

| Index      | Documents                                          | Filterable                                           | Sortable                   |
| ---------- | -------------------------------------------------- | ---------------------------------------------------- | -------------------------- |
| `content`  | one per published `content_translations` row       | `locale`, `type`, `categoryId`, `tagIds`, `authorId` | `publishedAt`, `viewCount` |
| `library`  | one per published `library_item_translations` row  | `locale`, `itemType`, `categoryId`, `contentLocale`  | `publishedYear`            |
| `tests`    | one per published `test_translations` row          | `locale`, `categoryId`, `authorId`, `difficulty`     | `publishedAt`              |
| `paths`    | one per published `learning_path_translations` row | `locale`, `categoryId`, `authorId`                   | `publishedAt`              |
| `teachers` | one per verified teacher                           | `subjectIds`                                         | `followerCount`            |

Settings that matter:

- `searchableAttributes` ordered by importance: `title` → `summary` → `body` → `tags`.
  Meilisearch ranks by attribute position, so this ordering _is_ the relevance tuning.
- `typoTolerance` left on, with `disableOnAttributes: []`. It is the whole reason Uzbek
  works here.
- **Only published content is ever indexed.** Drafts and in-review items are removed from
  the index on status change. Access control is not delegated to a search filter — the API
  re-checks visibility on the hydrated rows before returning them.
- Meilisearch returns IDs and display fields; the API **hydrates from Postgres** for
  anything authorisation-sensitive. A stale index must never be able to leak an unpublished
  item.

#### Degraded mode

If Meilisearch is unreachable, `SearchPort` falls back to a Postgres `pg_trgm` similarity
query over `title_norm`. It is worse — title-only, no ranking to speak of — and the
response is flagged `"degraded": true` so the UI can say so. But search returning
something beats search returning a 500, and because it reads live tables it can never be
stale. This is a circuit breaker, not a second search system to maintain.

### 5. Certificate issue and verification

Issue happens in the worker: render with pdf-lib, embed a QR pointing at
`https://knowhub.app/verify/{code}`, store the PDF in MinIO, link it to the
`certificates` row.

The **verification endpoint is public, unauthenticated, and rate-limited**. It returns
holder name, test title, issuing teacher, score, issue date, and revocation status —
nothing else. It is the only endpoint that intentionally exposes a user's name without a
session, which is precisely the point of a certificate.

Codes are 12 characters from a Crockford base-32 alphabet (no `I`/`L`/`O`/`U`), generated
with `crypto.randomBytes` — not sequential, not guessable, and readable aloud.

### 6. Email

Templates are React Email components under `backend/src/notifications/emails/`, with
**one file per locale** rather than runtime interpolation of translated strings — email
clients render inconsistently and a mis-nested translation breaks the layout silently.
The user's `locale` on their profile picks the template; English is the fallback.

All sending goes through the `email.send` queue. The API never calls Resend inline —
a Resend outage must not turn into a failed registration.

## Internationalisation

Three separate concerns, deliberately not conflated:

| Concern          | Mechanism                                  | Storage                                                                    |
| ---------------- | ------------------------------------------ | -------------------------------------------------------------------------- |
| **UI strings**   | Transloco (web/admin), i18next (mobile)    | `packages/i18n/{uz,ru,en}.json` — one source of truth for all three apps   |
| **User content** | Per-locale rows in `*_translations` tables | Postgres — see `04-DATA-MODEL.md`                                          |
| **API messages** | Machine-readable error codes only          | The backend never returns a human sentence; clients translate `error.code` |

That third row is the one agents get wrong. The API returns
`{ "error": { "code": "ATTEMPT_DEADLINE_PASSED" } }` — not `"Time is up"`. The backend
carries no UI translation files at all, except for emails.

**Content language resolution** for a request with `Accept-Language: uz`:

1. Return the `uz` translation if it exists.
2. Otherwise return the item's `original_locale` translation, with
   `"translationFallback": true` in the payload so the UI can show a "not available in
   your language" marker.
3. Never return an item with no translation at all — such rows cannot be published.

## Architecture decision records

### ADR-001 — NestJS over Go

**Status:** accepted (2026-08-04)

The domain is content, moderation, taxonomy and quizzes: many entities, modest traffic,
almost no CPU-bound or high-concurrency work. Go's strengths would go unused while its
verbosity would be paid on every one of ~40 CRUD surfaces.

Decisive factor: **one language across api, worker, web, admin and mobile** lets the
request/response contract live in `packages/contracts` and be enforced by the compiler in
all four clients. In an AI-native project where agents write every line, a
compiler-enforced contract is the cheapest possible defence against an invented field
name.

_Trade-off accepted:_ higher memory per instance than Go, and a runtime that is not
single-binary. Irrelevant at 8 GB and this traffic profile.

### ADR-002 — Meilisearch for search; Postgres stays the system of record

**Status:** accepted (2026-08-04)

_Supersedes an earlier draft of this ADR that kept search inside Postgres. That draft was
right about the cost and wrong about the priority._

**Context.** KnowHub is trilingual, and Uzbek is the primary audience language.
PostgreSQL has dictionaries for Russian and English but **none for Uzbek** — Uzbek text
can only be indexed with the `simple` configuration, which does no stemming whatsoever.
`kitoblar` would never match `kitob`. Trigram similarity patches some of that, but it
ranks by string shape rather than meaning, and it degrades as documents get longer.

A platform whose search does not work in the language most of its users type in is a
platform that does not work.

**Decision.** Meilisearch v1.52 is the search engine. Its typo tolerance and prefix
matching handle Uzbek well without needing a language-specific dictionary, it tokenises
Latin and Cyrillic in one index, and it gives faceting and sub-50 ms queries as a bonus.

Postgres remains the **single system of record**. Meilisearch holds only derived
documents, can be dropped and rebuilt at will, and is never consulted for anything
authorisation-sensitive — the API hydrates results from Postgres before returning them.

**The cost, stated plainly, because it is the reason the earlier draft went the other
way:** a second stateful service to run, monitor, back up and keep consistent. Dual-write
drift is a real failure mode and "we'll just call the API after commit" does not solve it.

So it is solved properly:

1. A `search_outbox` row is written **in the same transaction** as the data change.
2. A worker claims outbox rows in one atomic statement — an `UPDATE` whose candidates come
   from a skip-locked read and whose `WHERE` re-checks eligibility as it locks — holding
   each claim under a 150 s lease, and deletes rows only after Meilisearch confirms the
   task.
3. A nightly full reindex rebuilds every index from Postgres and swaps atomically,
   bounding any undetected drift at 24 hours.
4. If Meilisearch is down, `SearchPort` degrades to a `pg_trgm` title query and flags the
   response, rather than failing.

That machinery is the price of Uzbek search working. It is worth paying, and it is
specified — not left to whoever implements the first indexed entity.

**Consequences.** Meilisearch costs ~1 GB on the VPS; the observability stack moves to
Grafana Cloud's free tier to pay for it (`07-DEVOPS.md` § memory budget). Integration
tests need a Meilisearch container. Backups cover Postgres only — the index is rebuilt,
never restored.

### ADR-003 — better-auth, and it owns its own tables

**Status:** accepted (2026-08-04)

Email verification, password reset, server-side session handling (bearer tokens for
mobile, cookies for web, extended in place on use — no client-side refresh dance), and
OAuth are security-critical and boring. Hand-rolling them is how portfolio projects get
CVEs. Keycloak solves the same problem but costs ~700 MB of VPS RAM and is awkward from
Expo.

**The integration rule agents must follow:** better-auth owns `auth_user`,
`auth_session`, `auth_account` and `auth_verification`. Its CLI generates their schema;
those tables are **never** hand-edited in Drizzle migrations. All KnowHub profile data
(names, date of birth, locale, bio) lives in `user_profiles`, keyed by `auth_user.id`.
Two owners for one table is the failure mode here — this split prevents it.

### ADR-004 — Video is an external embed, not an upload

**Status:** accepted (2026-08-04)

Self-hosting video means transcoding, adaptive bitrate, storage growth and bandwidth
cost — weeks of work and the largest recurring bill in the project, for a feature
YouTube already provides free.

Teachers submit a URL. We parse and validate it, extract the provider and video ID, and
render a `youtube-nocookie.com` / Vimeo DNT iframe. We store only the URL and the ID.

_Forward compatibility:_ `content_items.video_provider` is an enum that already includes
a `self_hosted` value with `video_url` nullable, so adding uploads later adds a code path
rather than migrating existing rows.

### ADR-005 — Rich text is stored as ProseMirror JSON; HTML is derived server-side

**Status:** accepted (2026-08-04)

Storing client-submitted HTML means trusting a hostile input as your source of truth, and
sanitising on every read forever.

Instead: TipTap produces ProseMirror JSON, the client sends **only** that JSON, and the
server validates it against an allow-list of node and mark types, then renders it to HTML
itself and stores the result in `body_html`. Reads serve the pre-rendered HTML with no
per-request sanitisation.

A payload containing a node type outside the allow-list is a `400`, not something to
sanitise and accept.

### ADR-006 — Translations are rows, not JSONB columns

**Status:** accepted (2026-08-04)

`title jsonb` holding `{"uz": "...", "ru": "..."}` looks tidier and fails on the three
things this product actually needs: a **per-locale unique slug**, a clean **one row → one
Meilisearch document per locale** mapping for the index builder, and cheap "which items
exist in Uzbek?" queries.

Separate `*_translations` tables give all three with ordinary btree indexes. The second
one matters more than it looks: a JSONB column would force the outbox drain to explode one
row into N documents and diff them by hand, where a row per locale makes an upsert a
one-to-one mapping.

_Trade-off accepted:_ every content read is a join, and every write touches N rows.
Both are cheap and both are boring.

### ADR-007 — The attempt timer and grading are server-authoritative

**Status:** accepted (2026-08-04)

The client is an adversary. `deadline_at` is computed and stored at attempt start; every
answer write and the submit both re-check it against `now()`. Correct answers are
excluded at the **repository** layer, not the serializer, so the leak cannot be
reintroduced by a new endpoint. This covers `question_options.is_correct`,
`short_answer_keys.*` and `question_translations.explanation`, and their
frozen-at-attempt-start copies, `attempt_question_options.is_correct` and
`attempt_question_answer_keys.answer_norm`/`.answer_text` — the `attempt_*` names read as
scoped-and-safe but hold the same secrets. `answer_text` is not itself a marking secret
(marking only ever compares against `answer_norm`), but for a short-answer question it IS
the entire correct-answer content, not a label next to a hidden correctness flag, so it
gets the same pre-submission treatment as the rest of this list.

Both properties are covered by integration tests that are treated as non-negotiable: one
asserts no response before submit contains an answer key, one asserts a late submit is
rejected regardless of client-sent timestamps.

### ADR-008 — Angular apps on Netlify, API on the VPS

**Status:** accepted (2026-08-04)

Netlify gives the two frontends a global CDN, atomic deploys, deploy previews per PR and
automatic HTTPS for free — and takes static asset traffic off the VPS entirely, which is
the single largest bandwidth saving available.

The API stays on the VPS because it needs Postgres, Redis and MinIO co-located, and
because a stateful long-running Node process is not what Netlify Functions are for.

_Consequence:_ the browser makes cross-origin requests from `knowhub.app` to
`api.knowhub.app`, so CORS and cookie configuration must be exactly right —
`SameSite=None; Secure` on session cookies, an explicit origin allow-list, no wildcard.
Documented in `07-DEVOPS.md`.

### ADR-009 — No AI features in the product for the MVP

**Status:** accepted (2026-08-04)

"AI-native" describes how KnowHub is **built**, not what it does. Shipping AI features
would add an LLM dependency, per-request cost, latency, prompt-injection surface and
evaluation burden to an MVP whose actual job is to prove the build process works.

Product AI — question generation from a post, semantic search, open-answer grading — is
specified in roadmap **Phase 9** and starts only after the MVP is live and used.
