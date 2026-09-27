---
name: knowhub-tag-count-rebuild-unreachable
description: 'OPEN: the taxonomy.tag-count-rebuild job has a processor but no producer — nothing in the codebase can ever enqueue it'
metadata:
  node_type: memory
  type: project
  originSessionId: 890b9e0a-55db-46b3-83a4-29f346815f65
  modified: 2026-08-27T16:24:57.844Z
---

Verified 2026-08-27 on `main` @ `c5b2297`. Not fixed — reported, left alone (out of phase).

`taxonomy.tag-count-rebuild` is a **complete consumer with no producer**:

- registered via `BullModule.registerQueue` in BOTH `taxonomy.module.ts:19` and
  `taxonomy-worker.module.ts:13`
- has `TaxonomyTagCountRebuildProcessor` (`@Processor(...)`), a payload schema, and
  `TaxonomyTagCountRebuildService.rebuildAll()`
- **but no `@InjectQueue` for it exists anywhere in `backend/src`, no `.add()` call, and no
  `upsertJobScheduler`.** `TaxonomyTagCountRebuildService` injects only
  `TaxonomyRepository` — it is the thing the processor calls, not a producer.

So the job can only ever run if someone hand-crafts a BullMQ job in Redis. Note the repo
does accept manual enqueue as a pattern (`search-reindex.constants.ts` says ops can
enqueue a one-off reindex by hand) — but `search.reindex` ALSO has a scheduler. This one
has neither, and nothing documents it as manual-only.

**Why it matters:** `tags.usage_count` is a denormalized counter maintained incrementally
inside the attach/detach and publish/archive/delete transactions
(`tag-usage.ts` `adjustTagUsageCounts`, whose own comment points at the rebuild service as
the repair path). `GET /tags` is **ordered by `usage_count`** (`docs/05-API.md:210`). So
drift silently mis-orders a public endpoint and the designed repair path cannot be
triggered. The transactional half works; the safety net was never connected.

This was an **owner-approved Phase 3 escalation** — `docs/08-AI-WORKFLOW.md:187` lists
"`usage_count` transactional + rebuild job" among Phase 3's escalation decisions. So the
rebuild job is part of an approved design, not speculative scaffolding, which is what
makes the missing producer a defect rather than dead code to delete.

**Do not "fix" by deleting the processor** — that removes the approved design's repair
path. The fix is a producer: either a scheduler (as `library.linkcheck` and `search.drain`
do) or an admin-triggered endpoint. Which one is an owner call.

Found while scoping [[knowhub-queue-identifier-pins]] — this queue was excluded from that
branch on the assumption it had "no producer service to inject into", which turned out to
be true for a more interesting reason than assumed. Same family as
[[knowhub-harness-gaps]] gap 6: a mechanism a doc treats as load-bearing, with nothing red
when it does not work.
