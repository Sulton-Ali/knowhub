import { ModerationRepository } from '../moderation/moderation.repository';
import { ReportsRepository } from '../reports/reports.repository';
import type { DbClient } from './client';
import type { DemoAccounts } from './seed-demo-accounts';
import type { DemoContentItem } from './seed-demo-content';
import type { DemoLibraryItem } from './seed-demo-library';
import { audit_log } from './schema/identity.schema';

function daysAgo(days: number): Date {
  return new Date(Date.now() - days * 24 * 60 * 60 * 1000);
}

/** `createdAt` is passed straight into the insert `values()` — `audit_log.created_at`
 * only DEFAULTs to `now()` when the caller omits it, so backdating never needs a
 * follow-up `UPDATE`. */
async function writeAudit(
  client: DbClient,
  entry: {
    actorId: string | null;
    action: string;
    targetType: string;
    targetId: string;
    before?: unknown;
    after?: unknown;
    createdAt?: Date;
  },
): Promise<void> {
  await client.db.insert(audit_log).values({
    actorId: entry.actorId,
    action: entry.action,
    targetType: entry.targetType,
    targetId: entry.targetId,
    before: entry.before ?? null,
    after: entry.after ?? null,
    ...(entry.createdAt ? { createdAt: entry.createdAt } : {}),
  });
}

export type DemoModerationResult = {
  /** The `teacher@` content item this file decided `approved`/`rejected`/
   * `changes_requested` on — `seed-demo-notifications.ts` sends `content.*` notifications
   * for the SAME items, so the review history and the inbox agree with each other. */
  teacherContentApprovedId: string;
  teacherContentRejectedId: string;
  teacherContentChangesRequestedId: string;
};

/**
 * Moderation history for content already decided (published/rejected specs from
 * `seed-demo-content.ts`), a handful of content/library reports in every `report_status`,
 * and `audit_log` rows using the SAME action vocabulary the real controllers emit
 * (`grep "action: '" backend/src/moderation backend/src/reports`) — `moderation.approve`
 * / `moderation.reject` (target type `moderation_decision`, target id the decided item's
 * own id — `ModerationController`'s `@Audited` on `approve`/`reject`) and `report.resolve`
 * (target type `report`, target id the report's own id — `ModerationReportsController`).
 * Filing a report is NOT `@Audited` anywhere in the real code (only resolving one is), so
 * this file does not invent an audit row for it either.
 * `content_items`/`library_items` already sitting `in_review` (from
 * `seed-demo-content.ts`/`seed-demo-library.ts`) are deliberately left WITHOUT a review
 * row — they are the live queue, not history.
 */
