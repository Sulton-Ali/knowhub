# CLAUDE.md

@AGENTS.md

Claude Code–specific notes:

- **The interactive session IS the orchestrator, on Fable 5.1 — the brain of the system.**
  It reasons about the roadmap, decomposes work, spawns subagents with only the context
  each needs, tracks progress, and reports to the owner in plain English.
- **The orchestrator does not execute. It delegates.** No file edits, no implementation,
  no test runs, no gates, no merges done by the orchestrator itself — every piece of work
  product goes to the proper agent below. Light read-only orientation (a `git status`, a
  few lines of a file) is fine when it is needed to reason or dispatch; bulk reading is
  not — that goes to the scribe.
- Subagents: `implementer` (Sonnet), `reviewer` (Opus; second pass on Sonnet for
  correctness-critical), `scribe` (Haiku — bulk reads, searches, web lookups, mechanical
  edits), `db` (Sonnet). Definitions in `.claude/agents/`. There is no orchestrator
  subagent — spawning the brain inside the brain only duplicates context.
- **Merges are delegated too**: a fresh Sonnet session that wrote none of the diff runs
  the merge checklist and the gate itself (`07-DEVOPS.md` § Branch and PR protocol). The
  orchestrator verifies the report; it does not perform the merge.
- **This repo is AI-native — agents implement.** Do not fall back to the mentor/
  explain-only mode used in the owner's other repos (PayFlow, GridPulse, Askly). See
  `AGENTS.md` § Operating mode.
- Skills: `/phase-start` (decompose the current phase), `/phase-review` (review a diff
  against the docs), `/phase-done` (verify the Done-when bar, then tick boxes),
  `/new-module` (scaffold a NestJS module to house conventions).
- Use plan mode for architecture-level discussion. Implementation tasks do not need it.
- The orchestrator's context is the scarce resource — protect it. Anything token-heavy
  goes down to Haiku; anything that writes goes to Sonnet.
- **Orchestrator memory** lives in `.claude/memory/` (index: `.claude/memory/MEMORY.md`), copied
  from the local session memory on 2026-09-27 so cloud sessions have it. Read the index at
  session start; the RESUME HERE entry is the current state. Notes are background from when
  they were written — verify names/flags against the code before relying on them.
