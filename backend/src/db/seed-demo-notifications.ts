import { eq } from 'drizzle-orm';

import { NotificationsInboxRepository } from '../notifications/notifications-inbox.repository';
import type { DbClient } from './client';
import { notifications } from './schema/notifications.schema';
import type { DemoAccounts } from './seed-demo-accounts';
import type { DemoTests } from './seed-demo-tests';

type NotificationSpec = {
  type: string;
  payload: Record<string, unknown>;
  read: boolean;
};

/** `student@`'s inbox — a mix of read/unread, IDs/counts only in `payload`
 * (`docs/04-DATA-MODEL.md` § 9: "never sentences"). */
export async function seedDemoNotifications(
  client: DbClient,
  accounts: DemoAccounts,
  tests: DemoTests,
): Promise<void> {
  const repo = new NotificationsInboxRepository(client);

  const specs: NotificationSpec[] = [
    { type: 'attempt.graded', payload: { testId: tests.certTest.id, passed: false }, read: true },
    { type: 'attempt.graded', payload: { testId: tests.certTest.id, passed: true }, read: true },
    { type: 'certificate.issued', payload: { testId: tests.certTest.id }, read: false },
    { type: 'badge.awarded', payload: { badgeSlug: 'first-pass' }, read: false },
    { type: 'path.item_completed', payload: {}, read: true },
  ];

  for (const spec of specs) {
    const row = await repo.insert({
      userId: accounts.student.userId,
      type: spec.type,
      payload: spec.payload,
    });
    if (spec.read) {
      await client.db
        .update(notifications)
        .set({ readAt: new Date() })
        .where(eq(notifications.id, row.id));
    }
  }
}
