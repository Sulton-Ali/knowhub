---
name: knowhub-search-drain-double-claim
description: "The Phase 3 search.drain double-claim — root cause found 2026-08-20: substring's position bound as a parameter silently selects the POSIX-regex overload. The 2026-08-11 'fix' was incomplete; fixed for real on branch phase-3/t9c-drain-stale-lease-overload"
metadata:
  node_type: memory
  type: project
  originSessionId: 7feb6955-456a-4fb9-b34f-8bc188838dbb
  modified: 2026-08-20T12:39:03.840Z
---

`backend/src/search/search-drain.integration.test.ts` double-claims outbox rows: eight
drains over ten rows return up to forty claims. **Root cause, proven 2026-08-20** —
`search-drain.service.ts`, the stale-lease branch of `outboxEligibleForClaim`:

```ts
AND substring(${search_outbox.lastError} from ${claimTsStart})::bigint < ${staleClaimBeforeMs}
```

`claimTsStart` is sent as a **bound parameter**, so Postgres resolves
`substring(text, text)` — the **POSIX-regex** overload — not `substring(text FROM int)`.
It searches the marker for the pattern `22` instead of reading from character 22.
`EXPLAIN` shows the truth: `"substring"(y.last_error, '22'::text)`.

- marker milliseconds contain `22` → returns the bigint **22**, below every real
  `staleClaimBeforeMs` → a claim made **one millisecond ago** reads as an expired lease →
  every concurrent drain re-claims the row. This is the double-claim.
- marker milliseconds contain no `22` → returns **NULL** → branch is NULL → a genuinely
  stuck claim is **never aged out**. The lease was broken in both directions and had
  never once worked as designed.

Fix: `substring(... from ${claimTsStart}::int)`. **MERGED to `main` 2026-08-20** — merge
commit `4d88c7e`, fix commit `22fdb4a`, out-of-phase and owner-approved. Reviewed APPROVE
(one non-blocking MINOR), merged by a separate session that wrote none of it; branch and
worktree deleted. `pnpm verify` green on merged `main`: backend 599 passed / 25 skipped,
contracts 130, i18n 2, web 79, admin 19, guards OK — and the merging session re-ran the
drain file verbosely to prove the two new regression tests actually EXECUTE rather than
being Docker-skipped inside that 25.

**The 2026-08-11 entry in this file was wrong and cost hours.** It declared the bug FIXED
by `e50b488` (one atomic `UPDATE … WHERE id IN (SELECT … FOR UPDATE SKIP LOCKED) AND
<eligible> RETURNING *`) and instructed the reader never to blame a suite failure on it.
That statement of the mechanism — READ COMMITTED plus a two-statement window — was a
plausible story that the evidence never actually pinned, and the single-statement rewrite
did not address the real defect. Do not trust "N consecutive green runs" as proof: this
bug's appearance depends on whether `Date.now()`'s digits contain "22", so it hides and
returns on its own schedule.

**How to find this class of bug.** Three dead ends I burned time on, all avoidable:

1. **A `psql` probe with LITERAL values cannot reproduce it** — a literal `22` takes the
   correct integer overload. The bug only exists on the parameterised path. Reproduce
   through the same driver the app uses.
2. **`docker exec psql` × N is not concurrency.** Process startup staggers the sessions so
   they never overlap; an exclusive-looking result proves nothing. Fire concurrent work
   from one connection pool in-process.
3. **Warm vs cold relations changed the outcome**, which sent me chasing the query shape.
   I wrongly concluded `WITH … AS MATERIALIZED` fixed it — it passed 12/12 on a warm table
   and failed on fresh ones like every other shape. Always test on a freshly created table.

What actually worked: **bisect the predicate.** Build up from a known-exclusive baseline
(`last_error IS NULL`) one clause at a time against 8 fresh tables each. Exclusivity held
through aliases, `entity`/`attempts` and the `NOT LIKE` branch, and broke the moment the
stale-lease branch was added. Then `EXPLAIN (verbose)` named the overload outright. **Read
the compiled `Filter:` line rather than the SQL you think you wrote** — parameter binding
can change which function you called. See [[knowhub-harness-gaps]] and [[phase-5-state]].
