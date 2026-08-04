---
name: new-module
description: Scaffold a new NestJS module in the KnowHub backend with the repo's conventions already applied — contracts, guards, error codes, repository split and test files.
---

# new-module

Creates a NestJS module that already follows the conventions, so an implementer does not
rediscover them each time.

Ask for the module name if it was not given. It must match a bounded context in
`docs/03-ARCHITECTURE.md` § Backend module map — a module outside that map is a scope
change and goes to the owner first.

## Layout

```
backend/src/<module>/
├── <module>.module.ts
├── <module>.controller.ts        # HTTP only — no business logic
├── <module>.service.ts           # business logic
├── <module>.repository.ts        # all DB access; the ONLY place Drizzle is imported
├── dto/                          # re-exports from packages/contracts, never new shapes
├── <module>.service.spec.ts      # Vitest unit
└── <module>.integration.spec.ts  # Testcontainers, real Postgres + Redis
```

Plus, in `packages/contracts/src/<module>.ts`: the Zod request/response schemas and their
inferred types.

## Conventions to apply

1. **Contracts first.** Write the Zod schemas in `packages/contracts` before the
   controller. The controller imports them; it never declares its own shapes.
2. **Repository owns all DB access.** Drizzle is imported in `*.repository.ts` and
   nowhere else. This is what makes rules like "answer keys never leave the assessment
   module" enforceable by inspection rather than by hope.
3. **Guards on every route.** `@Public()`, `@Auth()`, or
   `@Auth('teacher'|'moderator'|'super_admin')`. There is no default — an unannotated
   route is a review finding. Ownership is checked in addition to role.
4. **Error codes**, added to the shared `ErrorCode` enum **and** to the catalogue in
   `docs/05-API.md`. Never a human sentence for display.
5. **Cursor pagination** on every collection, via the shared helper.
6. **`Accept-Language`** honoured wherever user-authored content is returned, with
   `translationFallback` set.
7. **Slow work is a job.** Anything over a few hundred milliseconds is a BullMQ job in
   the worker, never inline in a request.
8. **Both spec files created**, even if initially thin. A module with no integration test
   file is a module nobody will write one for.

## Correctness-critical modules

If the module is `assessment`, `attempts`, `scoring` or `certificates`, also:

- Add dedicated repository read methods that **structurally cannot** return answer keys
  (`question_options.is_correct`, `short_answer_keys.*`,
  `question_translations.explanation`) for an in-progress attempt.
- Wire the module into the existing answer-secrecy integration test rather than writing a
  parallel one.
- Note in the PR description that a second reviewer on a different model is required.

## After scaffolding

Register the module, run `pnpm lint` and `pnpm typecheck`, and report which conventions
were applied and which files still need real implementation. Do not implement the feature
— this skill creates the shell.
