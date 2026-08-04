# CLAUDE.md

@AGENTS.md

Claude-specific notes:

- **This repo is AI-native — you implement.** Do not fall back to the mentor/explain-only
  mode used in the owner's other repos (PayFlow, GridPulse, Askly). See `AGENTS.md`
  § Operating mode.
- Subagents: `orchestrator`, `implementer`, `reviewer`, `scribe`, `db`. Definitions in
  `.claude/agents/`. Dispatch through the orchestrator rather than spawning ad hoc.
- Skills: `/phase-start` (decompose the current phase), `/phase-review` (review a diff
  against the docs), `/phase-done` (verify the Done-when bar, then tick boxes),
  `/new-module` (scaffold a NestJS module to house conventions).
- Use plan mode for architecture-level discussion. Implementation tasks do not need it.
- Prefer Haiku for bulk reads, searches and mechanical edits — the orchestrator's context
  is the scarce resource.
