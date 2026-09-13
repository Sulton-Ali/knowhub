import type { DbClient } from './client';
import type { DemoAccounts } from './seed-demo-accounts';
import { teacher_applications } from './schema/identity.schema';

/**
 * `teacher_applications` history for every relevant demo account
 * (`docs/04-DATA-MODEL.md` § 1). `teacher`/`teacher2` already hold `teacher_profiles.status
 * = 'verified'` (`seed-demo-accounts.ts#ensureDemoTeacherProfiles`) — these rows are the
 * paper trail that got them there, inserted directly (not through
 * `TeacherApplicationsService#decide`, which this standalone script does not construct)
 * but with the same terminal shape: `status = 'verified'`, `reviewed_by`/`reviewed_at`
 * set. `applicant`/`rejected` are left `pending`/`rejected` respectively — the live queue
 * and its history both need at least one row.
 */
/** Application ids, returned so `seed-demo-notifications.ts` can build the exact
 * `{ applicationId }` payload `TeacherApplicationsService#notifyApplicant` sends for
 * real, without re-deriving these rows. */
export type DemoTeacherApplications = {
  teacherApplicationId: string;
  teacher2ApplicationId: string;
  applicantApplicationId: string;
  rejectedApplicationId: string;
};

export async function seedDemoTeacherApplications(
  client: DbClient,
  accounts: DemoAccounts,
): Promise<DemoTeacherApplications> {
  const now = new Date();

  const [teacherApplication] = await client.db
    .insert(teacher_applications)
    .values({
      userId: accounts.teacher.userId,
      motivation:
        "10 yildan ortiq maktabda matematika va fizika o'qitganman, bilimlarimni KnowHub orqali ko'proq talabalarga yetkazmoqchiman.",
      credentials: 'Toshkent davlat pedagogika universiteti, matematika o‘qituvchisi diplomi.',
      subjectIds: [],
      status: 'verified',
      reviewedBy: accounts.superadmin.userId,
      reviewedAt: now,
    })
    .returning({ id: teacher_applications.id });

  const [teacher2Application] = await client.db
    .insert(teacher_applications)
    .values({
      userId: accounts.teacher2.userId,
      motivation: 'Adabiyot va ona tili darslarini onlayn formatda ham davom ettirishni xohlayman.',
      credentials: 'Nizomiy nomidagi TDPU, filologiya fakulteti bitiruvchisi.',
      subjectIds: [],
      status: 'verified',
      reviewedBy: accounts.superadmin.userId,
      reviewedAt: now,
    })
    .returning({ id: teacher_applications.id });

  const [applicantApplication] = await client.db
    .insert(teacher_applications)
    .values({
      userId: accounts.applicant.userId,
      motivation:
        'Kimyo fanidan qo‘shimcha darslar berishni xohlayman, maktabda 3 yillik tajribam bor.',
      credentials: 'Milliy universitet, kimyo yo‘nalishi, 3-kurs.',
      subjectIds: [],
      status: 'pending',
    })
    .returning({ id: teacher_applications.id });

  const [rejectedApplication] = await client.db
    .insert(teacher_applications)
    .values({
      userId: accounts.rejected.userId,
      motivation: 'Tarix fanidan darslar tayyorlamoqchiman.',
      credentials: 'Diplom nusxasi ilova qilinmagan.',
      subjectIds: [],
      status: 'rejected',
      reviewedBy: accounts.moderator.userId,
      reviewedAt: now,
      reason: 'Malakani tasdiqlovchi hujjat (diplom yoki sertifikat) ilova qilinmagan.',
    })
    .returning({ id: teacher_applications.id });

  if (
    !teacherApplication ||
    !teacher2Application ||
    !applicantApplication ||
    !rejectedApplication
  ) {
    throw new Error('seedDemoTeacherApplications: an insert returned no row');
  }

  return {
    teacherApplicationId: teacherApplication.id,
    teacher2ApplicationId: teacher2Application.id,
    applicantApplicationId: applicantApplication.id,
    rejectedApplicationId: rejectedApplication.id,
  };
}
