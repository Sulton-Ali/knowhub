---
name: phase-7-5-resume
description: 'Phase 7.5 CLOSED 2026-09-15 (50c178d) — history of the redesign rounds; Phase 8 mobile is current; backlog list inside'
metadata:
  node_type: memory
  type: project
  originSessionId: 2eb439e2-07fb-4bc8-9b69-55815c7ed5ed
  modified: 2026-09-03T14:34:52.406Z
---

Written for a NEW SESSION picking up the Phase 7.5 redesign. Prior session's background
agents (merge session + reviewers) died with it — all work is safe in git.

## 2026-09-13 (evening) — OWNER ADMIN ROUND 2 (superadmin walk): F1–F6

DONE 2026-09-15: F14 web mobile menu merged ab9b916; main PUSHED to origin
(730e11c..ab9b916, 70 commits, fast-forward). main == origin/main. Phase 8 (mobile app)
is CURRENT — next action: /phase-start. Backlog unchanged (report reporter UUID, web
report button + sign-in raw slate classes, dashboard mono decimal, dev-DB pollution,
owner full manual media test after Phase 8).
OWNER PLAN 2026-09-15 (after close): (1) F14 web mobile menu (worktree f14-web-mobile-menu,
branch phase-7.5/f14-web-mobile-menu) → review → merge; (2) then PUSH main to origin
(owner-directed sync; no prod, deploy-api.yml fails harmlessly at the VPS step);
(3) then Phase 8 mobile via /phase-start.
PHASE 7.5 CLOSED 2026-09-15 by /phase-done → commit 50c178d (11 boxes ticked, phase log row, AGENTS current phase = Phase 8). main 67 commits ahead of origin, UNPUSHED (owner directs pushes; no prod). Dev servers running. NEXT: owner decides web mobile-nav; Phase 8 = mobile app (/phase-start).
EARLIER: F10 693b2c6, F11 f01eede, F12 059aeb5, F13 c3c3f68 all
merged+gated; docs skip baseline 38b05aa. main c3c3f68, 66 commits ahead of origin,
UNPUSHED. Running /phase-done now (owner: "after fixing my findings you can close the
phase"). BACKLOG after close: web has NO mobile nav (<640 nav hidden, no menu button —
owner asked, no answer yet); report detail reporter UUID; dashboard mono decimal; dev-DB
test pollution; 18 worktrees to remove (e1–e6, f1,f2,f4–f13); merge-lock rule for
merge briefs (see harness gaps).
OWNER RULINGS 2026-09-15 (evening): admin "looks very good"; web "looks good". Last
findings: F10 admin fixed viewport shell (only content scrolls); F11 web sticky header;
F12 REMOVE the public web /categories browse page + nav link (categories = filters only).
Owner: "After fixing my findings you can close the phase" → run /phase-done after
F10/F11/F12 merge (owner acceptance clause satisfied by this message). Owner will do the
full manual UI test (real video links, photos, content) AFTER the mobile app (Phase 8).
Branches: f10 phase-7.5/f10-admin-fixed-shell (worktree f10-fixed-shell), f11
phase-7.5/f11-web-fixed-header (daa0e93, worktree f11-web-sticky-header), f12
phase-7.5/f12-web-remove-categories-page stacked on f11 (worktree f12-web-drop-categories).
PREVIOUS: round 2 COMPLETE — main 8ecc94c (…F7 728fd08, F9 lang switcher
2b51fa9, F8 dialog cascade 8ecc94c), 55 commits ahead of origin, unpushed, all gates green
(admin 315 tests). Screenshot pass done (scratchpad/final/); dev servers running
(api 3000, worker, web 4200, admin 4201 from main). OWNER TESTING NOW. Open, not fixed:
report detail shows reporter UUID (reports not in the names task); dashboard pass-rate
mono decimal spacing; dev DB has 11 t8-poison-attempt-* categories (test pollution, see
[[knowhub-tests-pollute-dev-db]]) — reseed needs owner wipe. 15 worktrees under
.claude/worktrees to clean after acceptance (e1–e6, f1–f9 minus f3).
OLDER: ALL round-2 admin work merged+gated — main 728fd08 (F1 c0a4e7f,
F2 825f0ff, F6 83e5fc5, F5 8d4f9d9, F4 2d02c02, F23 0dd79d0, F7 728fd08); 47 commits
ahead of origin, unpushed. Screenshot verification pass dispatched (scratchpad/final/),
admin dev server left running on 4201 for the owner. NEXT: send owner screenshots →
owner tests admin → next findings or web. Worktrees f1,f2,f23,f4,f5,f6,f7 + e1–e6 still
on disk under .claude/worktrees — clean up after owner acceptance.
OLDER: main 2d02c02 = F1,F2,F5,F6,F4 merged+gated (admin 308 tests). F23 names
UI (d8fe9f5) MERGING now. F7 font-size fix DISPATCHED (worktree f7-font-size, branch
phase-7.5/f7-admin-font-size-tokens, waits for the f23 merge before branching). After F7:
screenshot verification pass → SendUserFile → owner tests admin → web findings next.
Backlog notes from reviews: sign-in doc comment still cites deleted BadgeFormComponent;
dialog-shell footer row should flex-wrap; moderation detail cold-cache path shows no author;
teacher-application-detail dl still 2-col; badges viewLink key labels an Edit button;
07-DEVOPS backend skip baseline says 25, runs show 26.
OLD STATE: merged on main — F1 login c0a4e7f, F2 names backend 825f0ff,
F6 buttons 83e5fc5 (gate running). F5 dialog height: branch phase-7.5/f5-… at 867b104

