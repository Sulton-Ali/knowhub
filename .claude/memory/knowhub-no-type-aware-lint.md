---
name: knowhub-no-type-aware-lint
description: 'The monorepo has ZERO type-aware ESLint — the promise rules cost 0 findings to enable, the full typed preset costs 674'
metadata:
  node_type: memory
  type: project
  originSessionId: 890b9e0a-55db-46b3-83a4-29f346815f65
  modified: 2026-08-27T16:08:35.324Z
---

Measured 2026-08-27 on `main` at `c5b2297`, by probe runs, not by reading config.

**There is exactly one ESLint config in the repo** — `eslint.config.mjs` at the root,
covering `backend/`, `web/`, `admin/`, `mobile/`, `packages/` in one flat config, and
`pnpm lint` is a bare `eslint .` from the root. It composes `eslint.configs.recommended`
plus **`tseslint.configs.recommended`** — the NON-type-aware preset — and sets no
`parserOptions.project` / `projectService` anywhere.

**Consequence: no type-aware rule runs anywhere in the monorepo.** That switches off the
whole class, including `no-floating-promises`, `no-misused-promises`, `await-thenable`,
`require-await`, `no-unnecessary-condition` and every `no-unsafe-*`. This is why T8-B's
dropped `await` on the sweep scheduler needed a hand-written test: no lint rule in this
repo could ever have caught it, and none can catch the next one.

**The numbers that decide the fix** (probe: `recommendedTypeChecked` + `projectService`
over `backend/src`):

- Whole `recommendedTypeChecked` preset: **674 findings across 81 files** — 410 of them
  `no-unsafe-*`, largely test mocks using `as never`, plus 116 `require-await` and 67
  `unbound-method`. That is a phase-sized cleanup nobody asked for. **Do not propose it.**
- `no-floating-promises` + `no-misused-promises` + `await-thenable` alone: **0 errors**
  across all of `backend/src`. The codebase is already clean on exactly the rules that
  catch shipped bugs.

So the valuable change is config-only and the gate stays green: enable type-aware parsing
and turn on those rules ONLY, rather than adopting a preset.

**The zero was verified, not assumed.** An absent rule and a clean rule look identical in
a findings list, so the claim was mutation-proved: injecting
`this.sweepService.sweepOnce();` (unawaited) into `attempts-sweep.processor.ts` made
`no-floating-promises` fire at that exact line with exit 1; reverted immediately. Apply
the same test to any future "we already lint for that" claim — see
[[knowhub-mutation-hygiene]].

Two smaller observations from the same probe, neither a defect: the only non-rule output
was `Unused eslint-disable directive` on `content/rich-text/allow-list.ts` and
`log-safe.ts`, an artifact of a probe config that omitted `no-control-regex`; and there
are no `angular-eslint` rules configured for `web/` or `admin/` at all.

Related: [[knowhub-harness-gaps]] — this is another gate that cannot catch what it exists
to catch.
