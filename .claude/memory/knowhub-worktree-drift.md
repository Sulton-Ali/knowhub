---
name: knowhub-worktree-drift
description: 'Implementer agents drift into the primary checkout instead of their worktree — twice now (P6-T10, P7-T4a); brief them to verify the tree before editing'
metadata:
  node_type: memory
  type: feedback
  originSessionId: 2eb439e2-07fb-4bc8-9b69-55815c7ed5ed
  modified: 2026-08-31T12:43:58.093Z
---

Twice (Phase 6 T10 web pages, Phase 7 T4a moderation core) an implementer created its
worktree correctly and then edited the PRIMARY checkout anyway — shell `cd` doesn't
persist between Bash calls, so absolute paths quietly default back to the repo root.
Both times a merge session's clean-tree check caught it and work was recovered with
`git stash -u` (primary) → `git stash pop` (worktree); stashes are repo-wide.

Third incident (P7-T12, 2026-08-30): drifted the same way but SELF-CAUGHT before any
commit or gate — saved the diff, restored the primary, reapplied in the worktree. The
tree-check brief line works when agents re-run it mid-task; keep it mandatory.

Fourth (P7-T15) and fifth (P7-T16), same day: both self-caught pre-commit, same
patch-restore-reapply recovery. Pattern: drift keeps happening (~1 in 3 worktree
briefs) but the brief line has converted it from merge-blocking to self-healing.
T16's scare: a concurrent merge moved primary HEAD mid-recovery — looked like data
loss, wasn't. Recovery protocol works; do not relax the brief line. NEW COST (T14 merge, same day):
drift now also CONTAMINATES CONCURRENT GATE RUNS — T16's stray primary edits landed
inside T14's running `pnpm verify`, producing a false red and a wasted 14-min rerun.
Merge sessions: on a surprising red, check `git status` DURING the run and diff the
failing file against HEAD before believing it.

Eighth incident (P7.5-D5 fix pass, 2026-08-31, SAME AGENT as the seventh): absolute
primary-repo paths passed to Edit calls landed three fixes in the primary; tipped off
when the worktree Edit failed on "string not found" (old content). Redid in the
worktree, reverted primary, re-verified both trees, full suite re-run. Same-session
repeat suggests the failure mode is ABSOLUTE PATHS defaulting to the primary — briefs
should require worktree-prefixed absolute paths in every file operation, not just cwd.

Seventh incident (P7.5-D5, 2026-08-31): implementer wrote ALL edits to the primary,
self-caught via the mid-task tree-check, moved the diff with `git apply`, reverted the
primary, and — critically — RE-RAN the full suite against the worktree because the
first green run had tested unmodified code and proved nothing. Best recovery yet;
the brief line stays mandatory. Now ~7 incidents, last 5 all self-caught pre-commit.

Sixth incident (P7-T20b, 2026-08-30): the worst yet — the drifted implementer wrote
into the primary WHILE a merge session ran its gate there: files mutated under
`pnpm verify`, stash/pop races, permission classifier had to block a second stash.
Resolution protocol that worked: (1) orchestrator freezes the drifted agent FIRST
(explicit stop order, wait for ack); (2) the merge session consolidates ALL the WIP
(stash + live diff + untracked files) into one patch in the scratchpad, verifies
`git apply --check` against the agent's real worktree, cleans the primary to HEAD;
(3) the frozen agent applies the patch in its own worktree and continues with
explicit paths. Merge briefs already carry the mid-run `git status` check — keep it.

**Why:** worktree creation ≠ working in it; every subsequent command must target the
worktree path explicitly.

**How to apply:** every implementer/db brief that assigns a worktree gets one line:
"Before your FIRST edit and after any long gap, run `git rev-parse --show-toplevel`
(or `git -C <worktree> status`) and confirm you are in `<worktree path>`, not the
primary checkout — edits landing on the primary tree block the merge lane." Merge
briefs keep the clean-primary precondition check that has caught both incidents.