- one-line h-full fix pending → re-check → merge. Wave B DISPATCHED on main@83e5fc5:
  F4 badge dialog (worktree f4-badge-dialog, branch phase-7.5/f4-admin-badge-dialog),
  F23 names UI + moderation detail tidy (worktree f23-admin-names-ui, branch
  phase-7.5/f23-admin-person-names-ui, owns port 4201 for screenshots). AFTER wave B:
  F7 = app-wide admin font-size fix (120× `text-[var(--kh-text-*)]` compile to color:,
  18 files; use `text-[length:var(…)]` or @theme; add a guards.sh grep) + a final
  screenshot verification pass → SendUserFile to owner → owner tests → web findings.

Owner findings: F1 login page ugly/misplaced → modern, background pattern; F2 /moderation
shows authorId → author name (list + detail; detail fields messy, check in browser);
F3 /people/applications shows userId → name; F4 badge create/edit → dialogs; F5 dialogs
taller than screen → cap 85–90vh + body scroll; F6 identical action buttons everywhere
(like /badges). Owner tests in SMALL PORTIONS after each batch; wants browser checks.
Wave A dispatched (worktrees f5-dialog-height, f6-admin-buttons, f1-admin-login,
f2-names-backend; branches phase-7.5/f5-…, f6-…, f1-…, f2-admin-person-names-contracts).
Wave B after A merges: F4 badge dialogs; F2/F3 admin UI (names + moderation detail tidy);
then a browser verification pass + screenshots (SendUserFile to owner).

## 2026-09-13 (later) — OWNER ADMIN FINDINGS BATCH: E1–E5 MERGED, E6 GATING

Owner's 5 admin findings → tasks: E1 demo seed (db:seed:demo, 9 accounts, pw
Knowhub-Test-2026!), E2 shared kh-page-header + CDK KhDialogService/kh-dialog-shell,
E3 categories as table + dialog, E4 tags dialog, E5 responsive shell/drawer/lists,
E6 dialog closeDisabled while saving. Merges on main: b14cd90 E2, a3b2f26 E1,
3b5ac13 E3, 190dda1 E4, 632f36a E5; E6 (508b2e6) merge session running. All Opus
reviews found real defects (illegal notification types in seed, inert-blocked focus,
untested form= wiring) — the Opus-reviews ruling is paying off. Every branch/worktree
still exists under .claude/worktrees/ (e1-demo-seed, e2-admin-primitives,
e3-admin-categories, e4-admin-tags, e5-admin-responsive, e6-dialog-close-guard) —
clean up after owner acceptance. Badges form stays a separate route (not a dialog) —
owner not yet asked. 07-DEVOPS says 25 backend skips baseline; runs show 26 (unowned nit).
LOCAL DB holds the FIRST seed run (illegal notification rows → student inbox 500s):
owner must run `! pnpm dev:infra:down -v` (classifier blocks the orchestrator), then
orchestrator: dev:infra → db:migrate → db:seed → db:seed:demo from main → restart
4 dev servers (admin: `pnpm --filter admin dev --port 4201`). Then owner tests admin;
web findings come after.

