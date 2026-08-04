# 01 — Overview

## Elevator pitch

KnowHub is an open teaching platform where anyone with knowledge worth sharing —
teachers, professors, mentors, practitioners — publishes it and proves that people
actually learned it. A visitor reads **posts**, watches **video** (embedded from
YouTube/Vimeo), browses **photo materials**, and follows a curated **library** of links
to books, articles, laws and norms. A registered student takes **tests**, earns
**points and a rating**, unlocks **badges**, and receives a **verifiable certificate**
signed by the teacher who set the test.

The platform is trilingual (Uzbek / Russian / English) from day one, has a separate
admin panel for moderation and teacher verification, and ships a student mobile app.

This is also the **AI-native** project in the portfolio: the owner writes zero
production code. Architecture, decomposition, review and acceptance are human; every
line of implementation comes from directed AI agents. See `08-AI-WORKFLOW.md` — that
process is a deliverable of this project, not a side note.

## Goals

- **Registration must pay for itself immediately.** Anonymous visitors can read
  everything. The moment you sign in you get the thing you cannot get otherwise:
  attempt a test, keep a score, hold a rating, own a certificate. Auth is not a wall in
  front of content — it is the gate to _proof of learning_.
- **Certificates that mean something.** Every certificate carries a public
  verification code and resolves at a public URL that anyone — an employer, a
  university — can check without an account. A certificate nobody can verify is a JPEG.
- **Trilingual by construction, not by translation pass.** UI strings and user content
  are separately localised. A post can exist in Uzbek only, in all three languages, or
  in two — and search, listing and fallback all have to behave correctly in each case.
  Retrofitting this is a rewrite, so it lands in Phase 1.
- **Moderation is a first-class workflow.** Open publishing without a review queue
  becomes a spam farm. Content moves `draft → in_review → published` (or `rejected`
  with a reason), teachers are verified by an admin before they can publish, and every
  moderation decision is written to an audit log.
- **Honest test results.** Server-authoritative timers, question-pool sampling,
  per-attempt shuffling, and correct answers that never reach the client until the
  attempt is submitted. Not exam-hall proctoring — but not trivially cheatable either.
- **Fast on a slow phone.** The primary audience is on mobile data. Cursor-paginated
  lists, responsive image variants (AVIF/WebP), no client-side rendering of the public
  content pages that matter for SEO.

## Non-goals (MVP)

- **AI features inside the product.** No question generation, no semantic search, no
  auto-grading, no chatbot. "AI-native" here means AI _builds_ KnowHub; it is not a
  feature of KnowHub. Product AI is deliberately deferred to Phase 9 (post-launch).
- **Self-hosted video.** Video is an external URL (YouTube/Vimeo) rendered as a
  privacy-mode embed. No uploads, no transcoding, no HLS, no storage cost. The schema
  is shaped so self-hosting can be added later without a migration of existing rows.
- **Payments.** Nothing is sold in the MVP. Price and access fields exist in the data
  model so paid learning paths do not require a schema rewrite, but no payment provider
  is integrated and no checkout exists.
- **Multi-tenancy.** One global catalog, one community. No per-school isolated spaces,
  no per-tenant branding, no tenant-scoped queries.
- **Live sessions**, cohorts with deadlines, assignments, SCORM/xAPI/LTI export.
- **Authoring on mobile.** The mobile app is student-only. Teachers and admins use web.
- **Enterprise SSO / SAML.** Email+password plus Google and Apple OAuth is enough.

## Personas

| Persona                  | Needs                                                                                                                                                                                                             | Where they work |
| ------------------------ | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------- |
| **Visitor** (anonymous)  | Read posts, watch videos, browse the library and teacher profiles. Hits a sign-in prompt only when starting a test.                                                                                               | Web, mobile     |
| **Student** (registered) | Take tests, see per-question review afterwards, track rating and streak, collect badges, download and share certificates, bookmark content, resume where they stopped.                                            | Web, mobile     |
| **Teacher** (verified)   | Apply for verification, publish posts / media / library items, author tests and question banks, import questions in bulk, issue badges and certificates by hand, see who passed and which questions are too hard. | Web only        |
| **Moderator** (admin)    | Work the review queue, approve or reject with a reason, verify teacher applications, handle reports on comments and content, manage categories and tags.                                                          | Admin panel     |
| **Super-admin** (owner)  | Everything a moderator can do, plus manage admin accounts and roles, view platform-wide analytics, and read the audit log.                                                                                        | Admin panel     |

Roles are additive and stored per user: a `teacher` is also a `student` and keeps their
own rating. `moderator` and `super_admin` are platform roles granted only from the admin
panel, never self-assigned.

## MVP user stories

**Visitor**

- As a **visitor**, I can browse published posts, videos, photo materials and library
  items filtered by category, tag and language, and read a teacher's public profile.
