import { eq } from 'drizzle-orm';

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
  const [row] = await client.db
    .insert(audit_log)
    .values({
      actorId: entry.actorId,
      action: entry.action,
      targetType: entry.targetType,
      targetId: entry.targetId,
      before: entry.before ?? null,
      after: entry.after ?? null,
    })
    .returning({ id: audit_log.id });
  if (entry.createdAt && row) {
    await client.db
      .update(audit_log)
      .set({ createdAt: entry.createdAt })
      .where(eq(audit_log.id, row.id));
  }
}

/**
 * Moderation history for content already decided (published/rejected specs from
 * `seed-demo-content.ts`), a handful of content/library reports in every `report_status`,
 * and `audit_log` rows for the moderator/super-admin actions this file simulates
 * (`docs/04-DATA-MODEL.md` § 9 — "every insert or delete [on `user_roles`] writes an
 * audit_log row"; this covers the equivalent for moderation decisions, since those
 * decisions are being written directly rather than through `ModerationService#decide`).
 * `content_items`/`library_items` already sitting `in_review` (from
 * `seed-demo-content.ts`/`seed-demo-library.ts`) are deliberately left WITHOUT a review
 * row — they are the live queue, not history.
 */
export async function seedDemoModeration(
  client: DbClient,
  accounts: DemoAccounts,
  content: DemoContentItem[],
  library: DemoLibraryItem[],
): Promise<void> {
  const moderationRepo = new ModerationRepository(client);
  const reportsRepo = new ReportsRepository(client);

  const publishedContent = content.filter((item) => item.status === 'published');
  const rejectedContent = content.filter((item) => item.status === 'rejected');
  const archivedContent = content.filter((item) => item.status === 'archived');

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
      action: 'content.published',
      targetType: 'content',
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
      action: 'content.rejected',
      targetType: 'content',
      targetId: item.id,
    });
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

  // --- Reports (open / resolved / dismissed) ---
  const reportTargets = publishedContent.slice(0, 3);
  if (reportTargets[0]) {
    const report = await reportsRepo.insert({
      reporterId: accounts.student.userId,
      targetType: 'content',
      targetId: reportTargets[0].id,
      reason: 'Noto‘g‘ri ma’lumot',
      details: 'Ushbu maqolada bir nechta faktik xato bor deb o‘ylayman.',
    });
    // Left `open` — the live queue needs at least one row to show.
    await writeAudit(client, {
      actorId: accounts.student.userId,
      action: 'content.reported',
      targetType: 'content',
      targetId: report.targetId,
    });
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
      action: 'report.resolved',
      targetType: 'content',
      targetId: report.targetId,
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
}
