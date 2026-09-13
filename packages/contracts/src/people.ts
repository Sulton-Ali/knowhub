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
 * paragraph). Never null or empty by construction — no `user_profiles` first/last-name
 * concatenation or email-local-part fallback sits on top of it; none of this repo's
 * existing `displayName` precedents use one either.
 *
 * No `email` field, deliberately: `GET /admin/users` (`adminUserSchema`) is the only
 * existing admin surface exposing `auth_user.email`, and it is `super_admin`-only.
 * Moderation and teacher-application surfaces are `moderator`-scoped — a wider audience —
 * so this shape does not extend that exposure to them.
 */
export const personSummarySchema = z.object({
  id: z.string(),
  displayName: z.string(),
});
export type PersonSummary = z.infer<typeof personSummarySchema>;