## 2026-09-13 — STACK UP FOR OWNER TEST; FLEET MODELS RE-RULED

`main` = **7cd3e0d** (docs: fleet models), pushed state = 730e11c + this one unpushed
docs commit. **Owner ruling 2026-09-13 (in AGENTS.md/CLAUDE.md/08-AI-WORKFLOW/.claude/agents):
Fable 5.1 orchestrates, Opus 5 is the DEFAULT reviewer (all branches), Sonnet 5
executes (implementer/db/merge sessions), Haiku reads/writes/searches.
Correctness-critical = Opus primary + Sonnet second reviewer (inverted from before).**
SAME MACHINE after all: the Docker Postgres volume is the OLD one — all audit/bar
accounts from 2026-08-31 still exist (moderator.phase7@example.com is verified +
super_admin; superadmin.audit@ also super_admin), plus ~2700 integration-test fixture
users (noise, harmless). aziza.teacher.test@ NOT registered yet.
Stack: all containers healthy, 27/27 migrations applied, seed ran. Dev servers started
by the orchestrator (nohup, logs in session scratchpad/logs/): api :3000, worker,
web :4200, admin :4201. GOTCHA: `pnpm --filter admin dev -- --port 4201` (as written in
TESTING-PHASE7.md) FAILS — pnpm forwards the `--` to ng; use
`pnpm --filter admin dev --port 4201`.
NEXT: owner tests manually → gives mistakes + feature list → triage → fix pipeline
(Opus reviews now) → acceptance → /phase-done.

## PUSHED + OWNER MOVING MACHINES (2026-09-03)

`main` PUSHED to origin at **730e11c** (366 commits: all Phase 6/7/7.5 work + a docs
commit recording the ruling below). **Owner ruling 2026-09-03: there is NO production
environment yet** — the old "push = prod deploy" rule is suspended; deploy-api.yml fires
on the push but fails harmlessly at the VPS step. Owner creates prod AFTER their full
Phase 7.5 test; then the old rule returns (pre-prod blockers: docker-compose.prod.yml
missing from repo, citext extension before 0017 — now recorded in AGENTS.md itself).
Owner is continuing development ON A NEW MACHINE. What does NOT transfer via git: this
memory directory, untracked TESTING-PHASE7.md, infra/.env, and the local Docker DB
volumes — so the audit/bar test accounts (student.audit@…, bar2-…@…) do NOT exist on the
new machine; a fresh machine needs cp infra/.env.example → .env, dev:infra, db:migrate,
db:seed, and re-created test accounts. Everything else below still stands (Phase 7.5
awaiting owner mistakes/features list + acceptance → /phase-done).

## FINAL — REDESIGN COMPLETE, BAR HOLDS, AWAITING OWNER ACCEPTANCE (2026-08-31)

