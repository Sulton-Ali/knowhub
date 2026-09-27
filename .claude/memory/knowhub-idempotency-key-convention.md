---
name: knowhub-idempotency-key-convention
description: Idempotency-Key already has a working precedent in media; attempts-submit deliberately diverges by keeping no key store
metadata:
  type: project
---

`docs/05-API.md:71` requires `Idempotency-Key: <uuid>` on both
`POST /attempts/{id}/submit` and `POST /media/upload-intent`. They implement it
**differently, on purpose.**

**The validation convention (follow it, do not reinvent):**
`backend/src/media/media.service.ts:23-43` — `const idempotencyKeySchema = z.uuid();`
(`z.uuid()` is Zod 4 top-level and available), and on failure `VALIDATION_FAILED` with
`fields: [{ path: 'Idempotency-Key', code: 'INVALID_FORMAT' }]`. Header is read with
`@Headers('idempotency-key')` (`media.controller.ts:31`). There is **no** dedicated
`MISSING_IDEMPOTENCY_KEY` error code and none is needed — do not add one to the normative
catalogue in `packages/contracts/src/error-code.ts`.

**The deliberate asymmetry:** media PERSISTS a Redis key store (`MediaIdempotencyService`);
attempts-submit persists NOTHING (owner ruling, T7-B).

**Why:** submit replay is idempotent _structurally_ (`docs/05-API.md:565-568`) — a replay
lands on row 5 twice returning an identical `200`, or the attempt has moved to `submitted`
and row 2 returns the original body from the ledger. A key store would be a redundant
second source of truth for what the grading transaction already guarantees.
`upload-intent` has no ledger to replay from, so it needs the store.

**How to apply:** do not "fix" the inconsistency by adding a key store to attempts-submit.
`docs/05-API.md:568` deferred "whether row 4's `410` path persists an `Idempotency-Key`
record" to T7-B — with no store the question is moot and the deferral can be closed.

Related: [[phase-5-state]], [[knowhub-spec-defects]]
