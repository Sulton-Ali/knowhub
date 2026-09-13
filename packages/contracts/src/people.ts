import { z } from 'zod';

/**
 * A minimal person summary for admin-facing surfaces that reference a user only by id
 * (docs/05-API.md § Moderation (admin panel) "Person summaries" — owner finding,
 * 2026-09-13: "`/moderation` shows `authorId` — show the author's full name or username";
 * "`/people/applications` shows `userId` — show the user's full name or username").
 * Reused, unchanged, as `moderationQueueItemSchema.author`, `moderationDetailItemSchema`'s
 * per-target `author`, and `teacherApplicationSchema.applicant` — one shape, not three.
 *
 * `displayName` is `auth_user.name` (better-auth, `NOT NULL` at signup, ADR-003) — the SAME
 * source `CertificatesRepository.findDisplayName`, `LeaderboardReadRepository` and
 * `ContentRepository.listVerifiedTeachers`/`findVerifiedTeacherById` already read for the
 * identical "who is this user" purpose (docs/05-API.md § Leaderboard's own `displayName`
 * paragraph).
 *
 * **Guaranteed non-empty (owner ruling, 2026-09-13).** `NOT NULL` alone does not rule out
 * an empty or whitespace-only `auth_user.name` (no CHECK constraint enforces non-blank).
 * `ModerationRepository.findDisplayNames`/`TeacherApplicationsRepository.findDisplayNames`
 * fall back to the LOCAL PART of `auth_user.email` (the substring before `@`) whenever
 * `name.trim()` is empty — `email` is read in the same query for this purpose only and
 * never itself exposed on this schema. This is why `displayName` is `z.string().min(1)`,
 * not a bare `z.string()`.
 *
 * No `email` field, deliberately: `GET /admin/users` (`adminUserSchema`) is the only
 * existing admin surface exposing `auth_user.email` verbatim, and it is `super_admin`-only.
 * Moderation and teacher-application surfaces are `moderator`-scoped — a wider audience —
 * so this shape does not extend that exposure to them; the email-derived fallback string
 * above is a display name, not the address itself.
 */
export const personSummarySchema = z.object({
  id: z.string(),
  displayName: z.string().min(1),
});
export type PersonSummary = z.infer<typeof personSummarySchema>;
