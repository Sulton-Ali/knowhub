---
name: phase-done
description: Verify a roadmap phase's Done-when bar actually holds, then tick its checkboxes and append to the phase log. The ONLY thing permitted to tick a checkbox in 06-ROADMAP.md.
---

# phase-done

The only procedure allowed to tick a checkbox in `docs/06-ROADMAP.md`.

**Verification comes first, ticking comes second.** A box ticked because the code exists
is worse than an unticked box — it makes the roadmap lie, and later agents read the
roadmap as truth.

## Procedure

1. **Identify the phase.** Named by the user, or the first phase with unchecked boxes.

2. **Read its Done-when bar.** This is the target. The task list is a route, not the
   destination — every task can be complete while the bar still fails.

3. **Exercise the bar. Actually run it.**
   Not "the code that would do this exists". Run it.
   - Start the stack: `pnpm dev:infra`, migrations, seed.
   - Walk the Done-when scenario end to end — HTTP calls, the browser, or the app.
   - Run `pnpm lint`, `pnpm typecheck`, `pnpm test`, including integration tests.
   - For Phase 5 and beyond, confirm the answer-secrecy and deadline-enforcement tests
     pass and are not skipped.
   - For Phase 8, the restore drill counts **only** if a database was really restored
     into a scratch container and the app booted against it.

   Record what you actually ran and what you observed. Vague verification is not
   verification.

4. **Check every task box individually.** For each `- [ ]`, decide from the code and your
   run whether it is genuinely done. List anything that is not.

5. **Decide.**

   - **Bar holds and all tasks done** → tick the boxes, go to step 6.
   - **Bar holds but some tasks are unfinished** → do **not** close the phase. Report
     which tasks remain. Either they matter (finish them) or they do not (the owner
     removes them). An agent does not get to decide which.
   - **Bar does not hold** → tick nothing. Report exactly what failed, with the output.

6. **Append to the phase log** at the bottom of `docs/06-ROADMAP.md`:

   | Phase                         | Closed     | Verified by                                                                                                                                                                           | Deferred                                |
   | ----------------------------- | ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------- |
   | 3 — Taxonomy, library, search | 2026-09-12 | Seeded 500 items; uz typo query returned the right post at rank 1; stopped the meilisearch container and search degraded instead of 500ing; duplicate `?utm_source=` URL rejected 409 | Library link-check job moved to Phase 7 |

   "Verified by" is what you _did_, not what the phase was _about_.

7. **Update the metrics** in `docs/08-AI-WORKFLOW.md` if this phase changed them —
   especially any human-written production lines, which must be logged honestly with the
   reason.

8. **Report to the owner** in plain English (CEFR B1/B2): what was verified, what was
   ticked, what was deferred and to where, and what the next phase is.

## Never

- Never tick a box you did not verify.
- Never tick speculatively because "it clearly works".
- Never close a phase with a failing test, a skipped test, or an unexplained deferral.
- Never edit checkboxes outside the phase you are closing.
