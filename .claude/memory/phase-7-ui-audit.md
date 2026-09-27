---
name: phase-7-ui-audit
description: 'UI improvement initiative (2026-08-31): role/auth UI bugs block /phase-done; visual polish is a separate post-phase effort with ADMIN app as priority'
metadata:
  node_type: memory
  type: project
  originSessionId: 2eb439e2-07fb-4bc8-9b69-55815c7ed5ed
  modified: 2026-08-31T12:50:49.898Z
---

Owner directive 2026-08-31, mid-Phase-7 bar run: "UIs look poor and work incorrectly
in some places, especially with role/auth based control. Develop and test the UI."

Rulings (all via AskUserQuestion):

1. **Order:** auth/role bugs first; visual polish second.
2. **Bug source:** owner will list what they saw (page + role + behavior) AND we run
   our own full audit — static (guards/nav vs docs) + live Playwright walkthrough as
   anonymous/student/teacher/moderator/super_admin.
3. **Phase 7:** role/auth misbehavior counts as bar findings — fixes land BEFORE
   /phase-done. Visual polish is its own effort AFTER the phase closes.
4. **Visual priority: ADMIN app** (owner overrode my public-web recommendation).

AUDIT RESULTS (both done 2026-08-31). Static: 1 MAJOR (header shows /author links to
any session — fixed on t24) + 3 MINOR (moderator sees super_admin-only "Users" nav —
documented posture, RULING PENDING; no cheap /me/roles endpoint — RULING PENDING;
attempt pages dead-end signed-out users — fixed on t25). Live walkthrough (120 cells,
5 roles × 24 routes, screenshots in scratchpad/walkthrough/): no crashes/blanks/raw
codes anywhere; role enforcement server-side everywhere and graceful. NEW DEFECTS:
(1) HIGH dev-only: web proxy forwards /author/* to backend (prefix-collision with
/auth) — full navigation breaks; t26 branch dispatched; (2) MEDIUM: sign-in success
redirects nowhere in BOTH apps (no router.navigate after login); (3) LOW: admin
dashboard user count doesn't reconcile (total 6 vs breakdown 5+2); (4) LOW:
/people/users shows toolbar above the 403 banner for moderators. Also: t25 reviewer
found mid-attempt session expiry dead-ends in a failing retry loop (autosave 401 not
redirected) — pre-existing, needs own task. returnUrl-after-sign-in convention does
not exist anywhere — potential UX task. Seed tests are all draft; audit accounts are
emailVerified:false (attempt flow untested in walkthrough — correct 403).

Owner (remote, 2026-08-31): "define all work, make a plan, then implement" — redesign
implementation GATED on an owner-approved plan artifact; bar-blocking fixes
(t24/t25/t26) keep moving. Owner APPROVED THE DESIGN CONCEPT (2026-08-31, remote:
"I approve concept of design") — clean & minimal, Geist, indigo accent. PLAN
APPROVED + R1 yes (/me/roles endpoint), R2 yes (returnUrl), R3 yes (t27-t29 in
Phase A) — all 2026-08-31, owner verbatim "I approve plan, R1 yes, R2 yes, R3 yes."
Dispatched: t27 post-sign-in navigation (both apps, returnUrl w/ open-redirect
validator), t28 mid-attempt 401 redirect, t29 dashboard count (doc-first, may stop
AWAITING RULING on semantics), t30 GET /me/roles (contracts+doc+backend, no frontend
yet). Sequencing: Phase A merges → owner bar run → /phase-done → C1 admin
theme+sidebar (consumes t30) → C2-C5 → D1-D6. Redesign code starts ONLY after
phase close per plan.

PHASE 7.5 IN FLIGHT (2026-08-31). 12 tasks (11 planned + D6b assessment-authoring
retoken, a gap in my decomposition). Merged: C1 6dec7e4, D1 ef1a5a3, C3, C2 (merged,
gate pending). Queue behind C2: D2 → C4 → D3 → D4 → D5 → D6. Reviewed-clean awaiting
queue: D6b (one MINOR OPEN: assessment-tests-mine.component.spec.ts MineRow.status is
bare `string` — retype to TestAuthoringItem['status'] so the spec enforces the
narrowing, not just the app build; dispatch when the box is quiet). NOT YET
DISPATCHED: C5 (admin applications/reports/badges/taxonomy restyle) — held
deliberately to keep the box quiet for gates.
GATE PRIORITY PROTOCOL in force: merge session owns the box; orchestrator dispatches
NO suite-running work until its queue drains (see [[knowhub-harness-gaps]] contention
escalation). Two more worktree drifts this phase (7th, 8th) — see
[[knowhub-worktree-drift]]; root cause is absolute paths defaulting to the primary.
Review yield so far this phase: baked-prerender stale homepage (D2), shared-banner
margin regression breaking 4 out-of-scope pages (D3), inert routerLinkActive that had
NEVER worked (D1), plus several test-gap backfills. Zero logic regressions reached a
branch tip.

PHASE 7 CLOSED 2026-08-31 by /phase-done: bar walked live TWICE — first walk FAILED
the audit clause (apply/submit unaudited → t31 fix: @Audited teacher.applied +
content.submitted; merge gate then caught a stale zero-audit-row assertion in the
self-mod test, fixed as before/after toEqual snapshot); re-walk 6/6 audit rows correct
actors, verdict YES. All 11 boxes ticked at 90629e6; Phase 7.5 — UI/UX redesign added
at d5e0e78 (numbered 7.5 to preserve Phase 8/9 cross-refs; boxes C1-C5 admin, D1-D6
web, Done-when incl. role-aware nav verified live as 4 roles + owner acceptance vs the
canvas). Owner (2026-08-31): "finish all tasks then I will test after redesign" — bar
run by owner NOT repeated (my agents walked it); owner tests AFTER redesign. C1 (admin
tokens+sidebar+role-nav) and D1 (web tokens+header) dispatched in parallel; C2-C5 after
C1 merges, D2-D6 after D1. @fontsource Geist deps pre-approved under "wider freedom"
ruling (pinned, reported). Deferred-open: certificate template admin CRUD (from Phase 6,
never boxed).

PHASE A COMPLETE 2026-08-31: all 6 branches merged+gated green solo, main at cc4dfd2
(~321 commits ahead, UNPUSHED): t24 992b46a, t26 b0cd436, t29 ca5b815, t30 d82d763,
t28 9e91429, t27 cc4dfd2. t27's validator cleared BOTH review tiers (Sonnet found
control-char bypass, Opus found the DefaultUrlSerializer `(`-hoist bypass + settled
the serialize∘parse fixed-point as danger-reducing). Merge caught a marker-less
semantic conflict on take-attempt.component.spec.ts (t28's new tests asserted the
old 1-arg redirect t27 changed to 2-arg) — resolved, re-gated.
NEXT: dev servers left running by the walkthrough are now STALE on the new code —
t26's proxy fix REQUIRES a web-server restart (proxy config isn't hot-reloaded), and
backend/admin have new code — so the stack must be restarted (TESTING-PHASE7.md § 0)
before the owner's bar run. Then /phase-done, then C1.
OPEN OWNER-TRIAGE (non-blocking): backend better-auth middleware has the same
startsWith('/auth') prefix bug server-side (auth code — ruling needed); admin
proxy.conf.cjs has the same unanchored '/auth' context (backlog, no /author* admin
route today). t26 implementer also found the backend better-auth middleware
has the same startsWith('/auth') prefix bug server-side (latent; shadows any future
/author* backend route) — auth-touching, owner ruling needed before fixing.
Work plan artifact: https://claude.ai/code/artifact/7dab5608-3cd2-4397-b631-104cc616a5ce
Design canvas published:
https://claude.ai/code/artifact/60657772-81d9-49bd-a98d-1849548e83d9 (9 artboards,
3 pages, accent switcher on system sheet). Owner's own bug list still not received.
See [[phase-7-decisions]] for the phase checkpoint.