- As a **visitor**, I can open a test's description and see its rules (time limit,
  question count, pass score, attempts allowed) but I am asked to sign in to start it.

**Student**

- As a **student**, I can register with email, first name, last name and date of birth,
  verify my email, and sign in — or use Google/Apple.
- As a **student**, I can start a test, see a server-authoritative countdown, answer
  questions one at a time, and have my progress survive a refresh or a lost connection.
- As a **student**, I can submit an attempt and immediately see my score, pass/fail,
  which questions I got wrong, and the teacher's explanation for each.
- As a **student**, I can see my total points, my position on the global and per-subject
  leaderboards, and the badges I have earned.
- As a **student**, when I pass a test that grants one, I receive a **certificate** with
  a unique code, download it as PDF, and share a public verification link.
- As a **student**, I can bookmark content, follow a **learning path**, and see my
  progress through it as a percentage.
- As a **student**, I can switch the interface between Uzbek, Russian and English, and
  see content in my language where it exists — with a clearly marked fallback where it
  does not.

**Teacher**

- As a **student**, I can apply to become a teacher by submitting a bio, subjects and
  credentials, and see the status of my application.
- As a **verified teacher**, I can write a post in a rich-text editor, upload images,
  attach a YouTube/Vimeo URL, choose categories and tags, provide translations, and
  submit it for review.
- As a **verified teacher**, I can build a question bank and assemble tests from it,
  set a time limit, pass score, attempt limit, and how many questions to sample from the
  pool.
- As a **verified teacher**, I can import questions in bulk from CSV/XLSX instead of
  typing them into a form.
- As a **verified teacher**, I can see per-test analytics: attempts, pass rate,
  average score, and which questions are answered wrong most often.
- As a **verified teacher**, I can issue a badge or a certificate to a specific student
  by hand, with a reason.

**Moderator / admin**

- As a **moderator**, I can see everything pending review in one queue, open it, and
  approve or reject it with a reason that reaches the author.
- As a **moderator**, I can review teacher applications and verify or decline them.
- As a **moderator**, I can manage the category tree and tag vocabulary in all three
  languages.
- As a **super-admin**, I can grant and revoke admin roles and read an audit log of
  every moderation and role change.

## Stretch user stories (post-MVP, tracked in the roadmap)

- As a **student**, I can comment and ask questions under a post, and the teacher can
  answer.
- As a **student**, I get a push notification when a teacher I follow publishes.
- As a **student**, I keep a daily streak and see a weekly goal.
- As a **student**, I can read saved posts with no connection (offline cache).
- As a **teacher**, I can schedule a post to publish at a future time.
- As a **teacher**, I can generate draft questions from my own post using AI and edit
  them before publishing (**Phase 9**).

## Definition of done (MVP)

The MVP is done when **all** of the following hold end to end, on the deployed
environment, not on a laptop:

1. A visitor can browse published content in all three languages without an account.
2. A user can register → verify email → sign in → start a test → submit it → see a
   per-question review → see their points increase and their leaderboard rank change.
3. Passing a certificate-granting test produces a PDF certificate whose verification
   URL resolves publicly and shows the holder, test, teacher, score and issue date.
4. A student can apply to be a teacher, an admin can verify them, and the newly
   verified teacher can publish a post that goes through the review queue and appears
   in the public catalog.
5. A test attempt cannot be cheated by reading the network response: correct answers
   are absent from every payload sent before submission, verified by an automated test.
6. The timer is server-authoritative: an attempt submitted after its deadline is
   rejected regardless of what the client claims, verified by an automated test.
7. Both Angular apps build and deploy on Netlify; the API, worker, Postgres, Redis,
   MinIO and Caddy run under Docker Compose on the VPS with working HTTPS.
8. The Expo app authenticates against the same API, takes a test, and displays a
   certificate.
9. CI runs lint, typecheck, unit tests and integration tests against real Postgres and
   Redis (Testcontainers) on every PR, and blocks merge on failure.
10. `docs/06-ROADMAP.md` Phase 1–8 checkboxes are ticked via `/phase-done`, never by
    hand.

## Success metrics

The portfolio question this project answers is _"can this person direct an agent fleet
to build and ship a real multi-app product?"_ — so the metrics are about the process as
much as the product:

1. **Human-written production lines: 0.** Tracked honestly. Config tweaks and one-line
   fixes count as violations and get logged in `08-AI-WORKFLOW.md`.
2. **Review catch rate** — share of agent-authored PRs where the reviewer agent or the
   owner found a real defect before merge. A rate near zero means the review gate is
   theatre, not that the agents are perfect.
3. **Rework rate** — share of phases needing a second pass because the spec was
   ambiguous. This is the number that measures _the owner_, not the agents.
4. **Test-attempt correctness** — zero answer leaks and zero accepted post-deadline
   submissions across the integration suite. This is the one place a bug is genuinely
   embarrassing.
