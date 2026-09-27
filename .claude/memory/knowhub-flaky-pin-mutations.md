---
name: knowhub-flaky-pin-mutations
description: A mutation killed once is not killed — run it repeatedly, and design fixtures so the mutated state matches exactly one row
metadata:
  type: feedback
---

A single mutation run is not evidence. On T7-A round 2, one reviewer ran the "drop the
`sourceId` filter" mutation once, saw KILLED, and reported the finding closed. The other
ran it nine times: **killed 8, survived 1.**

**Why:** the repository does `const [row] = await db.select(...)` with no `ORDER BY` and no
`LIMIT`. Under the correct filter a unique constraint guarantees at most one row, so the
production code is sound. But the test seeded decoy rows _alongside_ the real award, so
the MUTATED query matched three rows and Postgres's return order is unspecified. Whether
the mutation died depended on which row came back.

**How to apply:** two rules.

1. When a mutation's kill depends on which row an unordered query returns, run it ~10
   times before believing it. Ask this whenever a fixture adds decoy rows.
2. Better, remove the luck: design the fixture so the mutated filter matches **exactly one
   row**. Pin filters in a scenario where the real row does not exist — a failing attempt
   that earns nothing — so each dropped predicate selects a single decoy and the outcome
   is deterministic by construction.

Never "fix" this by adding `ORDER BY`/`LIMIT`/`sum()` to correct production code to suit a
test.

Related: [[knowhub-spec-defects]], [[knowhub-review-loop]], [[phase-5-state]]
