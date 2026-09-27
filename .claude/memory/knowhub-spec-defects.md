---
name: knowhub-spec-defects
description: "Why KnowHub's grading spec kept shipping defects: prose about SQL arithmetic, verified with values that hid the bug"
metadata:
  node_type: memory
  type: feedback
  originSessionId: b966bee5-2786-4067-b623-898f9f603d1e
  modified: 2026-08-20T13:41:24.118Z
---

Writing SQL arithmetic as English prose produced a fresh defect in three consecutive fix
rounds on the T6-A grading-rulings branch, and each round's own verification confirmed the
wrong thing:

- `score_percent = sum / possible × 100` — integer division, stores 0 for every score.
- Reordered to `sum × 100 / possible` — still `bigint / int`, so still integer division;
  now truncates 56.67 to 56.00. Verified with `17/20`, which divides evenly, so the check
  passed.
- Only `coalesce(sum(...), 0)::numeric × 100 / possible` is correct.

Also: `sum()` over zero rows is `NULL`, which collided with a neighbouring ruling that
guaranteed zero rows; and a clause reasoning from SQL `NULL` semantics instructed an
implementer to drop a null guard that TypeScript requires, because `new Date() > null` is
`true`.

**A mechanism the docs never name cannot be checked by anyone — 2026-08-20.** The search
drain's claim-marker lease was introduced by a fix on 2026-08-11 and described in NO doc:
`docs/03-ARCHITECTURE.md` still specified the design it replaced. So when the lease broke,
there was nothing to compare the code against, and review after review read the code as
self-evidently right. In a repo where `docs/` IS the spec, code that adds a mechanism the
spec does not mention has made the spec wrong — fix the doc in its own commit (the protocol
requires it) rather than leaving the mechanism undocumented. Corrected on branch
`docs/search-drain-claim-lease`. See [[knowhub-search-drain-double-claim]].

**Why:** none of these fail a test written from the same wrong spec, and prose review kept
passing them. Two reviewers on different models independently found the same two, which is
what finally broke the loop.

**How to apply:** when a doc pins a formula, also pin a **worked-value table** the
implementation must reproduce exactly — that turns the next regression into a failing
assertion instead of a prose review. When asking a subagent to verify arithmetic, specify
the exact adversarial values; never let it choose, because it will pick ones that divide
evenly. Demand raw psql/node output in the report, not a claim of verification. And treat
"reasoning correct for SQL" as unproven for a rule that executes in the service layer. See
[[knowhub-review-loop]] and [[t6a-merge-handoff]].

## Tailwind 4 `text-[var(--kh-text-*)]` compiles to `color:` (found 2026-09-13)

Every restyled admin page (C-series, Phase 7.5) sets font sizes with
`text-[var(--kh-text-xs)]`. Tailwind 4 treats an arbitrary `text-[…]` with a var() as a
COLOUR, so the built CSS is `color: var(--kh-text-xs)` = invalid → no font-size AND the
muted text colour is reset. Proven in admin/dist styles by the F1 Opus reviewer. Fix
app-wide (F7): `@theme` font-size scale or `text-[length:var(--…)]`; check web/ too.
Lesson: "renders from tokens" was verified by class presence, never by computed
font-size — computed-style checks must include font-size, not just colour.

## CDK injects overlay styles at RUNTIME (found 2026-09-15)

`@angular/cdk` 22 `_CdkOverlayStyleLoader` injects `.cdk-overlay-pane{max-height:100%}`
into <head> the first time an overlay opens — AFTER the bundled styles.css — so any
same-specificity app rule on `.kh-dialog-panel` loses no matter the angular.json order.
The F5 static fixture (prebuilt CSS first) "proved" a chain that never applied live.
Rules: app overrides on CDK classes need a compound selector (`.cdk-overlay-pane.kh-…`),
and the opened component's own host element must join the flex/min-height:0 chain.
Lesson: for cascade/layout claims, only a measurement in the RUNNING APP counts — a
static fixture is not evidence of the real cascade.