ALL 14 branches merged. `main` = **c193467**, 365 commits ahead, NEVER pushed. Gates:
backend 1447 / admin 240 / web 455, `guards: OK`. Final delta walk PASSED: all four
roles live-verified in both apps (super_admin sees Users&roles, moderator doesn't,
student gets graceful 403), six browse pages fully retokened (0 slate-_, 0 mat-_ on
restyled pages, was 16), evidence + 60+ screenshots in scratchpad/phase75-bar/.
VERDICT: bar holds minus ONLY the owner-acceptance clause.
Dev servers RUNNING on c193467: api :3000, worker, web :4200, admin :4201.
Test accounts: student.audit@example.com + superadmin.audit@example.com
(Audit-Phase7-2026!), bar2-student@example.com = verified teacher + bar2-mod@example.com
= moderator (BarPhase7-2026!).
Known accepted notes for the owner: /me/teacher-application 404 console entry is by
design; admin auth pages (sign-in etc.) still Material (re-themed, accepted); attempt
screens live render pending a published test (owner's flow covers); index.html Roboto
link is dead scaffold weight (future cleanup); D2b (author/category names in list
contracts) still open backlog.
OWNER PARTIAL TEST (2026-08-31 evening): owner tested some aspects, says "we need to
fix some mistakes and add a new features" — SPECIFICS NOT YET GIVEN, coming with their
full test on 2026-09-01. ACCEPTANCE NOT GIVEN → /phase-done NOT run, all 12 Phase 7.5
boxes still unchecked (correct). Everything SHUT DOWN at owner's request: dev servers
killed, `pnpm dev:infra:down` (WITHOUT -v — DB volumes preserved, test accounts/data
intact for tomorrow). To resume testing: `pnpm dev:infra` → the four dev servers
(admin on 4201) → accounts in the FINAL block above.
NEXT SESSION: (1) get the owner's mistake list + feature requests, triage into
fix tasks (pre-acceptance, on Phase 7.5) vs new-feature tasks (owner rules where they
live — possibly new phase boxes); (2) fix pipeline as usual; (3) owner full test →
acceptance → /phase-done; (4) then the ~365-commit push decision (pre-push checks in
[[phase-6-review-carryforwards]] REQUIRED). Owner deletes TESTING-PHASE7.md.

## UPDATE — ALL MERGES COMPLETE (2026-08-31, later) — superseded by FINAL above

ALL 10 remaining branches merged and gated green. `main` = **abb9c8a**, 359 commits
ahead of origin, NEVER pushed. All worktrees removed, all phase-7.5 branches deleted.
Final counts: backend 1447, admin 239, web 431, `guards: OK` on every gate. The i18n
union ledger fully honored (verified per-merge). The 12-task redesign is DONE in code.
BAR WALK RESULT (2026-08-31): close but not clean. Holds: all boxed pages render from
tokens (computed-style proof), teacher-only Author links proven across 5 web roles,
moderator correctly lacks Users&roles. Gaps → TWO FINAL SLICES DISPATCHED:
(1) D7 phase-7.5/d7-web-browse-pages-retoken — content-list, library-list, categories
browser, search, teacher-profile, certificate-verify were in NO box (style seam one
click from home); (2) C6 phase-7.5/c6-admin-material-residue — admin language-switcher
mat-select + two moderation mat-spinners (16 .mat-* classes + stray Roboto fetch).
Also: super_admin live nav check blocked by the auth rate limiter (agent rightly
refused to bypass; background retry after 723s TTL — resume agent a3caaccf27f4e51ef
to collect); attempt screens unverified live (dev DB has NO published test — owner's
own test flow will cover); /me/teacher-application 404 console noise is BY DESIGN
(tell owner). Dev servers RUNNING fresh on abb9c8a (web:4200 admin:4201 api:3000).
REMAINING: D7+C6 → review → serial merge → bar re-check (super_admin + new pages) →
OWNER ACCEPTANCE (bar's final clause) → /phase-done ticks 12 boxes (D7/C6 fold into
the D-box/C-box completeness, no new roadmap boxes). Everything below this line is the
OLD mid-queue state, kept for history.

## State at handoff (2026-08-31) — SUPERSEDED, see UPDATE above

`main` = **60568aa** (`merge(admin): phase-7.5/c2-admin-moderation-restyle`).
Primary tree clean except the untracked `TESTING-PHASE7.md` (owner's temp test doc —
leave it; owner deletes it).

**Merged into main:** C1 (6dec7e4 admin tokens/fonts/sidebar+role-nav), D1 (ef1a5a3 web
tokens/header), C3 (dashboard), C2 (60568aa moderation pages — **its post-merge gate had
NOT yet reported green when the session ended; a gate was running at that moment**).

**FIRST ACTION for the new session:** determine whether that C2 gate finished.
`pgrep -f "pnpm verify"` — if still running, wait for it; look for the literal
`guards: OK`. If no gate is running and you cannot find its result, RE-RUN
`pnpm verify` on main solo, unpiped. C2's diff is admin+i18n only; two earlier attempts
failed with vitest worker-fork crashes (zero assertion failures) purely from box
contention — that is a FALSE red, do not reset main on it.

**Branches reviewed clean, awaiting merge** (worktrees under `.claude/worktrees/`):

| branch                                         | tip     | scope                                                   |
| ---------------------------------------------- | ------- | ------------------------------------------------------- |
| phase-7.5/d2-web-home-restyle                  | 95ed10c | web home + app.routes.server (home → RenderMode.Server) |
| phase-7.5/c4-admin-users-restyle               | a450bfe | admin users list+detail                                 |
| phase-7.5/d3-web-detail-restyle                | 76c3e07 | web content/library detail + shared banner              |
| phase-7.5/d4-web-attempt-restyle               | e7232ab | attempt screens (logic-frozen)                          |
| phase-7.5/d5-web-profile-restyle               | 67ca934 | profile/notifications/leaderboard                       |
| phase-7.5/d6-web-author-restyle                | 0d75278 | author area (8 components) + content-mine spec          |
| phase-7.5/d6b-web-assessment-authoring-retoken | 0643d11 | assessment authoring pages                              |

Merge them SERIALLY, one `pnpm verify` at a time, fresh merge session (wrote none of
them). i18n union rule: every branch adds keys to `packages/i18n/{en,ru,uz}.json`;
keep ALL additions and honor ALL removals (moderation.detail.reject, content.feedLink,
roles.searchButton, roles.detail.name, roles.detail.status, profile.title,
profile.becomeTeacher.description); run `pnpm --filter @knowhub/i18n test` before each
gate.

## Still to do

1. **D6b MINOR (open):** `assessment-tests-mine.component.spec.ts` types `MineRow.status`
   as bare `string` — retype to `TestAuthoringItem['status']` so the spec enforces the
   narrowing, not just the app build. One-line fix on its branch before/with its merge.
2. **C5 NOT DISPATCHED** (last redesign task): admin applications, reports, badges,
   categories, tags — restyle to the C1 token system with real empty states, following
   the C2/C4 patterns now on main. Mockups: the scratchpad `design/` dir may be gone;
   the design system is reproducible from `admin/src/styles/tokens.css` + merged pages.
3. **Phase 7.5 bar run** (its Done-when is in `docs/06-ROADMAP.md`): every page renders
   from the shared tokens, nav shows only what the signed-in role can use — verified
   live as student/teacher/moderator/super_admin — plus a green `pnpm verify`, then the
   owner accepts against the design canvas.
4. `/phase-done` for Phase 7.5, then hand back to the owner to TEST (their standing
   instruction: "finish all tasks then I will test after redesign").

## Hard-won operating rules (do not relearn these)

- **NEVER push.** main is ~330 commits ahead of origin; a push deploys to prod and runs
  migrations. Owner decision only.
- **Gate priority:** while a merge session gates, dispatch NO suite-running work —
  implementer/reviewer full-suite runs starve the gate's vitest pool and produce false
  reds. Batch implementer waves BETWEEN gate windows.
- **Worktree drift** (8 incidents): every brief must demand worktree-PREFIXED absolute
  paths in every file operation — absolute paths default to the primary checkout.
- Design canvas: https://claude.ai/code/artifact/60657772-81d9-49bd-a98d-1849548e83d9
- Work plan: https://claude.ai/code/artifact/7dab5608-3cd2-4397-b631-104cc616a5ce

See [[phase-7-ui-audit]] for the full phase narrative and [[knowhub-harness-gaps]] for
the contention/false-red signatures.
