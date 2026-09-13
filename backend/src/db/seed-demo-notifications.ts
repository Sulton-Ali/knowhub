import { eq } from 'drizzle-orm';

import { NotificationsInboxRepository } from '../notifications/notifications-inbox.repository';
import { NotificationsProducer } from '../notifications/notifications-producer.service';
import type { DbClient } from './client';
import { notifications } from './schema/notifications.schema';
import type { DemoAccounts } from './seed-demo-accounts';
import type { DemoModerationResult } from './seed-demo-moderation';
import type { DemoTeacherApplications } from './seed-demo-teacher-applications';

/**
 * `packages/contracts/src/notifications.ts` allows exactly five `type`s:
 * `content.approved`/`content.rejected`/`content.changes_requested` (payload
 * `{ targetType, targetId }`, sent to the content's AUTHOR —
 * `ModerationService#decide`) and `application.approved`/`application.rejected`
 * (payload `{ applicationId }`, sent to the APPLICANT —
 * `TeacherApplicationsService#notifyApplicant`). None of the five ever reaches
 * `student@` — a plain student authors no content and files no teacher application — so
 * this seed's inbox coverage lives on `teacher@`/`teacher2@`/`rejected@` instead
 * (documented in `docs/07-DEVOPS.md`'s demo-data table). Built through
 * `NotificationsProducer.create` — the only writer of `notifications` rows
 * (`notifications-producer.service.ts`'s own header) — so a typo'd `type` is a compiler
 * error, not a row `GET /me/notifications` 500s on later.
 *
 * The LAST call in this function is the whole demo seed's completion sentinel
 * (`seed-demo.ts#demoAlreadySeeded`) — it must stay last if this file is ever reordered.
 */
export async function seedDemoNotifications(
  client: DbClient,
  accounts: DemoAccounts,
  moderation: DemoModerationResult,
  applications: DemoTeacherApplications,
): Promise<void> {
  const producer = new NotificationsProducer(new NotificationsInboxRepository(client));

  async function createAndMark(
    input: Parameters<NotificationsProducer['create']>[0],
    read: boolean,
  ): Promise<void> {
    const row = await producer.create(input);
    if (read) {
      await client.db
        .update(notifications)
        .set({ readAt: new Date() })
        .where(eq(notifications.id, row.id));
    }
  }

  await createAndMark(
    {
      userId: accounts.teacher.userId,
      type: 'content.approved',
      payload: { targetType: 'content', targetId: moderation.teacherContentApprovedId },
    },
    true,
  );
  await createAndMark(
    {
      userId: accounts.teacher.userId,
      type: 'content.rejected',
      payload: { targetType: 'content', targetId: moderation.teacherContentRejectedId },
    },
    false,
  );
  await createAndMark(
    {
      userId: accounts.teacher.userId,
      type: 'content.changes_requested',
      payload: { targetType: 'content', targetId: moderation.teacherContentChangesRequestedId },
    },
    false,
  );
  await createAndMark(
    {
      userId: accounts.teacher.userId,
      type: 'application.approved',
      payload: { applicationId: applications.teacherApplicationId },
    },
    true,
  );
  await createAndMark(
    {
      userId: accounts.teacher2.userId,
      type: 'application.approved',
      payload: { applicationId: applications.teacher2ApplicationId },
    },
    true,
  );

  // Whole-seed completion sentinel — MUST be the last write `seedDemoDatabase` performs.
  // See `seed-demo.ts#demoAlreadySeeded`.
  await createAndMark(
    {
      userId: accounts.rejected.userId,
      type: 'application.rejected',
      payload: { applicationId: applications.rejectedApplicationId },
    },
    false,
  );
}