export async function seedDemoModeration(
  client: DbClient,
  accounts: DemoAccounts,
  content: DemoContentItem[],
  library: DemoLibraryItem[],
): Promise<DemoModerationResult> {
  const moderationRepo = new ModerationRepository(client);
  const reportsRepo = new ReportsRepository(client);

  const publishedContent = content.filter((item) => item.status === 'published');
  const rejectedContent = content.filter((item) => item.status === 'rejected');
  const archivedContent = content.filter((item) => item.status === 'archived');
  const inReviewContent = content.filter((item) => item.status === 'in_review');

  for (const item of [...publishedContent.slice(0, 4), ...archivedContent]) {
    await moderationRepo.insertReview({
      targetType: 'content',
      targetId: item.id,
      revisionNo: null,
      reviewerId: accounts.moderator.userId,
      decision: 'approved',
      reason: null,
    });
    await writeAudit(client, {
      actorId: accounts.moderator.userId,
      action: 'moderation.approve',
      targetType: 'moderation_decision',
      targetId: item.id,
    });
  }

  for (const item of rejectedContent) {
    await moderationRepo.insertReview({
      targetType: 'content',
      targetId: item.id,
      revisionNo: null,
      reviewerId: accounts.moderator.userId,
      decision: 'rejected',
      reason: 'Manba havolalari va faktlar aniq ko‘rsatilmagan, qayta ko‘rib chiqing.',
    });
    await writeAudit(client, {
      actorId: accounts.moderator.userId,
      action: 'moderation.reject',
      targetType: 'moderation_decision',
      targetId: item.id,
    });
  }

  // One `changes_requested` decision — the third `moderation_decision` enum member,
  // folded into the same reject endpoint/action in the real API
  // (`packages/contracts/src/moderation.ts`'s reject-request `decision` field). Left on
  // an item still `in_review` — the teacher resubmitted and it is back in the queue.
  const teacherChangesRequestedTarget = inReviewContent.find((item) => item.author === 'teacher');
  if (!teacherChangesRequestedTarget) {
    throw new Error('seedDemoModeration: no teacher-authored in_review item for changes_requested');
  }
  await moderationRepo.insertReview({
    targetType: 'content',
    targetId: teacherChangesRequestedTarget.id,
    revisionNo: null,
    reviewerId: accounts.moderator.userId,
    decision: 'changes_requested',
    reason: 'Manbalarni yangilang va misollarni kengaytiring, so‘ng qayta yuboring.',
  });
  await writeAudit(client, {
    actorId: accounts.moderator.userId,
    action: 'moderation.reject',
    targetType: 'moderation_decision',
    targetId: teacherChangesRequestedTarget.id,
  });

  const teacherContentApproved = publishedContent.find((item) => item.author === 'teacher');
  const teacherContentRejected = rejectedContent.find((item) => item.author === 'teacher');
  if (!teacherContentApproved || !teacherContentRejected) {
    throw new Error('seedDemoModeration: missing teacher-authored approved/rejected content');
  }

  const publishedLibrary = library.filter((item) => item.status === 'published');
  for (const item of publishedLibrary.slice(0, 3)) {
    await moderationRepo.insertReview({
      targetType: 'library_item',
      targetId: item.id,
      revisionNo: null,
      reviewerId: accounts.moderator.userId,
      decision: 'approved',
      reason: null,
    });
  }
  const rejectedLibrary = library.filter((item) => item.status === 'rejected');
  for (const item of rejectedLibrary) {
    await moderationRepo.insertReview({
      targetType: 'library_item',
      targetId: item.id,
      revisionNo: null,
      reviewerId: accounts.moderator.userId,
      decision: 'rejected',
      reason: 'Havola ishlamayapti yoki manba ishonchli emas.',
    });
  }

  // --- Reports (open / resolved / dismissed) — filing itself is never audited ---
  const reportTargets = publishedContent.slice(0, 3);
  if (reportTargets[0]) {
    await reportsRepo.insert({
      reporterId: accounts.student.userId,
      targetType: 'content',
      targetId: reportTargets[0].id,
      reason: 'Noto‘g‘ri ma’lumot',
      details: 'Ushbu maqolada bir nechta faktik xato bor deb o‘ylayman.',
    });
    // Left `open` — the live queue needs at least one row to show.
  }
  if (reportTargets[1]) {
    const report = await reportsRepo.insert({
      reporterId: accounts.student2.userId,
      targetType: 'content',
      targetId: reportTargets[1].id,
      reason: 'Nomaqbul til',
      details: null,
    });
    await reportsRepo.resolve({
      id: report.id,
      status: 'resolved',
      resolvedBy: accounts.moderator.userId,
      resolvedAt: new Date(),
    });
    await writeAudit(client, {
      actorId: accounts.moderator.userId,
      action: 'report.resolve',
      targetType: 'report',
      targetId: report.id,
    });
  }
  if (reportTargets[2]) {
    const report = await reportsRepo.insert({
      reporterId: accounts.applicant.userId,
      targetType: 'content',
      targetId: reportTargets[2].id,
      reason: 'Boshqa',
      details: 'Bu material takrorlanayotganga o‘xshaydi.',
    });
    await reportsRepo.resolve({
      id: report.id,
      status: 'dismissed',
      resolvedBy: accounts.moderator.userId,
      resolvedAt: new Date(),
    });
    await writeAudit(client, {
      actorId: accounts.moderator.userId,
      action: 'report.resolve',
      targetType: 'report',
      targetId: report.id,
    });
  }
  if (publishedLibrary[0]) {
    await reportsRepo.insert({
      reporterId: accounts.student.userId,
      targetType: 'library_item',
      targetId: publishedLibrary[0].id,
      reason: 'Havola ochilmayapti',
      details: 'Havolani bosganimda 404 xatosi chiqadi.',
    });
  }

  // Bootstrap-style audit trail for the role grants `seed-demo-accounts.ts` performed
  // directly (bypassing `UsersRolesService#grantRole`, which would otherwise have
  // written these itself) — backdated so the audit log has spread, not a single instant.
  const roleGrants: Array<{ userId: string; role: string; daysAgo: number }> = [
    { userId: accounts.moderator.userId, role: 'moderator', daysAgo: 60 },
    { userId: accounts.teacher.userId, role: 'teacher', daysAgo: 55 },
    { userId: accounts.teacher2.userId, role: 'teacher', daysAgo: 50 },
  ];
  for (const grant of roleGrants) {
    await writeAudit(client, {
      actorId: accounts.superadmin.userId,
      action: 'role.granted',
      targetType: 'user',
      targetId: grant.userId,
      after: { role: grant.role, grantedBy: accounts.superadmin.userId },
      createdAt: daysAgo(grant.daysAgo),
    });
  }

  return {
    teacherContentApprovedId: teacherContentApproved.id,
    teacherContentRejectedId: teacherContentRejected.id,
    teacherContentChangesRequestedId: teacherChangesRequestedTarget.id,
  };
}
