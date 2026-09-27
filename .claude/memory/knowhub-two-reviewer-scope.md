---
name: knowhub-two-reviewer-scope
description: 'Two reviewers are only for genuinely correctness-critical branches — judge by what the code does, not which folder it sits in'
metadata:
  node_type: memory
  type: feedback
  originSessionId: 890b9e0a-55db-46b3-83a4-29f346815f65
  modified: 2026-08-24T23:10:13.357Z
---

**Owner instruction, 2026-08-25: use two reviewers ONLY for correctness-critical work.**
Everything else takes one.

**Why:** the two-reviewer gate is expensive and it contributed to hitting a _monthly_ spend
limit mid-phase, killing two review agents outright. It is worth its cost where it earns it
— it caught a CRITICAL in T8-A and three unpinned tests in T8-B — but spending it on
branches that do not touch the correctness-critical path burns budget that the branches
which DO need it then cannot get.

**How to apply:** `docs/07-DEVOPS.md` § Correctness-critical branches already states the
test, and the failure was applying it, not knowing it. **Scope it by what the code DOES,
not by which folder it sits in** (owner, 2026-08-07). Two reviewers on different models are
required for: the attempt lifecycle (start, answer write, resume, grading, submit, sweep),
anything reading a secret column (ADR-007), and the ADR-005 rich-text allow-list / HTML
render. One reviewer for a branch that merely LIVES under `assessment/`, `attempts/`,
`scoring/` or `certificates/` without touching that path — read-only analytics, seed data,
an index-only migration, a client UI, and job/queue wiring.

**The concrete miscall to learn from:** T8-B (`attempts.sweep` BullMQ wiring — scheduler,
processor, queue registration, module exports) got two reviewers. It should have had one:
it never touched the attempt lifecycle logic and read no secret column, it only sat in
`attempts/`. By contrast T9 (`GET /attempts/{id}/review`) genuinely needs two — it reads
`attempt_question_options.is_correct`, `attempt_question_answer_keys.answer_text` and
`question_translations.explanation`.

**A cheaper shape that worked when budget was tight:** the orchestrator does one review
itself (legitimate as long as it did not WRITE the code — the author/reviewer separation is
what matters, and a session already loaded with the context pays no cold-start cost), and
spends an agent only on the second model. Roughly half the burn for the same gate. See
[[knowhub-review-loop]] for how the two reviewers should be split when both are agents.
