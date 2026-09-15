# 05 — API

REST over HTTPS. JSON only. OpenAPI 3.1 is generated from the Zod schemas in
`packages/contracts` and served at `GET /docs` (Swagger UI) and `GET /docs-json`.

- **Production:** `https://api.knowhub.app/v1`
- **Local:** `http://localhost:3000/v1`

Versioning is in the path. `/v1` is frozen once the MVP ships: additive changes only
(new endpoints, new optional fields). Anything breaking goes to `/v2`.

## Authentication

better-auth issues the session. Two transports, one session model:

| Client                     | Transport                                                                                                                                    |
| -------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| `web/`, `admin/` (browser) | `HttpOnly; Secure; SameSite=None` session cookie. Cross-site because the SPA is on `knowhub.app` and the API on `api.knowhub.app` (ADR-008). |
| `mobile/` (Expo)           | `Authorization: Bearer <session token>`, stored only in `expo-secure-store`.                                                                 |

Local HTTP uses `SameSite=Lax` with the Angular dev proxy; see `07-DEVOPS.md` § Local development.

Mobile does not get a separate access/refresh token pair. better-auth's `bearer` plugin
returns an opaque token — the signed session-cookie value, not the raw `auth_session.token`
column — in a `set-auth-token` response header on every response that sets a session
cookie: `POST /auth/sign-up/email` (sign-up auto-signs in, since `requireEmailVerification`
is `false`), `POST /auth/sign-in/email`, social sign-in once wired, and again each time the
session is extended. The Expo client must capture the header from all of those, store the
value verbatim in `expo-secure-store`, and send it back as `Authorization: Bearer <token>`
on every request; the plugin converts it to the session cookie internally for the rest of
the request pipeline. The session lives 30 days (`session.expiresIn`). On the first use
more than 1 day (`updateAge`, better-auth's default) after it was last issued or extended,
better-auth extends it in place — same token value, `expiresAt` reset to a full 30 days
out — and re-emits `set-auth-token` with that value; there is no token rotation and no
separate refresh call. Signing out revokes the session server-side, which invalidates the
stored token immediately. All of this is better-auth's, not hand-rolled (ADR-003).

Endpoints under `/auth/*` are served by better-auth's own handler and are **not**
redefined in NestJS controllers.

| Route                                                      | Purpose                                                      |
| ---------------------------------------------------------- | ------------------------------------------------------------ |
| `POST /auth/sign-up/email`                                 | Register — email, password, firstName, lastName, dateOfBirth |
| `POST /auth/sign-in/email`                                 | Sign in                                                      |
| `POST /auth/sign-out`                                      | Sign out, revoke session                                     |
| `POST /auth/verify-email`                                  | Confirm the emailed token                                    |
| `POST /auth/forget-password` / `POST /auth/reset-password` | Password reset                                               |
| `GET /auth/sign-in/social/:provider`                       | Google, Apple                                                |

Registration returns `201` with an **unverified** account. Unverified users may read, but
`POST /tests/{id}/attempts` returns `403 EMAIL_NOT_VERIFIED` — the gate sits exactly where
the product value is.

## Authorization

Roles come from `user_roles`, additively. Guards compose:

| Guard                  | Requires                                                  |
| ---------------------- | --------------------------------------------------------- |
| `@Public()`            | nothing — anonymous allowed                               |
| `@Auth()`              | a valid session                                           |
| `@Auth('teacher')`     | verified teacher (`teacher_profiles.status = 'verified'`) |
| `@Auth('moderator')`   | moderator or super_admin                                  |
| `@Auth('super_admin')` | super_admin only                                          |

Ownership is checked **in addition** to role: a teacher may edit their own content, not
another teacher's. A role check that passes but an ownership check that fails returns
`403 NOT_OWNER`, never `404` — hiding that distinction from an authenticated teacher
buys nothing and makes support impossible.

**Carve-out for attempts** (owner ruling, 2026-08-09): an ownership failure on an attempt
returns `404 NOT_FOUND`, not `403 NOT_OWNER`. Attempts stay existence-opaque — a wrong
owner must be indistinguishable from a wrong id, so a student cannot use the API to learn
that an attempt id exists.

**A bare `@Auth()` is documentation, not enforcement.** `KnowHubAuthGuard` is registered
app-wide as an `APP_GUARD` and already requires a valid session on every route that is not
`@Public()`. `@Auth()` with no role argument therefore adds nothing a route does not already
have; its only runtime effect is attaching the role metadata that the `@Auth('teacher')`
form reads. It stays on session-only routes because reading one controller should not
require knowing which guard is global — but it is not what produces the `401`, and its
absence is not a missing check. **A route is anonymous only when it is `@Public()`.**
A consequence worth knowing before it surprises someone: removing a bare `@Auth()` breaks
no test, and correctly so — the guard, not the decorator, is what the tests exercise.

## Request conventions

| Header                            | Meaning                                                                                                                                                                                                                                                           |
| --------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `Accept-Language: uz \| ru \| en` | Content locale. Falls back per `03-ARCHITECTURE.md` § i18n. Defaults to `uz`.                                                                                                                                                                                     |
| `Idempotency-Key: <uuid>`         | Required on `POST /attempts/{id}/submit`, `POST /media/upload-intent` and `POST /certificates`. Replaying a key returns the original response — structurally for submit, from a stored record for upload-intent and manual certificate issue (see each endpoint). |
| `X-Request-Id: <uuid>`            | Optional; echoed back and attached to every log line and trace. Generated if absent.                                                                                                                                                                              |

## Response conventions

### Success — collections

Cursor pagination everywhere. No `?page=` / `offset` — an offset query on a feed that is
being written to skips and duplicates rows.

```json
{
  "data": [/* … */],
  "meta": {
    "nextCursor": "eyJwdWJsaXNoZWRBdCI6IjIwMjYtMDgtMDRUMTA6MDA6MDBaIiwiaWQiOiIwMTkyLi4uIn0",
    "hasMore": true
  }
}
```

The cursor is base64 of the sort key plus the row id — opaque to clients, and stable
under concurrent inserts. `?limit=` defaults to 20, caps at 100.

### Success — single resource

The object is returned at the top level, not wrapped:

```json
{ "id": "0192…", "type": "post", "title": "…", "translationFallback": false }
```

`translationFallback: true` means the requested locale was unavailable and another was
served — the UI shows a "not available in your language" marker.

### Errors

One envelope, always:

```json
{
  "error": {
    "code": "ATTEMPT_DEADLINE_PASSED",
    "message": "Attempt deadline has passed.",
    "details": { "deadlineAt": "2026-08-04T10:30:00Z" },
    "requestId": "0192-…"
  }
}
```

**`code` is the contract; `message` is not.** It is English, for developers and logs
only. Clients translate `code` through their own i18n files and must never display
`message` to a user (`03-ARCHITECTURE.md` § i18n). `details` is optional and
machine-readable.

A body field that references another resource by id (e.g. `userId`, `templateId` on
`POST /certificates`) which does not exist reports the same `400 VALIDATION_FAILED`
envelope, with `{ path: '<field>', code: 'NOT_FOUND' }` in `details.fields` — a `NOT_FOUND`
sub-code inside a `VALIDATION_FAILED` field entry, not a bare `404` on the endpoint.

Transport-agnostic domain helpers throw plain `Error` objects that carry a catalogue
`code` (duck-typed — no Nest imports in domain modules). `ApiExceptionFilter` maps those
codes to the HTTP status in the table below and fills the response envelope from the
catalogue entry, not from the thrown error’s internal `message`, so validation paths and
other internals are not leaked.

Validation failures list every offending field at once, not just the first:

```json
{
  "error": {
    "code": "VALIDATION_FAILED",
    "message": "Request body failed validation.",
    "details": {
      "fields": [
        { "path": "email", "code": "INVALID_EMAIL" },
        { "path": "dateOfBirth", "code": "MUST_BE_PAST_DATE" }
      ]
    }
  }
}
```

### Error code catalogue

| HTTP | Code                                  | Meaning                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| ---- | ------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 400  | `VALIDATION_FAILED`                   | Body/query failed the Zod schema                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| 400  | `INVALID_RICH_TEXT`                   | ProseMirror JSON contains a disallowed node/mark (ADR-005)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| 400  | `INVALID_VIDEO_URL`                   | Not a recognised YouTube/Vimeo URL                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| 400  | `BADGE_NOT_MANUAL`                    | `POST /badges/{id}/award` targeted a `kind='automatic'` badge — only `kind='manual'` badges can be awarded by hand                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| 400  | `BADGE_INACTIVE`                      | `POST /badges/{id}/award` targeted a badge with `is_active = false` — an inactive badge cannot be awarded by hand, same as automatic evaluation already skipping it (owner ruling, 2026-08-29)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| 401  | `UNAUTHENTICATED`                     | Missing or expired session                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                         |
| 403  | `EMAIL_NOT_VERIFIED`                  | Verified email required for this action                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| 403  | `NOT_OWNER`                           | Authenticated, right role, wrong owner — not attempts, which are `404 NOT_FOUND` instead, see the carve-out under § Authorization                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| 403  | `TEACHER_NOT_VERIFIED`                | Teacher application not approved yet                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| 403  | `ACCOUNT_NOT_ACTIVE`                  | `POST /me/teacher-application` while the caller's own `user_profiles.status` is not `active` — a suspended or soft-deleted account cannot apply to teach (owner ruling, 2026-08-29)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| 403  | `ACCESS_DENIED`                       | `access_level` not satisfied (no entitlement)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| 403  | `CANNOT_REVOKE_OWN_SUPER_ADMIN`       | `DELETE /admin/users/{id}/roles?role=super_admin` targeting the CALLER's own user id — a super_admin may not revoke their own `super_admin` role (owner ruling, 2026-08-29, self-lockout guard). Revoking any other role from themselves, or `super_admin` from a different user, is unaffected                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| 403  | `SELF_MODERATION_FORBIDDEN`           | `POST /moderation/{targetType}/{id}/approve`\|`reject` (and their `POST /content/{id}/publish`/`POST /tests/{id}/publish` direct-route aliases) — `content`, `test`, `library_item`, `path` alike — AND `POST /moderation/applications/{id}/decide` (teacher applications), when the acting moderator IS the target's own author/submitter/applicant (owner ruling, 2026-08-30, two identical bans checked in two different services — see § Moderation). Checked before the target's status, so it also fires ahead of `ALREADY_DECIDED` on an already-decided item or application                                                                                                                                                                                |
| 404  | `NOT_FOUND`                           | Absent, or soft-deleted, or not visible to this caller                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| 409  | `ATTEMPT_ALREADY_ACTIVE`              | An in-progress attempt exists for this test                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| 409  | `ATTEMPT_ALREADY_SUBMITTED`           | **RESERVED** — defined in the enum, i18n and error map but not thrown by any endpoint today. A submit replay on an already-`submitted` attempt returns `200` with the original result instead, no error at all — see § Assessment — taking a test, submit precedence table, row 2                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| 409  | `ATTEMPT_NOT_IN_PROGRESS`             | Attempt is `submitted` — not writable. `expired`/`abandoned` are `ATTEMPT_DEADLINE_PASSED` — see the answer-write precedence table                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| 409  | `ATTEMPT_NOT_GRADED`                  | Review requested for an attempt with no result (`in_progress`, or `abandoned`). See § Assessment — taking a test, `GET /attempts/{id}/review`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                      |
| 409  | `CERTIFICATE_NOT_RENDERED`            | `GET /certificates/{id}/download` before the render worker has produced a PDF (`pdf_media_id IS NULL`) — see § Certificates                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                        |
| 409  | `IDEMPOTENCY_KEY_REUSED`              | `Idempotency-Key` on `POST /certificates` replayed with a DIFFERENT request body — see § Certificates                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| 409  | `DUPLICATE_LIBRARY_URL`               | Normalised URL already in the library                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| 409  | `SLUG_TAKEN`                          | Slug already used in this locale                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| 409  | `ALREADY_DECIDED`                     | A moderation-style decision (`POST /moderation/{targetType}/{id}/approve`\|`reject`, `POST /moderation/applications/{id}/decide`, `POST /moderation/reports/{id}/resolve`) targeted a resource that is no longer pending — a `moderation_reviews` target not `in_review`, a `teacher_applications` row not `pending`, or a `reports` row not `open`. Also returnable by `PATCH /content/{id}`, `PUT /content/{id}/translations/{locale}` and `DELETE …/translations/{locale}` on a `published` item — the retry-loss path (`03-ARCHITECTURE.md` § 2's published-edit paragraph below): the edit's own pending revision was claimed by a moderator's decision TWICE in a row while the write retried once against a fresh baseline (Opus review round 2, finding 6) |
| 409  | `REVISION_PENDING`                    | `POST /content/{id}/archive` or `DELETE /content/{id}` targeted an item that still has ANY `in_review` `content_revisions` row — a published-edit revision, or the item's OWN first-submission revision if it is itself still `in_review` awaiting a first decision (owner ruling, 2026-08-30, widened 2026-08-30 Opus review round 2) — the author must wait for the moderator's decision (approve or reject) before archiving or deleting                                                                                                                                                                                                                                                                                                                        |
| 409  | `TEACHER_APPLICATION_ALREADY_PENDING` | `POST /me/teacher-application` while the caller already has a `pending` application — `teacher_applications.one_pending_application` is a partial unique index on `(user_id) WHERE status = 'pending'`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| 409  | `TEACHER_ALREADY_VERIFIED`            | `POST /me/teacher-application` while the caller's `teacher_profiles.status` is already `verified` — the applicant already holds the thing they are applying for                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| 409  | `TEACHER_APPLICANT_NOT_ACTIVE`        | `POST /moderation/applications/{id}/decide` while the targeted application's `user_id` no longer has `user_profiles.status = 'active'` — a suspended or soft-deleted applicant cannot be decided on, in either direction, until reactivated (owner ruling, 2026-08-29)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                             |
| 409  | `BADGE_IN_USE`                        | `DELETE /admin/badges/{id}` targeted a badge with at least one `user_badges` row — `user_badges.badge_id` is `ON DELETE RESTRICT`, so the row must be deactivated (`PATCH … { isActive: false }`), not deleted                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                     |
| 409  | `CANNOT_REMOVE_LAST_SUPER_ADMIN`      | `DELETE /admin/users/{id}/roles?role=super_admin` would leave the platform with zero `super_admin` users — checked inside the revoke transaction, race-free against a concurrent revoke of a different super_admin (owner ruling, 2026-08-29). See § Moderation (admin panel) — Role management                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| 410  | `ATTEMPT_DEADLINE_PASSED`             | Submitted after `deadline_at` + grace; also an answer write on an `expired`/`abandoned` attempt, or an answer write past `deadline_at` (answer writes have no grace)                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                               |
| 422  | `MAX_ATTEMPTS_REACHED`                | `attempt_no` would exceed `max_attempts`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                           |
| 422  | `TEST_NOT_AVAILABLE`                  | Outside `available_from`/`available_to`, or unpublished                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                            |
| 422  | `POOL_TOO_SMALL`                      | `question_count` exceeds the test's question pool — re-checked on approval, so also reachable from `POST /moderation/test/{id}/approve` (its `POST /tests/{id}/publish` alias, see § Assessment — authoring), not just `submit`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                    |
| 422  | `MISSING_TRANSLATION`                 | Publishing requires at least the `original_locale` — re-checked on approval, so also reachable from `POST /moderation/content/{id}/approve` (its `POST /content/{id}/publish` alias, see § Content — authoring), not just `submit`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                 |
| 429  | `RATE_LIMITED`                        | See `Retry-After`                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                  |
| 500  | `INTERNAL_ERROR`                      | Never leaks a stack trace or SQL text                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |

## Rate limits

Redis-backed, per user when authenticated and per IP otherwise.

| Scope                                               | Limit                                       |
| --------------------------------------------------- | ------------------------------------------- |
| `POST /auth/sign-in/email`, `/auth/forget-password` | 5 / 15 min per IP **and** per email         |
| `POST /auth/sign-up/email`                          | 3 / hour per IP                             |
| `POST /attempts/*/submit`                           | 10 / min per user                           |
| `GET /search`                                       | 30 / min                                    |
| `GET /certificates/verify/*`                        | 60 / min per IP                             |
| Everything else                                     | 120 / min authenticated, 60 / min anonymous |

## Endpoints

### Content — public reads

| Method | Path                    | Auth   | Notes                                                                             |
| ------ | ----------------------- | ------ | --------------------------------------------------------------------------------- |
| `GET`  | `/content`              | public | Filter: `type`, `categoryId`, `tag`, `authorId`, `q`, `locale`. Only `published`. |
| `GET`  | `/content/{slug}`       | public | By slug in the `Accept-Language` locale; increments `view_count` asynchronously   |
| `GET`  | `/content/{id}/related` | public | Same category and overlapping tags                                                |
| `GET`  | `/teachers`             | public | Verified teachers only                                                            |
| `GET`  | `/teachers/{id}`        | public | Profile plus their published content                                              |
| `GET`  | `/categories`           | public | Full tree, translated                                                             |
| `GET`  | `/tags`                 | public | Ordered by `usage_count`                                                          |
| `GET`  | `/search`               | public | Across content + library via Meilisearch `multiSearch` — see below                |

#### Public cover (`cover`)

Optional on **`GET /content`** list items, **`GET /content/{slug}`** detail, and
**`GET /content/{id}/related`** list items (same list-item shape). Teacher profile
**`GET /teachers/{id}`** embeds the same list pagination and therefore the same optional
`cover` on each content row.

| Field      | Type    | Notes                                                                                                           |
| ---------- | ------- | --------------------------------------------------------------------------------------------------------------- |
| `cover`    | object  | Omitted unless `coverMediaId` points at a **`ready`** asset with at least one **sm**, **md**, or **lg** variant |
| `blurhash` | string? | Placeholder hash from processing; `null` when not computed                                                      |
| `variants` | array   | `{ label, format, url }` — **sm** / **md** / **lg** only (no **thumb**)                                         |

**Omission rules:** no `coverMediaId`; asset still **`pending`** or **`failed`**; or no
qualifying variant rows after processing. Clients keep using existing placeholders when
`cover` is absent; `coverMediaId` may still be present.

**URLs:** each `url` is a **public CDN variant URL** only —
`{S3_PUBLIC_BASE_URL}/objects/variants/{mediaId}/{label}.{format}`. Never the originals
bucket, never presigned upload URLs, never `GET /media/{id}` object keys.

### Content — authoring

| Method   | Path                                  | Auth                                                                       |
| -------- | ------------------------------------- | -------------------------------------------------------------------------- |
| `POST`   | `/content`                            | teacher — creates a `draft`                                                |
| `GET`    | `/content/mine`                       | teacher — own items, any status                                            |
| `GET`    | `/content/mine/{id}`                  | teacher + owner — item + translations w/ `bodyJson`                        |
| `PATCH`  | `/content/{id}`                       | teacher + owner                                                            |
| `PUT`    | `/content/{id}/translations/{locale}` | teacher + owner                                                            |
| `DELETE` | `/content/{id}/translations/{locale}` | teacher + owner — blocked for `original_locale`                            |
| `PUT`    | `/content/{id}/media`                 | teacher + owner — replaces the gallery, see below                          |
| `POST`   | `/content/{id}/submit`                | teacher + owner — `draft` → `in_review`                                    |
| `POST`   | `/content/{id}/publish`               | moderator — alias of the decide flow, see below                            |
| `POST`   | `/content/{id}/archive`               | teacher + owner — `409 REVISION_PENDING` if ANY revision is `in_review`    |
| `DELETE` | `/content/{id}`                       | teacher + owner — soft delete, SAME `409 REVISION_PENDING` gate as archive |

Body accepts `bodyJson` (ProseMirror) only. A request carrying `bodyHtml` is a `400`;
HTML is rendered server-side and is never an input (ADR-005).

On `link` marks, `href` may be `http:`, `https:`, a site-relative path, or `mailto:`.
Any other scheme (`javascript:`, `data:`, …) is rejected with `400` — same
allow-and-reject posture as disallowed node types (ADR-005).

`rejected --> draft: teacher edits` (`03-ARCHITECTURE.md` § 2's state diagram) — a
rejected item is not a dead end. `PATCH /content/{id}`,
`PUT /content/{id}/translations/{locale}` and `DELETE …/translations/{locale}` all accept
a `rejected` item, and the first successful write on it reopens it to `draft`;
`POST /content/{id}/submit` then works as normal from there.

`POST /content/{id}/submit` writes an `audit_log` row on every call —
`@Audited({ action: 'content.submitted', targetType: 'content', targetIdParam: 'id' })`,
actor is the submitting teacher — first submission and resubmission after a rejection
alike, since the handler has no branch that tells them apart.

`published --> in_review: teacher edits published item` (`03-ARCHITECTURE.md` § 2, same
diagram) — the SAME three endpoints (`PATCH /content/{id}`,
`PUT /content/{id}/translations/{locale}`, `DELETE …/translations/{locale}`) also accept a
`published` item, but the write never touches the live `content_items`/
`content_translations` rows: it stages into a pending `content_revisions` snapshot instead
(one snapshot per pending edit — several calls before a decision merge into the same
snapshot rather than stacking several, serialized through a lock on the item's row so two
concurrent edits merge onto each other rather than one clobbering the other). These three
endpoints can also return `409 ALREADY_DECIDED` on a `published` item (Opus review round
2, finding 6) — the retry-loss path: the pending revision this write's baseline was merged
against was claimed by a moderator's decision, TWICE in a row, while the write itself
retried once against a freshly-decided baseline. Rare — it needs the edit and the decision
to race twice — but a genuinely reachable outcome, not a bug if seen; a client can simply
retry the write, which will stage cleanly against whatever the moderator just decided.

The SAME three endpoints can also return `400 VALIDATION_FAILED` with `{ path: 'status',
code: 'NOT_EDITABLE' }` on a `published` item (Opus review round 3, finding 4) — the
sibling race, in the OTHER direction: a concurrent `POST /content/{id}/archive` or
`DELETE /content/{id}` won the same `content_items` row lock first and moved the item off
`published` before this write's own locked re-check ran (`ContentRepository
#stagePublishedEdit`'s JSDoc — the lock makes this race SAFE, not impossible: exactly one
side wins it, and the loser gets a clean, immediate error instead of a stray revision
landing under archived/deleted content). Same posture as `ALREADY_DECIDED` above — rare,
genuinely reachable, not a bug; there is nothing to retry, since the item really is no
longer editable through this path.

The response for a successfully staged edit is the item exactly as it was before the call
(`status` still `published`, every field still its live value). **There is
currently no read-back of the staged edit for the authoring teacher** — `GET
/moderation/content/{id}/diff` exists (§ Moderation (admin panel) below) but is
moderator-only; a teacher cannot see their own pending edit reflected anywhere until it is
decided. Future work, not covered by this task.
The pending revision surfaces in `GET /moderation/queue` like any other `content`
candidate, and a moderator's decide flow (below) either swaps its snapshot into the live
rows (approve) or discards it, leaving the live item untouched either way (reject).

`published --> archived: teacher or moderator` (`03-ARCHITECTURE.md` § 2, same diagram),
and the soft-delete `DELETE /content/{id}` alongside it — both are refused with `409
REVISION_PENDING` while ANY `content_revisions` row for the item is `in_review`, first
submissions included (owner ruling, 2026-08-30, widened 2026-08-30 Opus review round 2):
not only a published-edit revision blocks the two, but also the item's OWN
first-submission revision if it is archived or deleted while still `in_review` awaiting its
first decision. Either way the author waits for the moderator's decision before archiving
or deleting, so a revision is never orphaned under content no decide endpoint can reach
again — the consequence for the teacher is that a mid-review item cannot be archived or
deleted until it is decided. The check runs inside the archive/delete transaction itself,
locking the `content_items` row first (the SAME lock, in the SAME order, the published-edit
staging path above takes — race-safe against a concurrent edit slipping a fresh `in_review`
revision in between the check and the write, in either direction) — not a separate
read-then-write pre-check.

`/content/{id}/publish` is an **alias of `POST /moderation/content/{id}/approve`**
(owner ruling, 2026-08-29 — not a separate "interim door" any more, now that
`moderation_reviews` exists): same `in_review` → `published` transition and
`published_at`, but it also writes the `moderation_reviews` row, the `content.approved`
notification and an audit-log entry, exactly as calling the moderation endpoint directly
would. Its response is the `ModerationReview` shape (§ Moderation below), not a content
item — re-fetch via `GET /content/mine/{id}` for the updated item, which also carries
`latestReview` (see the paragraph below).

For a `published` item with a pending edit revision, `/content/{id}/publish` (and `POST
/moderation/content/{id}/approve`/`reject`) decide THAT revision instead: `content_items
.status` never leaves `published` for this path, so there is no `in_review` → `published`
transition to log — only the swap (approve) or discard (reject) described above, plus the
same `moderation_reviews` row, notification and audit-log entry as any other decision.

`GET /content/mine/{id}` additionally returns `latestReview: { decision, reason,
createdAt } | null` — the most recent `moderation_reviews` decision for this item, so its
author can read why it was rejected (or that it was approved) without access to the
moderation queue. `null` for an item never yet decided.

#### Gallery (`content_media`) — deferred from Phase 2, written 2026-08-30

`PUT /content/{id}/media` — teacher + owner, **`draft`/`rejected` only**, same editable
window `assertEditable` already enforces for every other content mutation
(`400 VALIDATION_FAILED`, `{ path: 'status', code: 'NOT_EDITABLE' }` otherwise). Same
reopen rule too: a successful call against a `rejected` item flips it back to `draft`
first, per the state diagram cited above.

**Published items' galleries are frozen for MVP** (owner ruling, 2026-08-30) — there is
no revision integration for gallery edits this phase. This mirrors the limitation
`PUT /paths/{id}/items` already documents for learning paths ("no revision flow for paths
this phase"): `content` itself has a revision flow for its translations, but a gallery
attached post-publish would bypass moderation entirely, so it isn't allowed at all yet,
not silently un-reviewed.

**Replacement-style — one endpoint, one transaction**, not a separate attach / detach /
reorder trio. The request body is the full desired gallery; the server deletes and
re-inserts every `content_media` row for this `content_id` inside one transaction, the
same `PathsRepository#replaceItems` pattern `PUT /paths/{id}/items` already uses for an
identical reason: `content_media`'s primary key is `(content_id, media_id)`, not
`(content_id, sort_order)`, so there is no in-place reorder to make atomic — a
delete-then-reinsert is simplest. **`sortOrder` is never client-supplied** — like
`putPathItemsRequestSchema`, it is the array's index at write time, not a request field.

```json
// PUT /content/{id}/media
{
  "items": [
    { "mediaId": "0192b2e0-...-000000000010", "caption": { "uz": "Bino old tomoni" } },
    { "mediaId": "0192b2e0-...-000000000011" }
  ]
}
```

Each `mediaId` must be a `ready` `media_assets` row **owned by the caller** — the exact
check `PATCH /content/{id}`'s `coverMediaId` already makes, reusing its field-level
codes under `400 VALIDATION_FAILED`: `{ code: 'INVALID_MEDIA' }` (asset exists but isn't
owned by the caller), `{ code: 'MEDIA_NOT_READY' }` (asset is `pending`/`failed`). An
unknown `mediaId` — no `media_assets` row at all — is `404 NOT_FOUND`, same as an unknown
`contentId`. One field code is new, minted here because nothing existing fits: `{ path:
'items', code: 'DUPLICATE_MEDIA_ID' }` when the same `mediaId` appears twice in one
request — `content_media`'s primary key would otherwise turn that into a raw constraint
violation instead of a clean `400`. All of these are **field-level** codes inside the
existing `VALIDATION_FAILED` catalogue entry, not new top-level error codes — no
catalogue, `error-code.ts`, or i18n changes needed for any of them (`resolveDomainError`
never translates `details.fields[].code`, only the outer `code`).

`caption` is optional per item and defaults to `{}` — it is `content_media.caption`
verbatim, the house per-locale JSONB map `04-DATA-MODEL.md` § 4 already documents
("captions never searched, never slugged, never queried by locale," hence JSONB, not
translation rows). Allowed keys are the three `locale_code` values (`uz`, `ru`, `en`); any
other key is `400 VALIDATION_FAILED`. Every key is optional — a caption may name one
locale, all three, or none. **It is returned to readers exactly as stored, not resolved
to one locale server-side.** Choosing a display locale and falling back (requested locale
→ `uz` → `ru` → `en` → no caption shown) is left to the client, spelled out here because
it deliberately differs from `title`/`summary` on `ContentDetailResponse`, which the
server does resolve to one locale — those are real per-locale rows with a documented
fallback chain (`resolveContentTranslation`); a gallery caption is optional decoration on
an already-resolved item, not a second parallel translation problem worth resolving
server-side.

Response: `{ "gallery": ContentGalleryItem[] }` — same hydrated shape the two read
surfaces below use, freshly computed from the write.

**Read surfaces — no separate `GET`.** `gallery: ContentGalleryItem[]` hydrates onto the
two existing single-item reads, ordered by `sort_order` ascending:

- `GET /content/mine/{id}` (teacher + owner)
- `GET /content/{slug}` (public, and therefore only ever a `published` item)

| Field       | Type    | Notes                                                                                                    |
| ----------- | ------- | -------------------------------------------------------------------------------------------------------- |
| `mediaId`   | string  | uuid                                                                                                     |
| `sortOrder` | integer | position, ascending — redundant with array order, kept for parity with `PathItem.sortOrder`              |
| `blurhash`  | string? | `null` when not computed                                                                                 |
| `variants`  | array   | `{ label, format, url }` — **sm**/**md**/**lg** only, same rule and same CDN URL shape as public `cover` |
| `caption`   | object  | the stored per-locale map, verbatim (see above)                                                          |

**Omission rule:** an attached row whose asset is not yet `ready`, or has no qualifying
`sm`/`md`/`lg` variant, is dropped from the array entirely — the same "omitted, not
half-rendered" rule `cover` already uses (§ Public cover above). This is **deliberately
identical on both reads**, unlike `cover` (raw `coverMediaId` on authoring, hydrated
`cover` object only on public): a teacher editing a draft sees the same "what's actually
servable" picture of their gallery that a visitor will see once it publishes, rather than
a set of ids they'd have to cross-reference against `GET /media/{id}` one at a time.

No new visibility logic is needed beyond what each endpoint already enforces:
`GET /content/mine/{id}` already 404s/403s for a non-owner before gallery hydration runs
at all, and `GET /content/{slug}` already 404s for anything not `published` — an
unpublished item's `content_media` rows are therefore never reachable through the public
route, full stop, not because of anything gallery-specific.

### Search

**`GET /search?q=&type=&categoryId=&tag=&limit=&cursor=`** — public, rate-limited to
30/min. Queries Meilisearch, then **hydrates the hits from Postgres** and re-checks
visibility before responding (ADR-002). Results are never returned straight from the
index.

```json
{
  "data": [
    {
      "kind": "content",
      "id": "0192…",
      "type": "post",
      "title": "…",
      "summary": "…",
      "slug": "…",
      "locale": "uz",
      "highlight": "…<em>kitob</em>…"
    },
    { "kind": "library", "id": "0192…", "itemType": "law", "title": "…", "url": "…" }
  ],
  "meta": {
    "nextCursor": "eyJvIjo0MH0",
    "hasMore": true,
    "totalHits": 137,
    "degraded": false
  }
}
```

`meta.degraded` is the field clients must handle. When Meilisearch is unreachable the API
falls back to a Postgres trigram query over titles and sets `"degraded": true` — results
are title-only and poorly ranked, and the UI should say so rather than pretend. **Search
never returns a 500 because the index is down**; if it does, the circuit breaker is not
wired and that is a bug.

`highlight` is present only in non-degraded responses.

### Media

| Method | Path                   | Auth         | Notes                                                                   |
| ------ | ---------------------- | ------------ | ----------------------------------------------------------------------- |
| `POST` | `/media/upload-intent` | auth         | Returns `{ mediaId, uploadUrl, expiresIn }`; requires `Idempotency-Key` |
| `POST` | `/media/{id}/complete` | auth + owner | Enqueues `media.process`                                                |
| `GET`  | `/media/{id}`          | auth + owner | Status and variant list                                                 |

The client `PUT`s the file to `uploadUrl` (MinIO) directly. Bytes never pass through the
API process.

### Library

| Method   | Path            | Auth                                                                    |
| -------- | --------------- | ----------------------------------------------------------------------- |
| `GET`    | `/library`      | public — filter by `itemType`, `categoryId`, `contentLocale`, `q`       |
| `GET`    | `/library/{id}` | public                                                                  |
| `GET`    | `/library/mine` | teacher — own submissions, any status, cursor-paginated                 |
| `POST`   | `/library`      | teacher — enters `in_review`; `409 DUPLICATE_LIBRARY_URL` on collision  |
| `PATCH`  | `/library/{id}` | teacher + owner, or moderator — moderators may set `status` in the body |
| `DELETE` | `/library/{id}` | teacher + owner, or moderator                                           |

A moderator's `PATCH /library/{id}` moving an `in_review` item's `status` to
`published` or `rejected` routes through the moderation decide flow internally (owner
ruling, 2026-08-29 — same reasoning as `/content/{id}/publish`'s alias, above): it also
writes the `moderation_reviews` row, the `content.approved`/`content.rejected`
notification and an audit-log entry, same as `POST
/moderation/library_item/{id}/approve`\|`reject` would. `rejected` requires `reason`
(≥10 chars) in the same PATCH body, mirroring `POST /moderation/{targetType}/{id}/reject`
— `409 ALREADY_DECIDED` if the item is no longer `in_review` by the time it commits.

**Every other `status` value a moderator sends is checked against a whitelist, not
written directly** (owner ruling, 2026-08-30 — closes a laundering hole two reviewers
found: before this whitelist, ANY `status` value from ANY current status wrote directly
with no transition check at all, so a moderator who is also an item's own author could
route around the `SELF_MODERATION_FORBIDDEN` ban above in two `PATCH` calls —
`{ status: 'archived' }` from `in_review` first, skipping `decide()` entirely with no
`moderation_reviews` row, then `{ status: 'published' }` from `archived`, skipping it
again — ending with their own item published and no review ever recorded). The ONLY two
transitions this route may write directly, mirroring `PathsService#patchPath`'s own
`INVALID_TRANSITION` gate, are exactly the two edges `03-ARCHITECTURE.md` § 2's state
diagram places OUTSIDE `decide()`'s ownership: `published → archived` and
`archived → published` (restore). Every other `status`/current-status combination —
`in_review → archived` (the laundering attempt's first step) included — is `400
VALIDATION_FAILED` with `{ path: 'status', code: 'INVALID_TRANSITION' }`, checked before
any field on the same PATCH body is written. **Identity transitions are rejected too** —
`{ status: 'published' }` sent while the item is already `published` is the same `400
INVALID_TRANSITION`, not a silent no-op that echoes the current status back.

**`GET /library/mine` closes the P7-T16 gap** (owner ruling, 2026-08-30, P7-T16b): the
authenticated teacher's own library submissions, every status included (`in_review`,
`published`, `rejected`, `archived` — library items never have a `draft` status; `POST
/library` enters `in_review` directly), cursor-paginated the same way `GET /library`
already is (`createdAt`/`id` cursor, `limit`/`cursor` query, `Accept-Language` or
`?locale=` resolves the returned `title`/`description`, same three-step fallback contract
as every other library read — `GET /content/mine` returns every locale instead because a
content item's authoring surface edits per-locale translations directly; a library
item's `PATCH` writes the same `translations` record shape it was created with, so there
is no analogous "edit one locale" step to support here). Each row is
`libraryDetailResponseSchema` extended with two fields no public read may carry: `status`
(`ContentStatus`) and `latestReview: { decision, reason, createdAt } | null` — the most
recent `moderation_reviews` decision for that item, `null` before its first decision,
reusing `contentLatestReviewSchema` unchanged (same shape `GET /content/mine/{id}` and
`PUT /tests/{id}/questions` already return). This is why the gap noted at P7-T16 — "adding
`latestReview` to `GET /library/{id}` would leak a moderation decision to any caller, not
just the submitting teacher" — no longer blocks it: `/library/mine` is owner-scoped by
construction (`WHERE submitted_by = caller`, soft-deleted items excluded), so nothing
public gains new fields; `GET /library/{id}` itself is untouched.

Batched, not per-row: one `moderation_reviews` query keyed by
`(target_type = 'library_item', target_id IN (…page item ids…))`, picking the latest row
per `target_id` by `created_at`, mirrors `ModerationRepository#findLatestReviewRevisionNos`
(same shared-table `target_id` ambiguity it already guards against) and
`ContentRepository#findLatestReview`'s per-item ownership pattern — never N+1 queries for
a page of N items.

**No `GET /library/mine/{id}` single-item read** — considered and deliberately not added.
The two precedents that motivate the `/mine/{id}` shape elsewhere both have a REASON to
exist beyond "read one row already visible in the list": `GET /content/mine/{id}` hydrates
`bodyJson`/`gallery` for the rich-text editor, and `PUT /tests/{id}/questions` doubles as
`GET /tests/{id}` because no other authoring read for a test exists at all. A library
item's `/mine` list row already carries every field its own `PATCH` request body can
change (`libraryDetailResponseSchema`'s full field set, plus `status`/`latestReview`) —
there is no richer single-item shape behind it to justify a second endpoint, and nothing
in the web client today (`notifications-list.component.ts`) reads a notification's
`payload.targetId` as a deep link for ANY target type yet, `content` included — so "a
future notification deep-link" is not yet a real caller either. Revisit if either
changes.

### Assessment — authoring

| Method             | Path                                   | Auth                                              |
| ------------------ | -------------------------------------- | ------------------------------------------------- |
| `POST` / `GET`     | `/question-banks`                      | teacher                                           |
| `POST` / `GET`     | `/question-banks/{id}/questions`       | teacher + owner                                   |
| `PATCH` / `DELETE` | `/questions/{id}`                      | teacher + owner                                   |
| `POST`             | `/question-banks/{id}/import`          | teacher + owner — CSV/XLSX, `multipart/form-data` |
| `GET`              | `/question-banks/{id}/import/template` | teacher + owner — downloads the XLSX template     |
| `POST` / `GET`     | `/tests`                               | teacher                                           |
| `PATCH`            | `/tests/{id}`                          | teacher + owner                                   |
| `PUT`              | `/tests/{id}/questions`                | teacher + owner — sets the pool                   |
| `POST`             | `/tests/{id}/submit`                   | teacher + owner — `draft` → `in_review`           |
| `POST`             | `/tests/{id}/publish`                  | moderator — alias of the decide flow, see below   |

Test lifecycle mirrors content, `rejected --> draft: teacher edits` included: `PATCH
/tests/{id}` and `PUT /tests/{id}/questions` both accept a `rejected` test, and the first
successful write on it reopens it to `draft`; `POST /tests/{id}/submit` then works as
normal from there. The teacher **submit**s a `draft` into `in_review`; a moderator
**publish**es `in_review` → `published`. Pool size (`422 POOL_TOO_SMALL`) and translation
completeness (`422 MISSING_TRANSLATION`) are enforced on **submit** and re-checked on
**publish** when the same rules still apply.

`/tests/{id}/publish` is an **alias of `POST /moderation/test/{id}/approve`** — same
reasoning and same response shape (`ModerationReview`, not `TestAuthoringItem`) as
`/content/{id}/publish`'s alias above (owner ruling, 2026-08-29).

`PUT /tests/{id}/questions`'s response (`testAuthoringDetailResponseSchema`) additionally
returns `latestReview: { decision, reason, createdAt } | null` — the most recent
`moderation_reviews` decision for this test, same shape as `GET /content/mine/{id}`'s
field of the same name (owner ruling, 2026-08-30, P7-T16, mirroring the T4a precedent).
`null` for a test never yet decided. This is the teacher's only POOL-and-translations
detail read for a test — there is no separate `GET /tests/{id}`, so the pool-replace
response doubles as it. The same field flows through to `GET /moderation/test/{id}`
(§ Moderation below) since that route reuses `testAuthoringDetailResponseSchema`
unchanged.

`testAuthoringItemSchema` — `GET /tests`'s list rows, and also the shape `POST /tests`,
`PATCH /tests/{id}` and `POST /tests/{id}/submit` return — carries the same
`latestReview: { decision, reason, createdAt } | null` field (owner ruling, 2026-08-30,
P7-T18 scope amendment, reusing `contentLatestReviewSchema` exactly like the T16 embed
above; `testAuthoringCoreFields` now declares it once for both this schema and
`testAuthoringDetailResponseSchema` to share). This closes a gap the first pass of
P7-T18 surfaced and reported rather than worked around: `PUT /tests/{id}/questions` is a
WRITE that reopens a `rejected` test to `draft` as part of its own success — its
response can never show `status: 'rejected'` alongside `latestReview` in the same call,
so a teacher could not see why their test was rejected before making an edit. `GET
/tests` has no such write-coupling, so a still-`rejected` row's `latestReview` is visible
on cold open, before the teacher touches anything — the web assessment editor's
bootstrap now reads it from there. Resolved with one batched `moderation_reviews` query
per list page (`AssessmentRepository#findLatestReviewsForTestIds`), "latest per test"
resolved in application code, not a per-row lookup — the same "one query for the page,
latest-per-target in JS" shape `ModerationRepository#findLatestReviewRevisionNos` already
uses for the moderation queue's `revisionNo`.

**Question create and update** — `POST /question-banks/{id}/questions` and
`PATCH /questions/{id}` carry all locales in one request (Option A): no per-locale
translation routes. **`translations[]`** holds question copy only — each entry has
`locale`, `prompt`, and optional `explanation`. Type-specific fields sit at the **question
level**, not inside each translation: for choice types, **`options[]`** with `isCorrect`
and nested **`translations[]`** (`locale`, `text`) per option; for `short_answer`,
**`shortAnswerKeys[]`** with `matchMode` (`exact` | `contains` | `regex`) and `key`.

**Bulk import** — the downloadable XLSX template defines one row per question, one locale
per row (v1). Columns: `type`, `difficulty`, `points`, `locale`, `prompt`, `explanation`,
`option_a` … `option_d`, `correct`, `short_answer`, `match_mode`. The template ships with
2–3 example rows.

| Column       | Values / notes                                                                |
| ------------ | ----------------------------------------------------------------------------- |
| `type`       | `single_choice` \| `multi_choice` \| `true_false` \| `short_answer`           |
| `correct`    | Letter(s) for choices, e.g. `a` or `a,c`; for `true_false`, `true` or `false` |
| `match_mode` | `exact` \| `contains` \| `regex` — used when `type` is `short_answer`         |

Import returns a per-row report rather than failing the whole file. Row-level `code`
values appear **only** in that report body — they are not part of the HTTP `ErrorCode`
catalogue above.

Report row codes: `MISSING_TYPE`, `INVALID_TYPE`, `MISSING_PROMPT`, `NO_CORRECT_OPTION`,
`TOO_MANY_CORRECT`, `MISSING_OPTIONS`, `INVALID_SHORT_ANSWER`, `INVALID_MATCH_MODE`,
`INVALID_DIFFICULTY`, `INVALID_POINTS`, `INVALID_LOCALE`, `INSERT_FAILED`.

```json
{ "imported": 47, "failed": 3, "errors": [{ "row": 12, "code": "NO_CORRECT_OPTION" }] }
```

**`GET /tests/{testId}/analytics`** — aggregate results for a teacher's own test: pass
rate, average score, and per-question difficulty, built from the attempts the test has
collected. Auth: the owning teacher.

It closes the last Phase 5 gap: a teacher who authored a test had no way to see how it
actually performed until an aggregate view existed over its attempts. This is a read
over `attempts` data but it lives in the authoring surface, not § Assessment — taking a
test, because the caller is the teacher who owns the test, not a student taking it.

**Authorization is the plain rule from § Authorization above, not the attempts
carve-out.** `@Auth('teacher')` plus an ownership check on `tests.author_id` via the
existing `assertTestOwner` helper. A test that does not exist returns `404 NOT_FOUND`. A
test that exists but is owned by another teacher returns `403 NOT_OWNER` (§ Authorization,
lines 58 and 167 of this doc). The existence-opaque `404` a wrong owner gets on an
attempt is a carve-out scoped to attempts specifically (owner ruling, 2026-08-09) and does
**not** extend to a test, which is teacher-owned content like any other. A non-owner
teacher can therefore tell a test that exists from one that does not — by design, here;
see the precedence table below.

`200`:

```json
{
  "testId": "0192…",
  "attemptsGraded": 42,
  "attemptsPassed": 30,
  "passRatePercent": 71.43,
  "averageScorePercent": 68.2,
  "questions": [
    {
      "questionId": "0192…",
      "prompt": "…",
      "timesPresented": 42,
      "timesAnswered": 40,
      "timesCorrect": 25,
      "correctRatePercent": 62.5
    }
  ]
}
```

**Which attempts count — and why this is the sharp edge.** Only attempts with status
`submitted` or `expired` enter ANY aggregate. `attempt_answers.is_correct` is **nullable**
(`backend/src/db/schema/attempts.schema.ts:119`) and is written only at grading, so an
`in_progress` attempt has NULL marks on every answer. Counting those rows makes every
unfinished attempt read as a wall of wrong answers and understates every question's
difficulty. `abandoned` attempts are excluded too — they have no score
(`04-DATA-MODEL.md` § 7, `graded_has_score` does not constrain that status). The field is
named `attemptsGraded`, not `attemptsTotal`, precisely so the denominator cannot be
misread.

**Rates are null, never zero, when their denominator is zero.** A test with no graded
attempts returns `attemptsGraded: 0`, `attemptsPassed: 0`, `passRatePercent: null`,
`averageScorePercent: null`, `questions: []`, with status `200` — a new test having no
attempts is normal, not an error. `0` would read as "everyone failed", which is a
different and false claim.

**`correctRatePercent` is over `timesAnswered`, not `timesPresented`.** Dividing by
presentations conflates difficulty with time pressure: a question late in a timed test
would look hard merely because students ran out of time before reaching it. Both counts
are reported so that signal stays visible as `timesPresented - timesAnswered`.
`correctRatePercent` is `null` when `timesAnswered` is 0.

**Questions presented but never answered still appear**, with `timesAnswered: 0` and
`correctRatePercent: null` — same reasoning as `GET /attempts/{attemptId}/review` below,
which surfaces unanswered questions through `attempt_questions LEFT JOIN attempt_answers`
because grading writes no `attempt_answers` row for them. Omitting them would silently
make the array shorter than the paper.

**`prompt` is a SAMPLE, not canonical.** Attempts snapshot their questions
(`04-DATA-MODEL.md` § 7), so two attempts can hold different wordings of the same
`question_id` if a teacher edited the question between them. The prompt shown here is
taken from the most recently started graded attempt that presented that question — it is
a sample for identification, not the current live question text.

**Ordering:** hardest first — `correctRatePercent` ascending, rows with a `null` rate
last, `questionId` as a stable tiebreak. Not paginated: the array is bounded by the
paper's length, not by attempt volume.

Precedence, in order:

| Test state                                 | Response                   |
| ------------------------------------------ | -------------------------- |
| test does not exist                        | `404 NOT_FOUND`            |
| test exists, `author_id` is not the caller | `403 NOT_OWNER`            |
| otherwise                                  | `200` with the shape above |

This endpoint reads `attempt_answers.is_correct` — the STUDENT's own mark, not an answer
key, and safe here because every row it reads belongs to an attempt already filtered to
`submitted`/`expired` (AGENTS.md hard rule 3 protects the correct answer, not a student's
own recorded result). It never reads `question_options.is_correct`,
`short_answer_keys.*`, `question_translations.explanation`,
`attempt_question_options.is_correct` or `attempt_question_answer_keys.answer_norm` /
`.answer_text` — none of those are needed to aggregate pass rate and per-question
difficulty over marks already assigned.

### Assessment — taking a test

This is the correctness-critical surface (ADR-007). Full shapes, not just paths.

**`POST /tests/{testId}/attempts`** — teacher-authored rules are enforced here: publish
status, availability window, `max_attempts`, pool size (`422 POOL_TOO_SMALL` — the pool
counts only `questions.is_active = true` rows, see `04-DATA-MODEL.md` § 6), and the
one-active-attempt constraint.

`201`:

```json
{
  "attemptId": "0192…",
  "testId": "0192…",
  "attemptNo": 1,
  "startedAt": "2026-08-04T10:00:00Z",
  "deadlineAt": "2026-08-04T10:30:00Z",
  "serverTime": "2026-08-04T10:00:00Z",
  "pointsPossible": 20,
  "questions": [
    {
      "attemptQuestionId": "0192…",
      "type": "single_choice",
      "sortOrder": 1,
      "pointsPossible": 1,
      "prompt": "…",
      "translationFallback": false,
      "options": [
        { "id": "0192…", "text": "…" },
        { "id": "0192…", "text": "…" }
      ]
    }
  ]
}
```

Note what is **absent** and must stay absent: `isCorrect` on any option, `explanation` on
any question, and any answer key. This is enforced in the repository layer and asserted by
an integration test (`01-OVERVIEW.md` DoD #5).

`questions[].translationFallback` (response-conventions rule 4) is per question, not one
flag for the whole paper: each question's `prompt` is resolved for the attempt's own
locale independently, so one question can fall back to another locale while its neighbour
does not. Frozen at attempt start alongside `prompt` (`04-DATA-MODEL.md` § 7) — resume
returns the same frozen value, not a value recomputed against the live translation table.

`serverTime` is returned so the client can compute clock skew and render an honest
countdown. The client's clock is never the authority.

**`PUT /attempts/{attemptId}/answers/{attemptQuestionId}`**

```json
{ "selectedOptionIds": ["0192…"], "textAnswer": null }
```

`204` on success. Writes only ever land on an `in_progress` attempt whose deadline has not
passed; which rejection a caller gets is fixed by this precedence, checked in order:

| Attempt state                                    | Response                      |
| ------------------------------------------------ | ----------------------------- |
| not the caller's attempt                         | `404 NOT_FOUND`               |
| `expired` or `abandoned`                         | `410 ATTEMPT_DEADLINE_PASSED` |
| `submitted`                                      | `409 ATTEMPT_NOT_IN_PROGRESS` |
| `in_progress`, past the server-computed deadline | `410 ATTEMPT_DEADLINE_PASSED` |

`expired` and `abandoned` both answer with the deadline code, not the status code, on
purpose. `attempts.sweep` is what flips a timed-out attempt to `expired`, or to `abandoned`
when it ran past its deadline but could not be graded (`04-DATA-MODEL.md`'s definition of
`abandoned`) — either way the student is the same timed-out student, and must be told the
same thing whether or not the sweep has ticked yet: before the sweep runs the attempt still
reads `in_progress` but the deadline re-check alone already returns 410; after the sweep
runs, the status guard must return the identical 410, not 409. The sweep changes when the
status flips, never what the student is told.

The deadline is re-checked on every write from the server clock, never from a client-sent
time. Answers may be overwritten freely until submit — the same `attemptQuestionId` upserts
in place, never appends a second row.

The shape is validated against the frozen question type before anything reaches the
database (owner ruling, 2026-08-09) — `400 VALIDATION_FAILED` with one `details.fields`
entry per offending rule:

- `single_choice` / `true_false`: `selectedOptionIds` has at most one entry.
- `selectedOptionIds` may not contain a duplicate id.
- `textAnswer` must be `null` for every type except `short_answer`.
- `textAnswer` is at most 2000 characters when present, counted in UTF-16 code units
  (`String.prototype.length`) — a codepoint outside the Basic Multilingual Plane (e.g.
  most emoji) costs 2 units, not 1. Over-length reports
  `{ path: 'textAnswer', code: 'TOO_BIG' }`, aggregated in the same `400
VALIDATION_FAILED` as any other offending rule above — a too-long `textAnswer` sent to a
  type that also forbids `textAnswer` outright reports BOTH `TOO_BIG` and
  `INVALID_FOR_TYPE` (owner ruling, 2026-08-11). **This bound is implemented**:
  `AttemptsAnswersService.validateAnswerShape` (`backend/src/attempts/attempts-answers.service.ts`)
  enforces it using `TEXT_ANSWER_MAX_LENGTH`, exported from
  `packages/contracts/src/attempts.ts` (T6-C) as the single source of the number. The
  bound is inclusive — exactly 2000 is accepted.
- `short_answer` must have an empty `selectedOptionIds` — it freezes no options.
- every remaining id in `selectedOptionIds` must be one of the frozen options for THIS
  `attemptQuestionId` (not a different question, not a different attempt).

The last rule is the only one that needs a database read, so it is checked separately and
**only once the shape rules above have all passed**. A request that violates both — say a
`single_choice` answer carrying two ids, one of them foreign — reports `TOO_MANY_OPTIONS`
first and `INVALID_OPTION` only on the next attempt. This is the one place the "list every
offending field at once" rule above is bounded, and it is bounded deliberately: the
membership read is skipped entirely for a request already known to be malformed.

**`GET /attempts/{attemptId}`** — resume after refresh or device switch. Returns the same
shape as start, plus the answers already recorded, and re-derives remaining time from
`deadlineAt` and `serverTime`. Status-agnostic by design: an attempt already `submitted`,
`expired` or `abandoned` still resumes with `200` and the identical frozen paper — the
response shape carries no grading result regardless, so there is nothing to protect by
refusing the read. A later task must not narrow this to `in_progress` only, or "helpfully"
extend it with review data — either would need its own decision, not a silent side effect.
That decision has since been taken, and it went the other way: review data lives on its own
endpoint, `GET /attempts/{attemptId}/review` below (owner ruling, 2026-08-11). Resume stays
exactly as described here.

**`POST /attempts/{attemptId}/submit`** — requires `Idempotency-Key`. Grades in one
transaction, writes `point_events` only on a PASS (`04-DATA-MODEL.md` § 7, "The
`point_events` award"), enqueues certificate rendering if earned.

`200`:

```json
{
  "attemptId": "0192…",
  "status": "submitted",
  "scorePercent": 85.0,
  "pointsAwarded": 17,
  "pointsPossible": 20,
  "passed": true,
  "pointsEarned": 10,
  "certificateCode": "K7H2M9QX4T3B",
  "newBadges": [{ "slug": "first-pass", "name": "First Pass" }],
  "review": [
    {
      "attemptQuestionId": "0192…",
      "prompt": "…",
      "yourAnswer": ["0192…"],
      "correctAnswer": ["0192…"],
      "isCorrect": true,
      "pointsAwarded": 1,
      "explanation": "…"
    }
  ]
}
```

This `review` array and `GET /attempts/{attemptId}/review` are the **only** two places
correct answers and explanations are ever returned, and both only once the attempt is
graded. Both apply the identical reveal gate — see § The reveal gate below, which is
normative for this array too: a `correctAnswer`/`explanation` that gate withholds is
omitted here, and the response carries scores alone. `pointsEarned` is
always `0` when `passed` is `false` — no `point_events` row, no points
(`04-DATA-MODEL.md` § 7, "The `point_events` award"). `packages/contracts/src/attempts.ts`
makes the field required, so a controller must send `0` explicitly rather than omit it.

**`certificateCode` and `newBadges` on a REPLAY** (owner ruling, 2026-08-29, closing the
gap this paragraph used to leave open once T7 wired badges/certificates into grading).
`certificateCode` is STABLE across a replay: `CertificatesService#issueForAttempt` is
idempotent (`(user_id, test_id, attempt_id)` unique, `ON CONFLICT DO NOTHING`), so calling
it again on a replay re-reads the SAME row rather than minting a second one — the field is
therefore re-derived on every call that returns a `200` result body over a passing,
certificate-granting attempt (submit precedence table rows 2 and 5), first submit or
replay alike, and reports the same code either way — on a transient re-derivation failure, the `200` response may omit `certificateCode`, though the award itself is durable and `GET /me/certificates` is the recovery source. The code is never different, only possibly absent. `newBadges` is NOT re-derived: it is
always `[]` on a replay, whatever the ORIGINAL call newly awarded.

**Row 4 does not carry `certificateCode`/`newBadges` at all — it carries no body**
(owner ruling, 2026-08-29, correcting this paragraph after a reviewer caught the award
chain being skipped there entirely). A fresh grading write into `expired` that passes
(row 4) still runs the full badges/certificate/enqueue chain — `AttemptsPostGradingService
.runAfterFreshPass`, the same one row 5 runs — as a SIDE EFFECT, so the durable rows exist
and `GET /me/badges` / `GET /me/certificates` see them; the `410` response itself carries
no result body either way, by design, so there is no `certificateCode` field to derive on
that path. A row-3 replay of an already-`expired` attempt also returns `410` and heals
nothing further: the award chain already ran when the attempt was freshly graded, either
by row 4 or by the sweep (`04-DATA-MODEL.md` § 7, "the sweep must never be able to change
the outcome").

Automatic badge evaluation runs only for the call that actually performed the grading
write (never for a replay, which reuses an already-graded attempt), because
`BadgesEvaluationService#evaluateBadgesForUser` is not idempotent to re-ask in the same
sense a lookup is — re-running it does no harm to the ledger (`idempotent_award` still
holds), but "which badges were NEWLY awarded BY THIS CALL" is a fact about the call, not
about the attempt, and a replay is a second call. Clients that need the durable list read
`GET /me/badges`, which is unaffected by which submit call happened to trigger an award.

Submit checks the SAME attempt against exactly this precedence, in order — no row below
re-grades an attempt another row already graded:

| Attempt state                                  | Response                                                                  |
| ---------------------------------------------- | ------------------------------------------------------------------------- |
| not the caller's attempt                       | `404 NOT_FOUND`                                                           |
| `submitted`                                    | the ORIGINAL result, `200` — never re-graded                              |
| `expired` or `abandoned`                       | `410 ATTEMPT_DEADLINE_PASSED`, no score in the body, never re-graded      |
| `in_progress`, now > `deadline_at` + 10s grace | grade into `expired`, `410 ATTEMPT_DEADLINE_PASSED`, no score in the body |
| `in_progress`, otherwise                       | grade into `submitted`, `200` with the result shape above                 |

Row 1 is the same existence-opacity carve-out as the answer-write table above (§
Authorization, owner ruling 2026-08-09). Rows 2 and 3 exist specifically **so grading can
never run twice on one attempt** — this follows directly from the `score_percent`
immutability corollary (`04-DATA-MODEL.md` § 7), not from a new decision here: an
already-`submitted` or already-`expired`/`abandoned` attempt is short-circuited BEFORE row
4's late-submit grading path is ever reached. Without row 2, a late retry of an
already-graded attempt would fall into row 4 and grade it a second time — overwriting
`score_percent` on an existing row, which that corollary forbids outright, and re-inserting
into `point_events`, endangering the guarantee that a replayed submit awards points exactly
once (`04-DATA-MODEL.md` § 7 / § 8). That reasoning holds for SEQUENTIAL requests; two
submits that arrive concurrently on the same `in_progress` attempt both reach row 4/5
before either commits — see `04-DATA-MODEL.md` § 7, "The grading write is guarded against
concurrent submits, not only sequential ones", for the row-locking and conditional-update
guard that makes rows 2 and 3 hold under concurrency too. Row 4 is the only row that grades
an attempt currently `in_progress` past its deadline; row 5 is the only row that grades one
still on time. Every other row already has a result to return, or already has none to
compute.

Row 4 does not apply to an untimed test, where `deadline_at IS NULL`; such a submit falls
through to row 5 and is graded normally. The deadline comparison runs in application code,
not in SQL, so an explicit `deadlineAt !== null` guard is REQUIRED before the comparison:
in JavaScript `now > null` is `true` (`null` coerces to `0`), so an unguarded comparison
would treat every untimed attempt as past its deadline. `attempts-answers.service.ts:98`
already guards this way — `if (attempt.deadlineAt !== null && now > attempt.deadlineAt)`
— and row 4's implementation must mirror it.

Row 4's grading runs identically to row 5's — only the HTTP status and whether the body
carries a score differ (`04-DATA-MODEL.md` § 7: an expired attempt is graded, not zeroed).
Leaving the attempt `in_progress` for the sweep to grade later instead of taking row 4 here
would let `one_active_attempt_per_test` lock the student out of the test until the sweep
next ticks — grading it inline avoids that.

Replaying the same `Idempotency-Key` on a still-`in_progress` attempt lands on row 5 twice
and returns the identical `200` body both times; once the attempt has actually moved to
`submitted`, row 2 covers the same replay instead. Repeat submits are a network reality,
not an error, either way.

**This endpoint stores no idempotency record at all** (decided 2026-08-23 with the submit
task, closing the deferral this paragraph used to carry). The header is required and
validated as a `uuid`, then discarded. Replay safety here is STRUCTURAL rather than cached:
the precedence table above already makes a second submit return the first result — row 2
reads the original body back off the graded attempt — and `point_events.idempotent_award`
(`04-DATA-MODEL.md` § 8) makes a re-grade award nothing. A stored key would be a second
source of truth for a guarantee the grading transaction already provides, and two sources
can disagree. That also answers row 4's `410` path, which this paragraph previously left
open: nothing is persisted on any path, so there is no record to write or to omit.

This is deliberately NOT what `POST /media/upload-intent` does. That endpoint DOES persist a
Redis-backed key record, because it has no ledger to replay from — a second upload intent
would otherwise mint a second `mediaId`. Same header, same requirement, different mechanism.
The difference is whether the underlying write is already idempotent; do not "fix" the
inconsistency by adding a key store to submit.

**`GET /attempts/{attemptId}/review`** — the per-question review of a GRADED attempt. Auth:
the owning student.

It exists because `POST .../submit` was the only source of review data, and a student who
runs out of time can never reach it: the sweep grades their attempt into `expired`, and a
submit on an `expired` attempt is `410`, permanently (submit precedence table, row 3). Their
attempt carries a real score — `graded_has_score` requires one (`04-DATA-MODEL.md` § 7) —
and before this endpoint there was no way for them to ever see what they got wrong. Phase 5's
**Done when** bar requires a per-question review, so that gap blocked the phase for every
timed-out student (owner ruling, 2026-08-11).

`200` — the same per-entry shape as submit's `review` array, and nothing else from submit's
body:

```json
{
  "attemptId": "0192…",
  "status": "expired",
  "scorePercent": 85.0,
  "pointsAwarded": 17,
  "pointsPossible": 20,
  "passed": true,
  "review": [
    {
      "attemptQuestionId": "0192…",
      "prompt": "…",
      "yourAnswer": ["0192…"],
      "correctAnswer": ["0192…"],
      "isCorrect": true,
      "pointsAwarded": 1,
      "explanation": "…"
    }
  ]
}
```

It deliberately does NOT carry `pointsEarned`, `certificateCode` or `newBadges`. Those
describe what submit AWARDED at grading time — a one-time event — not what the attempt
scored. Repeating them on a re-readable endpoint invites a client to treat a second read as
a second award. Points, certificates and badges are read from `/me/points`,
`/me/certificates` and `/me/badges`.

Questions the student never answered appear in `review` with an empty `yourAnswer` and
`pointsAwarded: 0`, derived from `attempt_questions LEFT JOIN attempt_answers` — grading
writes no row for them (`04-DATA-MODEL.md` § 7, "Unanswered questions get no
`attempt_answers` row"), so the join, not a stored row, is what makes them visible.

Precedence, in order:

| Attempt state            | Response                                                     |
| ------------------------ | ------------------------------------------------------------ |
| not the caller's attempt | `404 NOT_FOUND` — same rule as every other attempts endpoint |
| `in_progress`            | `409 ATTEMPT_NOT_GRADED`                                     |
| `abandoned`              | `409 ATTEMPT_NOT_GRADED`                                     |
| `submitted` or `expired` | `200` with the shape above                                   |

Ownership is checked FIRST and answers `404`, never `403`, so the API cannot confirm that an
attempt id exists to someone who does not own it (owner ruling, 2026-08-09 — § Errors).
`abandoned` shares `in_progress`'s code because it means the same thing to a student: no
result. It is the sweep's escape hatch for an attempt it could not grade, and
`graded_has_score` does not constrain it, so its `score_percent` may be `NULL`
(`04-DATA-MODEL.md` § 7) — there is nothing to review.

This endpoint reads `attempt_question_options.is_correct`,
`attempt_question_answer_keys.answer_text` and `question_translations.explanation`. That is
allowed **only** because it is unreachable for an `in_progress` attempt, which the
precedence table above enforces before any such read is issued. `AGENTS.md` hard rule 3
forbids these columns in anything serving an in-progress attempt — the status check is what
makes this endpoint not that, so the check must come before the read, not alongside it.
Note it reads `answer_text`, the human-readable key, never `answer_norm`, which is a marking
key and unreadable as prose (`04-DATA-MODEL.md` § 6).

#### The reveal gate

Normative for both `POST .../submit`'s `review` array and `GET .../review`. `tests.reveal_answers`
is an `answer_reveal` enum with three values, and all three are honoured (owner ruling,
2026-08-11 — `after_test_closes` had never been ruled on before):

| `reveal_answers`    | `correctAnswer` and `explanation` are included when…      |
| ------------------- | --------------------------------------------------------- |
| `after_submit`      | always, once the attempt is graded                        |
| `after_test_closes` | `tests.available_to IS NOT NULL AND now() > available_to` |
| `never`             | never                                                     |

The gate covers `correctAnswer` and `explanation` only. `isCorrect`, `pointsAwarded`,
`scorePercent` and `passed` are the student's own result, not the answer key, and are
returned under all three settings — including `never`.

**`after_test_closes` with `available_to IS NULL` never reveals.** `available_to` is
nullable, so a test can be set to reveal "after it closes" and then given no closing date; a
test that never closes never reveals, and the outcome is identical to `never`. The
alternative — treating a missing end date as "already closed" — would reveal immediately and
hand a teacher who explicitly chose `after_test_closes` the exact opposite of the setting
they picked, which is the worse failure of the two: it leaks an answer key early, and it
does so silently. Anything gated on `available_to` compares against server time, never a
client-supplied one (`AGENTS.md` hard rule 4).

### Scoring and gamification

| Method         | Path                                    | Auth                                                                            |
| -------------- | --------------------------------------- | ------------------------------------------------------------------------------- |
| `GET`          | `/me/stats`                             | auth — points, streak, counts                                                   |
| `GET`          | `/me/points`                            | auth — the `point_events` ledger, paginated                                     |
| `GET`          | `/me/attempts`                          | auth — attempt history                                                          |
| `GET`          | `/me/badges`                            | auth                                                                            |
| `POST`         | `/badges/{id}/award`                    | teacher — manual award only, `kind='manual'` badges, body `{ userId, reason? }` |
| `GET`          | `/me/certificates`                      | auth                                                                            |
| `GET`          | `/me/bookmarks`                         | auth                                                                            |
| `PUT`/`DELETE` | `/me/bookmarks/{targetType}/{targetId}` | auth                                                                            |
| `GET`          | `/leaderboard`                          | public — `scope=global\|category\|teacher`, `period=all_time\|monthly\|weekly`  |

**`POST /badges/{id}/award`** — manual award by a teacher (owner ruling, 2026-08-28).
Allowed only for `kind='manual'` badges; targeting a `kind='automatic'` badge is `400
BADGE_NOT_MANUAL` — a teacher cannot hand-award a badge whose whole point is the rule
that gates it. Allowed only for an active badge; targeting a badge with `is_active =
false` is `400 BADGE_INACTIVE` (owner ruling, 2026-08-29) — automatic evaluation already
skips inactive badges (`listActiveAutomaticBadges`), and manual award blocks the same
state rather than letting a teacher hand out a badge the catalogue has retired.
Idempotent: `user_badges (user_id, badge_id)` is `UNIQUE`, so a second
award of the same badge to the same user is a no-op that returns the existing row
rather than `409`. `points_reward > 0` inserts one `point_events` row
(`source_type='badge'`), guarded by the same `idempotent_award` constraint that protects
automatic awards — see `04-DATA-MODEL.md` § 8 for the rule shapes and the automatic
evaluator this endpoint deliberately bypasses. `@Audited` (`action: 'badge.award'`,
`targetType: 'badge'`) writes an `audit_log` row on every call — actor is the awarding
teacher, target is the badge.

`GET /me/stats`'s `totalPoints` is a signed integer — a `penalty` `point_events` row can
drive a user's sum below zero, and the response reports that honest total rather than
clamping it (owner ruling, 2026-08-29).

`GET /me/stats`'s `rank` is the caller's own rank in the GLOBAL / `all_time`
`leaderboard_entries` partition (owner ruling, 2026-08-29) — the same materialised value
`GET /leaderboard?scope=global&period=all_time` would show for this user, read directly by
`(scope, scopeId, period, userId)` rather than by paging the board to find oneself.
Nullable: `null` when the caller has no row in that partition yet (no points, or the
hourly materialisation job hasn't run since their first points). Unlike `GET /leaderboard`,
this read applies no `user_profiles.status = 'active'` filter — a caller reading their own
rank always sees their own materialised value as-is.

**`totalPoints` and `/leaderboard`'s `rank` run on different clocks and may briefly
disagree** (owner ruling, 2026-08-29): `totalPoints` moves on the per-submit
`scoring.rebuild` enqueue, which reflects a fresh `point_events` row almost immediately,
while `rank` only moves once `leaderboard_entries` is next materialised — debounced (up to
60s, subject to the active-run caveat below) or, on the floor, the next hourly tick. A
user can therefore see their own updated `totalPoints` before the leaderboard reflects the
attempt that earned it; this is by design, not a bug to reconcile.

**`GET /leaderboard`** — public, no auth required, cursor-paginated. Reads the
`leaderboard_entries` cache (`04-DATA-MODEL.md` § 8); it never computes a ranking live.

- **`scope`** — `global` (no `scopeId`), `category` or `teacher` (`scopeId` required — the
  category or test-author id the board is scoped to). `scope=category`/`teacher` without a
  `scopeId`, or a `scopeId` on `scope=global`'s query shape, is `400 VALIDATION_FAILED`;
  the query is a discriminated union on `scope` in `packages/contracts`, so this is a
  structural parse failure, not a service-layer check.
- **`period`** — `all_time`, `monthly` or `weekly`. **Calendar periods in UTC** (owner
  ruling, 2026-08-29): `monthly` is the current UTC calendar month
  (`date_trunc('month', now())` truncated in UTC regardless of server timezone),
  `weekly` is the current **ISO week** (Monday 00:00 UTC start — Postgres's own
  `date_trunc('week', …)` convention), `all_time` has no lower bound. An event one second
  before a boundary belongs to the previous period and drops out of `monthly`/`weekly` on
  the next materialisation, while still counting toward `all_time` forever.
- **Attribution** — `global` sums **every** `point_events` row for a user in the period
  (badges, manual grants, penalties included; a plain signed `SUM`, so a user with more
  penalties than awards can rank negative). `category` and `teacher` sum **only**
  `point_events` rows with `source_type = 'test_attempt'`, joined
  `point_events.source_id → test_attempts.id → tests.category_id` (or `tests.author_id`
  for `teacher`) — a badge or manual grant never moves a category/teacher board. A user
  appears in a given `(scope, scopeId, period)` only if they have at least one qualifying
  event in it; an empty partition is `200` with an empty page, not `404`. Because `global`
  and `category`/`teacher` sum different subsets of `point_events`, **a user's `global`
  total is not the sum of their `category`/`teacher` totals** — a client must not assume
  otherwise.
- **Ranking** — `RANK()` over `points DESC` within the partition: tied scores share a
  rank (`1, 1, 3`, never `1, 2, 3`) and there is no secondary tiebreaker on `points` —
  ties are ties. Negative-sum users are still ranked, at the bottom.
- **Visibility** — only accounts with `user_profiles.status = 'active'` appear (owner
  ruling, 2026-08-29): a suspended or soft-deleted account is filtered out at READ time,
  after `rank` has already been computed by the materialisation job, so the visible rank
  sequence can show gaps (e.g. `1, 3` with no `2`) once such an account is excluded — that
  is accepted, not a bug. The account's certificates are a different artifact and still
  verify.
- **Pagination** — cursor identity is `(rank, userId)` ascending within the partition,
  not `computedAt` (`04-DATA-MODEL.md` § 8, "`/leaderboard` cursor identity" — the table
  has no primary key and `rank` alone is not a total order once `RANK()` produces ties).
  Rows tied on `rank` are DISPLAYED in `userId` ascending order, and that display order is
  the same order the cursor comparison walks — the two are coupled by construction, not by
  coincidence: an `ORDER BY` changed independently of the cursor comparison (e.g. adding a
  tiebreaker on `points`) would skip or repeat rows across pages.
- **Response rows** — `rank`, `points`, `userId`, `displayName`, `computedAt`.
  `displayName` is `auth_user.name`, hydrated at read time (join, not stored on the row —
  the same source `CertificatesRepository.findDisplayName` reads for the same purpose, in
  the separate certificates module); it is never absent because `leaderboard_entries.user_id`
  cascades on `auth_user` deletion, so a row can only exist for a user that still exists.
  `computedAt` is per-row: one hourly job run writes every row in one transaction, so in
  practice every row from the same materialisation carries the same instant, but the
  contract makes no promise that separate rows share it.
- **Materialisation** — an hourly repeatable job recomputes every
  `(scope, scopeId, period)` partition from `point_events`/`test_attempts`/`tests` with
  set-based SQL and swaps the whole table (`DELETE` + `INSERT` in one transaction) rather
  than patching rows in place, so a user whose qualifying events age out of a period (e.g. `weekly`
  rolling over) disappears from that partition on the next run instead of leaving a stale
  row. The job is idempotent — re-running it against unchanged source data reproduces the
  same rows. Post-grading enqueues a debounced `leaderboard.materialise` run so a fresh
  attempt shows up before the next hourly tick: a fixed `jobId`
  (`LEADERBOARD_MATERIALISE_DEBOUNCE_JOB_ID`) plus a 60s delay collapse any number of
  submits inside the window into ONE pending run. **"Before the next hourly tick" is the
  common case, not a universal guarantee** (owner ruling, 2026-08-29): BullMQ's dedup on a
  fixed `jobId` also matches an ALREADY-ACTIVE run of that id, not only a pending/delayed
  one, so a pass that lands while a materialise job is mid-execution is absorbed into that
  in-flight run's dedup and enqueues nothing new — it surfaces on the NEXT hourly tick
  instead, same as if the debounce had not fired at all. The hourly job remains the floor —
  cheap and safe to run ad hoc regardless of the debounced enqueue's health.

### Certificates

| Method | Path                          | Auth                          | Notes                                                  |
| ------ | ----------------------------- | ----------------------------- | ------------------------------------------------------ |
| `GET`  | `/certificates/{id}/download` | auth + holder                 | 302 to a signed MinIO URL, 5 min TTL                   |
| `POST` | `/certificates`               | teacher                       | Issue by hand to a student; requires `Idempotency-Key` |
| `POST` | `/certificates/{id}/revoke`   | teacher (issuer) or moderator | Reason required                                        |
| `GET`  | `/certificates/verify/{code}` | **public**                    | The whole point of a certificate                       |

**`POST /certificates`** — manual issue, teacher only. Requires `Idempotency-Key`
(`<uuid>`, same header convention as `POST /media/upload-intent` — § Request
conventions); replaying a key with the SAME body returns the ORIGINAL certificate, not a
second one. This is the only replay protection manual issue has — the `(user_id, test_id,
attempt_id)` DB unique that protects the auto-issue path deliberately does not cover this
path, since a manual issue carries `test_id`/`attempt_id` `NULL`.

The stored idempotency record also carries a hash of the request body (owner ruling,
2026-08-29). Replaying the same key with a DIFFERENT body is `409 IDEMPOTENCY_KEY_REUSED`
— the second caller's certificate is never issued. This is a deliberate divergence from
`POST /media/upload-intent`, whose idempotency store keys on `Idempotency-Key` alone with
no body hash; manual issue names a specific student by id in the body, so silently
returning the first call's certificate for a differently-bodied replay would hand teacher
B's (or a retried, edited) request teacher A's earlier certificate instead of erroring.

`expiresAt`, when given, must be strictly in the future of the server clock at request
time — `expiresAt <= now` (including exactly `now`) is `400 VALIDATION_FAILED` with
`{ path: 'expiresAt', code: 'MUST_BE_FUTURE' }`, never a certificate issued pre-expired.

```json
{
  "userId": "0192…",
  "title": "Constitutional Law — Foundations",
  "templateId": "0192…"
}
```

`userId` and `title` (free text, becomes `title_snapshot`, capped at 200 characters —
Phase 6 T8 fix pass) are required. `templateId` is optional and defaults to the system
default template; `expiresAt` is optional and otherwise `null`. **There is no `reason` field.** This row used to read "Issue by hand to
a student, with a reason", but `certificates` (`04-DATA-MODEL.md` § 8) has no column to
hold one — `revocation_reason` exists only for the revoke path below. That sentence was
aspirational, not a pinned contract; this commit corrects it rather than adding a schema
column or silently accepting-and-discarding a field a caller might reasonably expect to
be kept. `testId`/`attemptId` are `NULL` and `scorePercent` is `NULL` on a manually
issued certificate; `issuedBy` is the calling teacher. Response is the created
certificate, the same shape `GET /me/certificates` returns.

**`POST /certificates/{id}/revoke`** — teacher (issuer) or moderator, `reason` required.
Response is the certificate's current state (same shape as `GET /me/certificates`),
`200`. **A second revoke is an idempotent no-op**, not a `409`: it returns `200` with the
certificate's current state, and the FIRST revocation's `revokedAt`/`revocationReason`
are never overwritten by a later call — including one with a different reason or from a
different allowed caller.

`revocationReason` is holder-visible: `GET /me/certificates` returns it to the holder of
a revoked certificate (owner ruling, 2026-08-29). Moderators and teachers must write a
reason they are comfortable with the student reading. It is omitted from the public `GET
/certificates/verify/{code}` response — a verifier only sees `valid: false`.

**`GET /certificates/{id}/download`** — `404 NOT_FOUND` for a wrong holder, the same
existence-opaque carve-out attempts use (§ Authorization above), not `403 NOT_OWNER`. If
`pdf_media_id` is `NULL` — rendering has not run yet (the `certificate.render` worker
usually finishes within seconds of issuance; `04-DATA-MODEL.md` § 8's "`certificate
.render` worker" note covers the enqueue and its 15-minute catch-up backstop), or the
certificate was revoked before it was ever rendered and never will be — the response is
`409 CERTIFICATE_NOT_RENDERED`, not a `404` and not an empty redirect.

**`GET /certificates/verify/{code}`** — unauthenticated, rate-limited, deliberately
minimal. Crockford confusables are folded before lookup: `I`/`i`/`L`/`l` → `1`, `O`/`o` →
`0`; a code containing `U`/`u` is invalid input and treated as not found, since no real
code ever contains it (`03-ARCHITECTURE.md` § 5 — the alphabet excludes `I`/`L`/`O`/`U`
altogether). `citext` alone buys case-insensitivity; it does not fold the
visually-confusable letter/digit swap a person reading a certificate aloud, or off a
low-resolution print, is likely to make.

```json
{
  "code": "K7H2M9QX4T3B",
  "valid": true,
  "holderName": "Aziza Karimova",
  "title": "Constitutional Law — Foundations",
  "issuerName": "Prof. B. Rakhimov",
  "scorePercent": 85.0,
  "issuedAt": "2026-08-04T10:30:00Z",
  "expiresAt": null,
  "revokedAt": null
}
```

A revoked certificate returns `200` with `"valid": false` and `revokedAt` set — never
`404`. A verifier needs to learn that a code _was_ issued and has since been revoked;
returning "not found" would let a revoked certificate look like a typo.

**A certificate past `expiresAt` also verifies `"valid": false`, but `revokedAt` stays
`null`** — `expiresAt` in the response is what explains the invalidity (owner ruling,
2026-08-29). Revocation is the only thing that ever sets `revokedAt`; `valid` is computed
from the server clock at verify time, `revoked_at IS NULL AND (expires_at IS NULL OR
expires_at > now())`, never a client-sent time.

Fields come from the `*_snapshot` columns, so the response is exactly what was true at
issue time (`04-DATA-MODEL.md` § 8).

### Learning paths

| Method | Path                                                     | Auth                                              |
| ------ | -------------------------------------------------------- | ------------------------------------------------- |
| `GET`  | `/paths` / `/paths/{slug}`                               | public                                            |
| `GET`  | `/paths/{id}/progress`                                   | auth — computed, never stored                     |
| `GET`  | `/paths/mine`                                            | teacher — own paths, any status, cursor-paginated |
| `POST` | `/paths` · `PATCH /paths/{id}` · `PUT /paths/{id}/items` | teacher + owner                                   |
| `POST` | `/paths/{id}/items/{itemId}/complete`                    | auth — student marks an item done                 |

**Published paths are immutable for MVP** (owner ruling, 2026-08-30). Once a path reaches
`published`, `PATCH /paths/{id}` and `PUT /paths/{id}/items` reject further edits — there
is no revision flow for paths this phase, unlike `content`/`library`/`tests`. This is
deliberate MVP scope, not an oversight.

**`GET /paths` / `GET /paths/{slug}` item titles fail closed.** Each `PathItem.title` is
hydrated from the referenced content/test's own translations, filtered to
`status = 'published' AND deleted_at IS NULL` on the target — the same visibility gate
every other public read in this doc applies. A `learning_path_items` row can reference a
target that is no longer published (edits are only blocked once the PATH itself is
published, not the items it points at) — such an item is still returned, but with
`title: ''`; its real title never reaches an unauthorized reader.

**Completions — how a `learning_path_items` row gets marked done** (owner ruling,
2026-08-30, P7-T9b — this task closes the "no documented writer" gap the T9 report
flagged). `learning_path_completions` (`04-DATA-MODEL.md` § 9) has exactly two writers,
one per `path_item_type`:

- **`test` items complete automatically.** The instant a student's attempt is graded into
  a PASS (`AttemptsPostGradingService.runAfterFreshPass`, `docs/03-ARCHITECTURE.md` § 1 —
  the same post-commit step that evaluates badges and issues a certificate, run strictly
  after the grading transaction commits, never inside it), every `learning_path_items` row
  on a **published** path that targets the just-passed test is completed for that student
  in one idempotent write. There is no student-facing endpoint for this — a `test` item
  cannot be marked complete through `POST .../complete` (below); it is `400
VALIDATION_FAILED` if tried.
- **`content` items complete on explicit student action** — `POST
/paths/{id}/items/{itemId}/complete`. Auth: any authenticated user (student and up — no
  role beyond a session). `404 NOT_FOUND` when `{id}` is not a **published** path (same
  fail-closed rule `GET /paths/{id}/progress` already applies — an unpublished path's
  items are not a thing a caller can complete) or when `{itemId}` does not identify a
  `learning_path_items` row belonging to `{id}`. `400 VALIDATION_FAILED` when `{itemId}`
  resolves but is a `test` item — the two rules above are exclusive, not "either writer,
  either type". **Idempotent**: replaying against an item the caller already completed is
  a no-op `200` returning the SAME row (`completedAt` from the FIRST call, unchanged) —
  same posture as `POST /badges/{id}/award`, since `learning_path_completions` primary-keys
  on `(user_id, path_item_id)` and the write is a plain `ON CONFLICT DO NOTHING`.

Both writers are idempotent for the same reason: a `point_events`-free feature like this
one has no ledger to double-post to, but a duplicate `INSERT` racing itself (a retried
request, or two published paths that happen to share the same test) must still resolve to
exactly one row per `(user_id, path_item_id)`, never an error.

**Why a published path can never lose a completion to `PUT /paths/{id}/items`'s
delete-then-reinsert** (closes the cascade risk `PathsRepository#replaceItems`'s own
comment flagged as latent pending this task): `learning_path_completions.path_item_id`
cascades on `learning_path_items` delete, and `replaceItems` is exactly a delete-then-
reinsert. The two rules above only ever write a completion against a path's CURRENT items
while that path is `published`. `replaceItems` itself only ever runs while the path is
`draft`/`rejected` (`PathsService#loadOwnedEditablePath`) — and `published` is a terminal
status for `learning_paths.status`: nothing in this codebase transitions a path OUT of
`published` (`PathsService#patchPath`'s status-transition guard rejects every PATCH once
`status = 'published'`, and `ModerationRepository#transitionPath` only fires `WHERE status
= 'in_review'`, so it can never touch an already-published row either). A path that has
ever accrued a completion is therefore a path `replaceItems` can never run against again —
not "unlikely", structurally unreachable. If a future task ever adds a way back from
`published` to `draft`/`rejected` (an unpublish/archive flow), it must re-open this
question before shipping.

**`GET /paths/mine` closes the P7-T21 gap** (owner ruling, 2026-08-30, P7-T21b): a
teacher who closes the browser tab mid-draft had no way back to an unpublished path —
`GET /paths` / `GET /paths/{slug}` are published-only, and `POST /paths` /
`PATCH /paths/{id}` only echo the row back at the moment of that one write. This is the
authenticated caller's own paths, every status (`draft`, `in_review`, `published`,
`rejected`), soft-deleted excluded, cursor-paginated on `createdAt`/`id` (`limit`/`cursor`
query, no `locale` — see below). Each row is `pathAuthoringItemSchema` (the same shape
`POST /paths`/`PATCH /paths/{id}` already return, full `translations[]` array, every
locale, not resolved to one) extended with two fields no public read may carry:
`latestReview: { decision, reason, createdAt } | null` — the most recent
`moderation_reviews` decision for the path, reusing `contentLatestReviewSchema` unchanged
(same shape `GET /library/mine`'s field of the same name already returns, P7-T16b) — and
`items: PathItem[]` — the path's current item list, same shape `GET /paths/{slug}`'s own
`items` field uses, so the builder can rehydrate a path's contents from one call without a
second round trip. No `?locale=` override: unlike `GET /library/mine`, which resolves one
locale per row because a library item's `PATCH` writes a whole-locale
`translations` record, `GET /paths/mine` returns every locale the same way
`GET /content/mine` does, because the path builder edits per-locale translations directly
(same reasoning `GET /library/mine`'s own doc paragraph gives for the opposite choice).

Batched, not per-row, for both added fields — never N+1 across a page: one
`moderation_reviews` query keyed by `(target_type = 'path', target_id IN (…page path
ids…))`, latest per `target_id` picked in application code and tie-broken by `id` when two
reviews share a `created_at` (the P7-T18 stricter shape, not P7-T16b's own version, which
lacked the tie-break — `AssessmentRepository#findLatestReviewsForTestIds`'s reasoning
applies unchanged: two reviews for the same target sharing a timestamp must resolve
deterministically, not "whichever the scan visited last"); and one `learning_path_items`
query for every path id on the page, title-hydrated through the SAME batched
content/test-title lookup `hydrateItemRows` already uses for a single path's items.

**`GET /paths/mine`'s embedded items inherit the same fail-closed title rule** documented
above for `GET /paths` / `GET /paths/{slug}`: a `learning_path_items` row targeting
content/a test that is not itself `published` renders with `title: ''` here too, even
though the caller owns the PATH. This is a known rough edge for the builder re-opening a
draft path built from the teacher's own still-draft content — not fixed by this task
(fixing it means widening `listContentTitles`/`listTestTitles`'s visibility gate for the
owner-scoped read specifically, a change to shared title-hydration behaviour outside this
task's scope) — flagged for whoever wires the builder's cold-open against this endpoint.

**No `GET /paths/mine/{id}` single-item read** — same reasoning `GET /library/mine`'s own
doc paragraph gives for the identical decision: a `/mine` list row here already carries
every field `PATCH /paths/{id}` can change, plus `latestReview` and the full `items[]`
list — there is no richer single-item shape behind it to justify a second endpoint.

### Moderation (admin panel)

| Method                  | Path                                                            | Auth                                                      |
| ----------------------- | --------------------------------------------------------------- | --------------------------------------------------------- |
| `POST`                  | `/me/teacher-application`                                       | auth — apply to become a teacher                          |
| `GET`                   | `/me/teacher-application`                                       | auth — the caller's latest application                    |
| `GET`                   | `/me/roles`                                                     | auth — the caller's own `user_roles` values               |
| `GET`                   | `/moderation/queue`                                             | moderator — unified across content, library, tests, paths |
| `GET`                   | `/moderation/{targetType}/{id}`                                 | moderator — full detail for one queue target, see below   |
| `GET`                   | `/moderation/content/{id}/diff`                                 | moderator — `{ live, pending }`, see below                |
| `POST`                  | `/moderation/{targetType}/{id}/approve`                         | moderator                                                 |
| `POST`                  | `/moderation/{targetType}/{id}/reject`                          | moderator — `reason` ≥ 10 chars, DB-enforced              |
| `GET`                   | `/moderation/applications`                                      | moderator — teacher applications                          |
| `POST`                  | `/moderation/applications/{id}/decide`                          | moderator                                                 |
| `GET`                   | `/moderation/reports` · `POST /moderation/reports/{id}/resolve` | moderator                                                 |
| `POST`                  | `/reports`                                                      | auth — file a report against a piece of content           |
| `GET`                   | `/me/notifications` · `POST /me/notifications/{id}/read`        | auth                                                      |
| `GET`                   | `/admin/users` · `POST /admin/users/{id}/roles` · `DELETE …`    | super_admin                                               |
| `GET`                   | `/admin/audit-log`                                              | super_admin                                               |
| `GET`                   | `/admin/stats`                                                  | moderator — platform dashboard                            |
| `GET`                   | `/admin/badges`                                                 | moderator — cursor-paginated, includes inactive badges    |
| `GET`                   | `/admin/categories`                                             | moderator — flat list, no pagination, includes inactive   |
| `GET`                   | `/admin/tags`                                                   | moderator — flat list, no pagination                      |
| `POST`/`PATCH`/`DELETE` | `/admin/categories`, `/admin/tags`, `/admin/badges`             | moderator                                                 |

**`GET /moderation/queue` ordering** (Opus review round 2, finding 9). Newest-first across
all four target types, merged into one page. For a `content` published-edit candidate the
sort key is the pending revision's `created_at` — when the edit was FIRST staged — not its
`updated_at` (when it was last touched by a later edit merging into the same revision): a
teacher's third small edit to an already-staged revision does not bump it back to the top
of the queue.

**Person summaries — `author`/`applicant`** (owner finding, 2026-09-13: "`/moderation`
shows `authorId` — show the author's full name or username; the moderation detail must
show author data correctly too. `/people/applications` shows `userId` — show the user's
full name or username"). `moderationQueueItemSchema`, `moderationDetailItemSchema` and
`teacherApplicationSchema` (`packages/contracts/src/people.ts`'s `personSummarySchema`,
`{ id, displayName }`) each gain a nested person block ADDITIVE to the existing raw id —
`authorId`/`userId` stay exactly as they were, nothing that already reads them breaks:

- `GET /moderation/queue` — each row keeps `authorId` and gains `author: personSummarySchema`
  for the SAME user the existing `authorId` names.
- `GET /moderation/{targetType}/{id}` — the response gains a top-level `author` sibling to
  `item`, for all four target types: `{ targetType, item, author }`. Deliberately NOT added
  inside `item` itself — `item` is the exact schema each target type's own authoring/public
  endpoint already returns (`contentMineDetailResponseSchema`, `testAuthoringDetailResponseSchema`,
  `libraryDetailResponseSchema`, `pathDetailResponseSchema`), and those schemas are shared
  with endpoints far outside moderation (`GET /content/mine/{id}`, `PUT
/tests/{id}/questions`, `GET /library/{id}`, `GET /paths/{slug}`); extending them would
  put a person summary on every one of those unrelated reads instead of only this one.
- `teacherApplicationSchema` — used by `POST /me/teacher-application`, `GET
/moderation/applications` and `POST /moderation/applications/{id}/decide` alike (this
  file's own header: "no secret field on this table, so one shape serves both") — gains
  `applicant: personSummarySchema` for the SAME user `userId` already names. On the
  self-apply response this is simply the caller's own summary.

**`displayName` rule.** `auth_user.name` (better-auth, `NOT NULL` at signup, ADR-003) —
the SAME source `CertificatesRepository.findDisplayName`, `LeaderboardReadRepository` and
`ContentRepository.listVerifiedTeachers`/`findVerifiedTeacherById` already read for the
identical "who is this user" purpose (this doc's own § Leaderboard "Response rows"
paragraph). No `user_profiles` first/last-name concatenation sits on top of it, since none
of this repo's existing `displayName` precedents use one either. Every `authorId`/`userId`/
`user_id` this task's four target tables (`content_items`, `tests`, `library_items`,
`learning_paths`) and `teacher_applications` carry references `auth_user.id` with
`onDelete: 'restrict'` (the first four — an author account can never be hard-deleted while
it still owns a row) or `onDelete: 'cascade'` (`teacher_applications.user_id` — the
application disappears with its applicant's account), so every one of these reads is
guaranteed a matching `auth_user` row; a lookup miss is treated as an invariant violation
(`500`), never a silent gap.

**Guaranteed non-empty (owner ruling, 2026-09-13).** `NOT NULL` alone does not stop
`auth_user.name` from being an empty or whitespace-only string — there is no CHECK
constraint enforcing non-blank. `ModerationRepository.findDisplayNames`/
`TeacherApplicationsRepository.findDisplayNames` both select `auth_user.email` in the same
query and fall back to its LOCAL PART (the substring before `@`) whenever
`name.trim().length === 0`. `personSummarySchema.displayName` is `z.string().min(1)`, not
a bare `z.string()`, so this is a contract-level guarantee, not merely a server-side
convention a future caller could accidentally violate.

**No `email` on `personSummarySchema`** (judgment call, this task). `GET /admin/users`
(`adminUserSchema`) is the only existing admin surface exposing `auth_user.email`
verbatim, and it is `super_admin`-only. Moderation and teacher-application surfaces are
`moderator`-scoped — a wider audience — so this task does not extend that exposure to
them; `personSummarySchema` carries `id`/`displayName` only. The email-derived fallback
string above is a display name synthesised from the local part, never the address itself.

**`GET /moderation/{targetType}/{id}`** (Phase 7 T4c — owner ruling, 2026-08-30, fills the
gap flagged when T11a's admin queue shipped with no detail read behind it: every existing
authoring/detail read is either owner-scoped — `GET /content/mine/{id}`, and there was no
single-test read at all — or published-only — `GET /library/{id}`, `GET /paths/{slug}`, so
a moderator could not see a queue entry's actual content before deciding). One polymorphic
route, following the same `{targetType}` path-param pattern the two decision endpoints
below already use, rather than four separately-named routes. `targetType` is one of
`content | library_item | test | path` (`moderationTargetTypeSchema`). Every status is
readable through this endpoint, not just `in_review` — a moderator reviewing a `content`
published-edit candidate, for instance, still needs to see the LIVE item (this route),
separately from the pending edit (`GET /moderation/content/{id}/diff`, below); and, for
`library_item`/`path`, this is now also fully true in a second sense (owner ruling below):
which status the fetched row is IN is visible in the response, not just fetchable
regardless of it. `404 NOT_FOUND` when the target does not exist, including soft-deleted
(every branch reads through the same deleted-row exclusion its own module's other reads
already use).

Response is `{ targetType, item }`, `item` composed from the SAME schema its own module
already serves to an authoring/public caller — no redeclared shape, no new projection:

- `content` → `contentMineDetailResponseSchema`, identical to `GET /content/mine/{id}`
  (translations with `bodyJson`, `latestReview`, `gallery`).
- `test` → `testAuthoringDetailResponseSchema`, identical to `PUT /tests/{id}/questions`'s
  response — `translations` plus `pool`, a flat list of question IDs with sort order and
  a points override. This shape never expanded a question's options or short-answer keys
  in the first place, so `question_options.is_correct`, `short_answer_keys.*` and
  `question_translations.explanation` (AGENTS.md hard rule 3) are structurally
  unreachable through it, not filtered out on this read.
- `library_item` → `libraryDetailResponseSchema`, identical to `GET /library/{id}` minus
  its `published`-only gate, `.extend({ status })`.
- `path` → `pathDetailResponseSchema`, identical to `GET /paths/{slug}` minus its
  `published`-only gate, `.extend({ status })`. Item titles inside `items` still resolve
  only for a `published`, non-soft-deleted target (`PathsRepository#listContentTitles`/
  `#listTestTitles`'s own fail-closed rule, unchanged by this task) — a path item pointing
  at a still-draft content item or test renders with `title: ''` on this read too, the
  same as it would on the public `GET /paths/{slug}` read this mirrors.

`content`/`test` already carry `status` as part of their own reused schema — no `.extend()`
needed for those two. `library_item`/`path` are `.extend({ status: contentStatusSchema })`,
**moderation-only** (owner ruling, 2026-08-30): `libraryDetailResponseSchema`/
`pathDetailResponseSchema` themselves stay unchanged — `GET /library/{id}` and `GET
/paths/{slug}` are both published-only reads with no reason to expose a status a reader can
only ever see one value of.

`library_item`/`path` resolve one translation locale, same as their existing detail reads
— but "as authored", not by `Accept-Language`: `uz → ru → en` fallback order with no
viewer-preference step, the same "a moderator reviews content as authored, not as it would
render for an arbitrary reader" rule `moderationQueueItemSchema`'s own JSDoc already states
for queue rows. `content`/`test` return every locale's translation, so no resolution choice
applies to them.

**`GET /moderation/content/{id}/diff`** (Phase 7 T4b — owner ruling, 2026-08-30, fills
the gap § Content — authoring's "no diff view" note used to flag). Moderator-only.
Returns `{ live, pending }` — two full content payloads, each `{ ...fields,
translations: [...] }` in the SAME shape, so the admin UI can diff them field-for-field
itself. **No server-side diff computation** — the response carries both full versions,
not a computed delta. `live` reads the current `content_items`/`content_translations`
rows, exactly like `GET /content/mine/{id}`. `pending` is the item's pending
`content_revisions` snapshot (`03-ARCHITECTURE.md` § 2's `published --> in_review:
teacher edits published item`) rendered through the same mapping, so the two payloads
line up field-for-field — including `bodyHtml` per translation, which comes straight from
the stored snapshot exactly as it was rendered and validated at staging time (ADR-005:
never re-rendered or re-derived on this read). **`pending` reflects the snapshot AS
STAGED at the time of this read** — if the teacher edits again before a moderator
decides, a later call to this endpoint reflects that later edit, not what was shown on an
earlier call.

This endpoint covers ONLY the published-edit case — `03-ARCHITECTURE.md` § 2's `published
--> in_review: teacher edits published item`. `404 NOT_FOUND` in three cases, all using the
catalogue's existing entry rather than a new code (Opus review round 2, finding 10): the
content item does not exist (or is soft-deleted); the item is not currently `published` —
a first-submission `in_review` item has its OWN `content_revisions` row too, but it is not
a published edit and this endpoint never surfaces it; or the item is `published` but
currently has no pending `in_review` revision to diff against (nothing staged, or the
pending revision was already decided). `REVISION_PENDING` is not reused for any of these —
that code means the opposite, a pending revision blocking a DIFFERENT action (`POST
/content/{id}/archive`), not "there is nothing pending to diff."

**Role management** (Phase 7 T7 — delegated placement, owner ruling 2026-08-29). `GET
/admin/users` lists `auth_user` joined to `user_profiles` and each user's `user_roles`
row set, cursor-paginated newest-`auth_user.created_at`-first. `POST
/admin/users/{id}/roles` grants a role — `user_roles` primary-keys on `(user_id, role)`,
so granting a role the target already holds is an idempotent no-op, same posture as
`POST /badges/{id}/award`. **Granting `super_admin` is allowed with no extra guard** — a
super_admin may hand the role to any other user freely; only the two revoke-side rules
below constrain the role. `DELETE /admin/users/{id}/roles?role=` revokes a role — a role
the target does not hold is also an idempotent no-op, not a `404`. **Revoking `teacher`
also un-verifies the teacher profile** — owner ruling, 2026-08-29: `@Auth('teacher')`
gates on `teacher_profiles.status`, not `user_roles`, so a currently-`verified` profile
is set to `none`, not `rejected` (`verified_at`/`verified_by` cleared) in the SAME
transaction as the role delete, otherwise the role revoke would change nothing the
teacher can still do. `none` is deliberate: `rejected` means an application was refused,
and a demotion is not a refusal — the profile returns to the same value it held before it
was ever verified.

Two rules constrain revoking `super_admin`, checked in this order, both before any write:

1. **Self-revocation of one's own `super_admin` role is forbidden.** `409` is the wrong
   shape for it (nothing about the target's _state_ conflicts; the actor's _identity_
   does), so this is `403 CANNOT_REVOKE_OWN_SUPER_ADMIN` when `{id}` is the caller's own
   id and `role=super_admin`.
2. **Revoking the platform's LAST `super_admin` is forbidden**, regardless of who the
   caller or target is — `409 CANNOT_REMOVE_LAST_SUPER_ADMIN` (owner ruling, 2026-08-29).
   This is checked INSIDE `UsersRolesService.revokeRole`'s transaction, race-free against
   a concurrent revoke of a DIFFERENT super_admin: the check locks every `user_roles` row
   with `role = 'super_admin'` `FOR UPDATE` before counting, so two concurrent revokes —
   say A revokes B's `super_admin` while B concurrently revokes A's — serialise on that
   lock. Whichever transaction commits first removes its target; the second then re-reads
   the (now smaller) locked set and, if its own target is the only one left, is rejected
   instead of bringing the count to zero. Exactly one side of a mutual concurrent revoke
   ever wins. In practice the `409` is reachable ONLY as the losing side of exactly this
   race: in the sequential case, the sole remaining super_admin is the only account that
   can hold this endpoint's authorization at all, so a single caller trying to revoke the
   last super_admin is necessarily revoking their own role, and rule 1's `403` intercepts
   it first. Do not go looking for a plain HTTP integration test that reaches the `409`
   without concurrency — there isn't one to find.

Every other combination — a super_admin revoking their own non-`super_admin` role, or
revoking `super_admin` from a different user while at least one OTHER super_admin
remains — is unaffected by either rule. `04-DATA-MODEL.md` § 1's "every insert or delete
[to `user_roles`] writes an `audit_log` row — no exceptions" holds for both endpoints.
`GET /admin/audit-log` reads `audit_log` read-only, newest-`id`-first (a `bigserial` is
already a total, gap-free order — no secondary tie-break column needed).

**`GET /admin/badges`** (Phase 7 T8 — delegated placement, owner ruling 2026-08-30).
Moderator-only, cursor-paginated, same conventions as `GET /admin/users`: `limit`/`cursor`
query params, `{ data, meta }` response shape. **Includes inactive badges** — unlike `GET
/me/badges` (a student's own earned badges) there is no active-only filter here, since a
moderator managing the catalogue needs to see (and reactivate) a badge it has archived via
`PATCH … { isActive: false }` just as much as an active one. Ordered by `badges.slug`
ascending (`badges` carries no `created_at` column to sort newest-first by, and `slug` is
already `UNIQUE`, so it is both the ordering and the cursor's sole field — no tie-break
column needed, the same reasoning `GET /admin/audit-log` gives for `id` alone). Each row is
`badgeDefinitionSchema`, resolved to `Accept-Language` the same way `POST`/`PATCH
/admin/badges` resolve their own response.

**`GET /admin/categories`** (Phase 7 T12 — owner ruling 2026-08-30, mirrors the
`GET /admin/badges` precedent above). Moderator-only. **Includes inactive categories** —
same reasoning as `GET /admin/badges`: a moderator managing the catalogue needs to see
(and reactivate) a category it has deactivated (`PATCH … { isActive: false }`) just as
much as an active one. **No pagination** — `categories.depth`'s `max_depth <= 2` CHECK
(`04-DATA-MODEL.md` § 2) caps the tree at three levels, a small bounded set unlike
`users`/`audit_log`/`badges`, so this reuses the taxonomy module's OWN existing
precedent instead of `GET /admin/badges`'s cursor pagination: `GET /categories` and
`GET /tags` (§ Content — public reads, above) already return the standard `{ data, meta }`
collection envelope with `meta.hasMore` always `false` because neither ever actually
paginates. `GET /admin/categories` is `{ data, meta }` the same way, `meta.hasMore` always
`false`, no `limit`/`cursor` query params at all.

**Flat, not the nested tree `GET /categories` returns.** Each row is `{ id, parentId,
slug, depth, sortOrder, icon, isActive, translations }`, ordered by `sortOrder` then
`slug` (`TaxonomyRepository.listAllCategories`'s existing order, already used by the
write paths' own depth/descendant walks) — no `children` array. The admin UI builds its
own tree client-side from the flat set using `parentId` plus the `depth`/`sortOrder` each
row already carries; a second recursive tree shape, with a translation map repeated at
every nesting level, would only add structure the client does not need to be handed
pre-built. `translations` carries **every locale the category has a row for** — a
`Record<LocaleCode, { name, description }>`-shaped partial map, one entry per
`category_translations` row, `description` nullable exactly as the column is — unlike
`GET /categories`' single locale-resolved `name`/`description`, because the admin edit
form (`PATCH … { translations }`) edits every locale in one request and needs to know
what each one currently holds, including a locale that has no row at all (simply absent
from the map, not a null-filled placeholder).

**`GET /admin/tags`** (Phase 7 T12b — owner ruling 2026-08-30, same unit as
`GET /admin/categories` above, ruled together after a T11c review found a
fallback-resurrection bug that would have corrupted saved translations on BOTH taxonomy
admin screens). Moderator-only. Same shape philosophy as `GET /admin/categories`: flat
rows (tags have no parent/tree at all, so there is no `parentId` question to answer here
the way there is for categories), `{ id, slug, usageCount, translations }`, ordered by
`usage_count` desc then `slug` — `TaxonomyRepository.listTagsByUsageDesc`'s existing
order, already used by the public `GET /tags`. **No pagination**, same `{ data, meta }`
never-paginated envelope `GET /tags` (§ Content — public reads, above) already uses;
unlike categories, `tags` carries no structural cap (`04-DATA-MODEL.md` § 2's `max_depth`
CHECK is a categories-only constraint), so this extends the module's existing
never-paginated convention to the admin read as a deliberate owner ruling rather than a
size guarantee — a future revisit if the tag catalogue grows enough to need paging.
**No `isActive` filtering question either** — `tags` carries no such column at all, so
every tag is always in this list, unlike `GET /admin/categories`/`GET /admin/badges`.

`translations` carries **every locale the tag has a `tag_translations` row for** — `name`
only (tags have no `description` column, unlike categories) — built directly from the raw
rows, deliberately never through `resolveTagTranslation`'s uz → ru → en fallback. That
fallback is correct for the public `GET /tags`' single resolved `name`; it is wrong here,
because the admin edit form (`PATCH … { translations }`) uses this read as the current
value each locale's input starts from, and a borrowed string silently written back under
a locale that never actually had one would corrupt `tag_translations` — `PATCH` cannot
tell a genuine translation from a resurrected fallback once it lands in the table. The
T11c review found the same risk on the categories screen too (`GET /admin/categories`
above never resolves fallbacks for the same reason), which is why the two reads were
ruled as one unit.

**`GET /admin/stats`** (moderator). Every field is computed at request time, never a
stored/cached value (`AGENTS.md` hard rule 7) — see `packages/contracts/src/admin.ts`'s
`adminStatsResponseSchema` header comment for the exact per-field derivation this task
settled on, including the null-not-zero-on-empty-denominator pass rate (same rule
`GET /tests/{testId}/analytics`'s `passRatePercent` already uses) and the
`moderationQueueDepth` composition across the moderation queue's four `in_review` target
tables plus pending `teacher_applications` and open `reports`. **`users` is a partition**
(owner ruling 2026-08-31, phase-7/t29): `teachers` counts users holding the `teacher`
role, `students` is everyone else, and `total` always equals `students + teachers` — even
though `user_roles` rows stay additive in storage (a verified teacher keeps their
`student` row, `04-DATA-MODEL.md` § 1), this dashboard breakdown does not double-count
them.

**`POST /me/teacher-application`** (Phase 7 T2 — delegated placement, owner ruling
2026-08-29: this row did not exist before this task; `teacher_applications`,
`04-DATA-MODEL.md` § 3, was already normative). Body: `{ motivation, credentials,
subjectIds }`, matching the table's `NOT NULL` columns one for one — `packages/contracts`
enforces only non-emptiness, never an invented minimum length the schema does not pin.
`subjectIds` are `categories.id` values (owner ruling, 2026-08-30, P7-T20) — the same
taxonomy `content_items.category_id`/`tests.category_id` classify content under, `GET
/categories` for the picker; `subject_ids` carries no FK by original design
(`04-DATA-MODEL.md` § 1).
`409 TEACHER_APPLICATION_ALREADY_PENDING` when the caller already has a `pending` row
(`one_pending_application`, a partial unique index on `(user_id) WHERE status =
'pending'`). `409 TEACHER_ALREADY_VERIFIED` when the caller's `teacher_profiles.status`
is already `verified` — an already-verified teacher cannot apply again. `403
ACCOUNT_NOT_ACTIVE` when the caller's own `user_profiles.status` is not `active` (owner
ruling, 2026-08-29) — checked before the two `409`s above, since a suspended or
soft-deleted account cannot meaningfully apply at all. Response is the created
`teacher_applications` row (`status: 'pending'`).
Writes an `audit_log` row on every successful call —
`@Audited({ action: 'teacher.applied', targetType: 'teacher_application' })`, no route
`:id` to key `target_id` from, so `target_id` is `null` and the created application (with
its `id`) is captured in the row's `after` instead — same shape `POST /admin/badges`'
`badge.create` uses. `teacher.applied` sits in the same `teacher.` namespace as this
application's own decide-step action, `teacher.verified`, on `POST
/moderation/applications/{id}/decide`.

**`GET /me/teacher-application`** (owner ruling, 2026-08-29 — closes Opus review finding
m1). Returns the caller's LATEST `teacher_applications` row (newest `created_at`, `id`
DESC tie-break — the same order `GET /moderation/applications` sorts by), narrowed to
`{ id, status, reason, createdAt, reviewedAt }` (`meTeacherApplicationSchema`,
`packages/contracts/src/teacher-applications.ts`) — not the full shape `POST
/me/teacher-application` and `GET /moderation/applications` return, since the applicant
already has their own `motivation`/`credentials`/`subjectIds`; this endpoint answers
"where does my application stand", not "what did I submit". `id` IS kept, though: the
`application.approved`/`application.rejected` notifications carry `{applicationId}`, and
without `id` here a client cannot tell whether a notification still describes the
caller's LATEST application or a superseded one (e.g. rejected, then reapplied). `404
NOT_FOUND` when the caller has never applied. Self-scoped: there is no `id` path
parameter — the query is always `WHERE user_id = <caller>` — so one user's application is
never visible through another user's session.

**`GET /me/roles`** (owner-approved additive endpoint, owner ruling R1, 2026-08-31). Any
signed-in user (`@Auth()`, no role required) reads their own `user_roles` rows, values
only: `{ roles: [...] }` (`meRolesResponseSchema`, `packages/contracts/src/admin.ts`). A
user who holds no rows gets `{ roles: [] }`, never a `404` — the same empty-is-valid
posture `adminUserSchema.roles` already takes for a freshly signed-up student. No
pagination, no query params, no ordering pinned on the array. This exists so the web and
admin apps can render role-aware navigation without duplicating the role list the session
already implies; it is a read of `user_roles`, not a new source of truth for roles.

**Active-account gate on `POST /me/teacher-application` and `POST
/moderation/applications/{id}/decide`** (owner ruling, 2026-08-29 — closes Opus review
finding M1). Both require the SUBJECT account — the applicant — to have
`user_profiles.status = 'active'`. `POST /me/teacher-application` checks the caller's own
status and returns `403 ACCOUNT_NOT_ACTIVE` when it is `suspended` or `deleted`. `POST
/moderation/applications/{id}/decide` checks the targeted application's `user_id`, NOT
the moderator's own account, and returns `409 TEACHER_APPLICANT_NOT_ACTIVE` when the
applicant is no longer active — this is a state conflict on the application (its subject
changed status after the application was filed), not an authorization failure on the
moderator, so it sits in the `409` block next to `ALREADY_DECIDED` rather than the `403`
block; a `403` here would wrongly suggest the moderator lacks permission. The check runs
for either decision direction (`approved` or `rejected`) — a suspended or soft-deleted
applicant cannot be decided on at all until reactivated, so the moderator learns why the
decide failed rather than getting a generic authorization error.

**Self-moderation is forbidden** (owner ruling, 2026-08-30, after two reviewers
independently flagged the gap). `POST /moderation/{targetType}/{id}/approve`\|`reject`
refuses with `403 SELF_MODERATION_FORBIDDEN` when the acting moderator IS the target's own
author/submitter — `content_items.author_id`, `tests.author_id`,
`library_items.submitted_by`, `learning_paths.author_id` for the four target types
respectively. The check runs in `ModerationService#decide()` right after the target is
loaded, before the `status !== 'in_review'` gate (same ordering precedent as the two
`super_admin` revoke rules above, § Role management: an identity-based rule is checked
before a state-based one) — so it fires ahead of `ALREADY_DECIDED` too, and precedes every
decision-state write `decide()` itself makes: the target-table transition, the
`moderation_reviews` insert, and the notification. No partial DECISION ever lands on a
self-moderation attempt — and since `decide()` never returns on that path, the audit row
its CALLER would otherwise write on success (the `@Audited` decorator on the dedicated/
alias routes, or the explicit `audit.write()` call in `LibraryService#patchItem`/
`PathsService#patchPath` below) is never reached either; `decide()` itself does not write
the audit row on any path, decided or refused. It runs OUTSIDE `decide()`'s transaction:
author/submitter is set once at row creation on all four target tables and no write path
ever updates it afterwards, so there is no concurrent-author race for the check to miss.

This also covers every caller that reaches `ModerationService#approve`/`reject`
internally, not just the four `/moderation/{targetType}/{id}/approve`\|`reject` routes
themselves: `POST /content/{id}/publish`, `POST /tests/{id}/publish` (§ Content —
authoring, § Assessment — authoring), and the moderator-status branch of `PATCH
/library/{id}` and `PATCH /paths/{id}` (§ Library, § Learning paths) — both PATCH bodies
also accept `status: 'published'`\|`'rejected'` from a moderator, which
`LibraryService#patchItem`/`PathsService#patchPath` route through the same `decide()`
internally ("direct publish routes DELEGATE", the same precedent the first two routes
already establish). A teacher who is also a moderator cannot approve or reject their own
submission through any of these five surfaces — the transitions `ModerationService#decide()`
owns for the four `ModerationTargetType`s (`content`, `test`, `library_item`, `path`)
only. **`POST /moderation/applications/{id}/decide`** (teacher applications, § below) is a
structurally similar but ENTIRELY SEPARATE decide flow — a different service
(`TeacherApplicationsService`), a different table (`teacher_applications`), never routed
through `ModerationService` — so this ban does not cover it directly. The
application-decide path carries an identical, separately-checked `SELF_MODERATION_FORBIDDEN`
ban of its own — see the teacher-applications paragraph below.

**Residual — the moderator-PATCH bypass can still commit a field edit.**
`LibraryService#patchItem`/`PathsService#patchPath` apply any OTHER, non-status body field
(e.g. `sourceName`, `categoryId`) with their own write BEFORE calling into `decide()` — a
pre-existing ordering this task did not change (the write that can fail, e.g. a
duplicate-URL `409`, must run before the step that cannot be undone; see
`LibraryService#patchItem`'s own comment). So a self-moderating moderator PATCHing `{
status: 'published', sourceName: 'x' }` on their own `in_review` item gets the field edit
committed, THEN the `403 SELF_MODERATION_FORBIDDEN` — the decision itself never lands, but
the field edit does. A status-only body (no other field in the same request) commits
nothing before the refused decision, same as the four dedicated endpoints. Closing the
field-edit residual — e.g. also gating an ordinary field edit on a moderator's own
submission — is a follow-up, out of this ruling's scope.

**Self-moderation is forbidden on `POST /moderation/applications/{id}/decide`** (owner
ruling, 2026-08-30). Refuses with `403 SELF_MODERATION_FORBIDDEN` when the acting
moderator IS the targeted application's own `user_id` — a user who applied to teach, and
who separately holds the `moderator` role, cannot approve or reject their own
application. The check runs in `TeacherApplicationsService#decide()` right after the
application is loaded, before the `status !== 'pending'` fast-fail (same "identity check
before state check" ordering the two `super_admin` revoke rules use, § Role management) —
so it fires ahead of `ALREADY_DECIDED` too, and no partial write (role grant,
`teacher_profiles` upsert, or notification) ever happens on a self-decide attempt. It runs
OUTSIDE `decide()`'s transaction: `teacher_applications.user_id` is set once at row
creation (`apply`'s `insertApplication`) and no write path ever updates it afterwards
(`decide`'s own `UPDATE` only sets `status`/`reviewed_by`/`reviewed_at`/`reason`), so
there is no concurrent-applicant race for the check to miss.

**`changes_requested` semantics** (owner ruling, 2026-08-29). `moderation_decision` has
three values — `approved`, `rejected`, `changes_requested` — but the endpoint shape stays
the two rows above: `changes_requested` is a body option on `POST
/moderation/{targetType}/{id}/reject`, not a third endpoint. Mechanically it is
"reject, softer label": same `reason` ≥ 10 chars requirement, same status-machine
effect (the state diagram, `03-ARCHITECTURE.md` § 2, has one `in_review → rejected`
transition, not two — both decisions set the target's status to `rejected`; only the
teacher's subsequent edit moves it `rejected → draft` for resubmission), and the same
`moderation_reviews` insert with `decision` set from the body instead of hardcoded to
`'rejected'`. The two labels exist so a moderator can tell a teacher "needs work,
resubmit" apart from "rejected, done" without a second endpoint duplicating the reason
validation and audit-log wiring reject already has — `moderation_reviews.decision`
carries that softer signal for display; the target's `status` column does not.

**`POST /reports`** (Phase 7 T2 — this row did not exist before this task; `reports`,
`04-DATA-MODEL.md` § 9, was already normative). Body: `{ targetType, targetId, reason,
details? }`. `targetType` is one of `content | library_item | test | path` — the same
four types `GET /moderation/queue` unifies (derived, not pinned elsewhere in this doc;
reporting a teacher profile or another user directly is out of scope until an owner
ruling adds it). `reason` is free text — `reports.reason` carries no DB enum, so this
contract does not invent a fixed reason-category list either. Always `201` with the
created `reports` row (`status: 'open'`); a user may file more than one report against
the same target, there is no uniqueness constraint to stop them.

**Notification `payload` shapes** (`04-DATA-MODEL.md` § 9 — IDs and counts only, never a
sentence). MVP `type` values, each a discriminated union member on `type`:

| `type`                      | `payload`                  |
| --------------------------- | -------------------------- |
| `content.approved`          | `{ targetType, targetId }` |
| `content.rejected`          | `{ targetType, targetId }` |
| `content.changes_requested` | `{ targetType, targetId }` |
| `application.approved`      | `{ applicationId }`        |
| `application.rejected`      | `{ applicationId }`        |

The client composes the display sentence from its own translation files, keyed by
`type`, filling in the IDs — never the API. `targetType` is the same
`content | library_item | test | path` set as `POST /reports`.

### Operational

| Method | Path            | Auth                                                                                                                                                                                                      |
| ------ | --------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `GET`  | `/health/live`  | public — process is up                                                                                                                                                                                    |
| `GET`  | `/health/ready` | public — Postgres, Redis and MinIO must be reachable (`503` if any are down); Meilisearch is probed and reported in `details` only — a Meilisearch outage does not fail readiness (ADR-002 degraded mode) |
| `GET`  | `/metrics`      | internal only — Prometheus, never exposed through Caddy                                                                                                                                                   |

## Rules for agents adding an endpoint

1. Define the Zod request/response schemas in `packages/contracts` **first**. The
   controller imports them; it does not declare its own shapes.
2. Add the error code to the catalogue above and to the shared `ErrorCode` enum. A code
   that exists in the backend but not in the enum is a broken client.
3. Collections are cursor-paginated. Never add `?page=` or `?offset=`.
4. Any endpoint returning user-authored content honours `Accept-Language` and sets
   `translationFallback`.
5. Never return a human-readable sentence intended for display. Return a code.
6. New endpoints touching attempts must be covered by the answer-secrecy integration
   test before merge — extend the existing test rather than writing a parallel one.
