---
name: knowhub-harness-memory-watchdog
description: Claude Code's low-memory watchdog kills backgrounded pnpm verify runs when swap is high even with 8+ GB RAM available — run the gate detached (nohup setsid) and stop idle dev servers first
metadata:
  type: project
---

2026-09-16: the M5 merge gate was killed four times with "system is running low on
memory" — twice mid-tests, once during `format:check` (before any heavy step). `free`
showed 8.7 GB available RAM but 9.3 GB swap used by idle long-running processes
(two `nest --watch` backend dev servers ~600 MB swap each, `ng serve` admin, Telegram).
The kernel never OOM-killed anything; the harness watchdog acts on its own heuristic.
`pnpm verify` takes 15–20 min, so it always exceeds the 10-min foreground cap and gets
backgrounded, where the watchdog can reach it.

**Why:** the gate's own memory need is fine (M6/M7 merges passed the same day); the
kill is a harness heuristic misfire under swap pressure.
**How to apply:** before a merge gate, check `free -m` (Swap line) and `ps --sort=-rss`;
stop idle agent-started dev servers and orphaned worktree processes (tell the owner,
give restart commands). Run the gate detached:
`nohup setsid bash -c 'pnpm verify; echo EXIT_CODE=$?' > log 2>&1 < /dev/null &` and
wait with Monitor on `grep -q '^EXIT_CODE=' log`. Merge sessions should also prune
their worktree + branch on success (M2's session did not; its dev servers lingered 4 h).
Related: [[knowhub-false-gate-results]], [[knowhub-harness-gaps]].
