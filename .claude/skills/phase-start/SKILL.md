---
name: phase-start
description: Identify the current roadmap phase and decompose it into scoped, dispatchable tasks with file boundaries, doc pointers and acceptance checks. Run at the beginning of a phase.
---

# phase-start

Turns a roadmap phase into a set of tasks an implementer can execute without guessing.

## Procedure

1. **Establish the phase.** If the user names one, use it. Otherwise open
   `docs/06-ROADMAP.md` and take the **first phase with any unchecked `- [ ]` box**.
   State which phase you picked and why before going further.

2. **Read the phase.** Its full task list and its **Done when** bar. The Done-when bar is
   the real target; the tasks are a route to it, and an incomplete route is your problem
   to notice now rather than at the end.

3. **Read only the doc sections this phase touches.** Typically some of:
   - `docs/03-ARCHITECTURE.md` — the flows and ADRs it implements
   - `docs/04-DATA-MODEL.md` — the tables it introduces
   - `docs/05-API.md` — the endpoints it exposes
     Do not re-read the whole doc set.

4. **Check what already exists.** Some boxes may be partly done from a previous session.
   Verify against the code, not against the checkboxes.

5. **Decompose.** Each task must be one implementer, one PR, and must state:

   | Field                | Requirement                                                                                      |
   | -------------------- | ------------------------------------------------------------------------------------------------ |
   | **Goal**             | 1–2 sentences of observable behaviour                                                            |
   | **File scope**       | Exact paths that may be created or modified. Everything else is out of bounds                    |
   | **Doc pointers**     | Section references, not pasted text (`04-DATA-MODEL.md § 7`)                                     |
   | **Acceptance check** | The test that must pass, or the behaviour to demonstrate                                         |
   | **Known traps**      | From `docs/08-AI-WORKFLOW.md` § Known failure modes, plus schema traps in `.claude/agents/db.md` |

6. **Sequence.** Contracts before implementations, schema before services, services
   before controllers, backend before the clients that call it. Create tasks with
   TaskCreate and wire real dependencies with `addBlockedBy`. Say explicitly which tasks
   can run in parallel.

7. **Flag ambiguities.** Anything the docs do not settle goes to the owner **now**, in
   plain English (CEFR B1/B2), as a short numbered list. Do not dispatch work that
   depends on an unanswered question.

8. **Mark correctness-critical tasks.** Anything in `assessment`, `attempts`, `scoring`
   or `certificates` needs a second reviewer on a different model. Say so in the task.

## Output

A numbered task list in dispatch order, each with the five fields above, plus a short
"open questions for the owner" section if there are any.

Do not start implementing. Do not tick anything.
