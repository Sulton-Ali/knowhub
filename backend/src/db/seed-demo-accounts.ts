import { eq } from 'drizzle-orm';

import type { LocaleCode, UserRole } from '@knowhub/contracts';

import { createBetterAuth, type BetterAuthEnv } from '../auth/create-better-auth';
import type { DbClient } from './client';
import { auth_user } from './schema/auth.schema';
import { teacher_profiles, user_profiles, user_roles } from './schema/identity.schema';

/**
 * The password every demo account shares — stated once, here and in `docs/07-DEVOPS.md`.
 * Never hashed by hand (AGENTS.md hard rule #1's sibling for `auth_*`): every account
 * below is created through `auth.api.signUpEmail`, the same better-auth server API the
 * real signup endpoint calls, so the stored hash is produced by better-auth itself.
 */
export const DEMO_PASSWORD = 'Knowhub-Test-2026!';

export type AccountSpec = {
  email: string;
  firstName: string;
  lastName: string;
  bio: string;
  locale: LocaleCode;
  /** `false` only for `unverified@knowhub.local` — every other demo account is verified. */
  verified: boolean;
  /** Roles granted in addition to whatever this account already holds. `'student'` is
   * listed explicitly for every account — the real signup hook grants it automatically,
   * but this script stubs that hook out (see `provisionOnSignup` below) so it does not
   * silently disappear from the demo data. */
  roles: UserRole[];
};

export type SeededAccount = { userId: string; email: string };

/**
 * `createBetterAuth`'s real options wired with no-op integrations: this script is a
 * plain Node entry point (`db:seed:demo`), not a NestJS application, so there is no
 * `EmailQueueBridge`/BullMQ/`AuditService` to inject the way `AppModule` does. Password
 * hashing and session/verification-token issuance all still run through the SAME
 * `better-auth` instance the real API uses — only the side effects (sending an email,
 * writing `user_profiles`/`user_roles` via the production provisioning service) are
 * replaced, because this file does those writes itself, directly, with the specific
 * roles/bios the demo data needs (`ensureVerifiedTeacher` in `seed-assessment.ts` already
 * sets the precedent of a seed script writing `user_profiles`/`user_roles` directly rather
 * than going through `UsersSignupProvisioningService`).
 *
 * The verification email's URL is captured here (not sent anywhere) so a "verified"
 * account can be verified the real way — `auth.api.verifyEmail` — rather than by writing
 * `auth_user.email_verified` directly, which would bypass better-auth's own flow for a
 * column this file must never hand-edit (AGENTS.md hard rule #1).
 */
function buildAuth(client: DbClient) {
  let lastVerifyUrl: string | undefined;

  const env: BetterAuthEnv = {
    betterAuthSecret: process.env['BETTER_AUTH_SECRET'] ?? 'replace-me-with-32-bytes-of-base64',
    betterAuthUrl: process.env['BETTER_AUTH_URL'] ?? 'http://localhost:3000',
    nodeEnv: 'development',
    accessTokenTtl: process.env['ACCESS_TOKEN_TTL'] ?? '15m',
    refreshTokenTtl: process.env['REFRESH_TOKEN_TTL'] ?? '30d',
    corsOrigins: (process.env['CORS_ORIGINS'] ?? 'http://localhost:4200').split(','),
    mobileTrustedOrigins: (process.env['MOBILE_TRUSTED_ORIGINS'] ?? 'knowhub://,exp://').split(','),
  };

  const auth = createBetterAuth(client.db, env, {
    emailQueue: {
      enqueueVerificationEmail: async (input) => {
        lastVerifyUrl = input.url;
      },
      enqueuePasswordResetEmail: async () => {
        // Never exercised by this seed — no account here ever resets its password.
      },
    },
    signupProvisioning: {
      // No-op: `seedDemoAccounts` below writes `user_profiles`/`user_roles` itself, with
      // the specific bio/locale/roles the demo data calls for.
      provisionOnSignup: async () => {},
    },
  });

  return {
    auth,
    takeLastVerifyUrl: (): string | undefined => {
      const url = lastVerifyUrl;
      lastVerifyUrl = undefined;
      return url;
    },
  };
}

function extractTokenFromVerifyUrl(verifyUrl: string): string {
  const token = new URL(verifyUrl).searchParams.get('token');
  if (!token) {
    throw new Error(`seedDemoAccounts: verify URL missing token query param (${verifyUrl})`);
  }
  return token;
}

async function findExistingUserId(client: DbClient, email: string): Promise<string | undefined> {
  const [row] = await client.db
    .select({ id: auth_user.id })
    .from(auth_user)
    .where(eq(auth_user.email, email))
    .limit(1);
  return row?.id;
}

/**
 * Creates one demo account end to end: better-auth signup (real password hash), optional
 * real email verification, `user_profiles` row, and every role in `spec.roles`.
 * `grantedBy` mirrors the real provisioning service's own convention
 * (`UsersSignupProvisioningService#provisionOnSignup`: `actorId: input.userId`) for the
 * baseline `student` role — a user grants their own starting role at signup — and is
 * `grantedBy` for any elevated role, standing in for "an admin ran this during setup".
 */
async function ensureAccount(
  client: DbClient,
  authHandle: ReturnType<typeof buildAuth>,
  spec: AccountSpec,
  grantedByForElevatedRoles: string | undefined,
): Promise<SeededAccount> {
  const existingId = await findExistingUserId(client, spec.email);
  if (existingId !== undefined) {
    return { userId: existingId, email: spec.email };
  }

  // `firstName`/`lastName` are deliberately NOT in this body: better-auth's own signup
  // hook (`create-better-auth.ts`'s `databaseHooks.user.create.after`) is the only thing
  // that would ever read them, and this seed stubs that hook to a no-op below — passing
  // them here would be dead input. `user_profiles` gets the real names directly.
  const signUp = await authHandle.auth.api.signUpEmail({
    body: {
      name: `${spec.firstName} ${spec.lastName}`,
      email: spec.email,
      password: DEMO_PASSWORD,
    },
    headers: new Headers(),
  });
  const userId = signUp.user.id;

  if (spec.verified) {
    const verifyUrl = authHandle.takeLastVerifyUrl();
    if (!verifyUrl) {
      throw new Error(`seedDemoAccounts: no verification email captured for ${spec.email}`);
    }
    await authHandle.auth.api.verifyEmail({
      query: { token: extractTokenFromVerifyUrl(verifyUrl) },
      headers: new Headers(),
    });
  }

  await client.db.insert(user_profiles).values({
    userId,
    firstName: spec.firstName,
    lastName: spec.lastName,
    bio: spec.bio,
    locale: spec.locale,
  });

  for (const role of spec.roles) {
    const grantedBy = role === 'student' ? userId : (grantedByForElevatedRoles ?? userId);
    await client.db.insert(user_roles).values({ userId, role, grantedBy }).onConflictDoNothing();
  }

  return { userId, email: spec.email };
}

export type DemoAccounts = {
  superadmin: SeededAccount;
  moderator: SeededAccount;
  teacher: SeededAccount;
  teacher2: SeededAccount;
  applicant: SeededAccount;
  rejected: SeededAccount;
  student: SeededAccount;
  student2: SeededAccount;
  unverified: SeededAccount;
};

const TEACHER_BIO_UZ =
  "10 yildan ortiq tajribaga ega o'qituvchi. Matematika va fizika bo'yicha darsliklar tayyorlaydi.";
const TEACHER2_BIO_RU =
  'Преподаватель литературы и родного языка, автор учебных материалов для старших классов.';

/**
 * The nine named accounts (owner request, 2026-09-13) plus role wiring. `superadmin` is
 * created first so its id is available as `grantedByForElevatedRoles` for every other
 * account's non-`student` roles.
 */
export async function seedDemoAccounts(client: DbClient): Promise<DemoAccounts> {
  const authHandle = buildAuth(client);

  const superadmin = await ensureAccount(
    client,
    authHandle,
    {
      email: 'superadmin@knowhub.local',
      firstName: 'Aziz',
      lastName: 'Karimov',
      bio: 'KnowHub platformasi administratori.',
      locale: 'uz',
      verified: true,
      roles: ['student', 'super_admin'],
    },
    undefined,
  );

  const moderator = await ensureAccount(
    client,
    authHandle,
    {
      email: 'moderator@knowhub.local',
      firstName: 'Dilnoza',
      lastName: 'Yusupova',
      bio: "Kontent va o'qituvchi arizalarini moderatsiya qiluvchi jamoa a'zosi.",
      locale: 'uz',
      verified: true,
      roles: ['student', 'moderator'],
    },
    superadmin.userId,
  );

  const teacher = await ensureAccount(
    client,
    authHandle,
    {
      email: 'teacher@knowhub.local',
      firstName: 'Farrux',
      lastName: 'Toshkentov',
      bio: TEACHER_BIO_UZ,
      locale: 'uz',
      verified: true,
      roles: ['student', 'teacher'],
    },
    superadmin.userId,
  );

  const teacher2 = await ensureAccount(
    client,
    authHandle,
    {
      email: 'teacher2@knowhub.local',
      firstName: 'Malika',
      lastName: 'Rashidova',
      bio: TEACHER2_BIO_RU,
      locale: 'ru',
      verified: true,
      roles: ['student', 'teacher'],
    },
    superadmin.userId,
  );

  const applicant = await ensureAccount(
    client,
    authHandle,
    {
      email: 'applicant@knowhub.local',
      firstName: 'Javlon',
      lastName: 'Erkinov',
      bio: "Kimyo fanidan dars berishga tayyor, o'qituvchi maqomini kutmoqda.",
      locale: 'uz',
      verified: true,
      roles: ['student'],
    },
    superadmin.userId,
  );

  const rejected = await ensureAccount(
    client,
    authHandle,
    {
      email: 'rejected@knowhub.local',
      firstName: 'Shahzod',
      lastName: 'Normatov',
      bio: "O'qituvchi arizasi rad etilgan foydalanuvchi.",
      locale: 'uz',
      verified: true,
      roles: ['student'],
    },
    superadmin.userId,
  );

  const student = await ensureAccount(
    client,
    authHandle,
    {
      email: 'student@knowhub.local',
      firstName: 'Sardor',
      lastName: 'Aliyev',
      bio: "Faol talaba: testlar, ballar va sertifikatlar to'plagan.",
      locale: 'uz',
      verified: true,
      roles: ['student'],
    },
    superadmin.userId,
  );

  const student2 = await ensureAccount(
    client,
    authHandle,
    {
      email: 'student2@knowhub.local',
      firstName: 'Nilufar',
      lastName: 'Xasanova',
      bio: 'Endigina ro’yxatdan o’tgan, hali faolligi yo’q talaba.',
      locale: 'uz',
      verified: true,
      roles: ['student'],
    },
    superadmin.userId,
  );

  const unverified = await ensureAccount(
    client,
    authHandle,
    {
      email: 'unverified@knowhub.local',
      firstName: 'Otabek',
      lastName: 'Yoldashev',
      bio: 'Elektron pochtasini hali tasdiqlamagan foydalanuvchi.',
      locale: 'uz',
      verified: false,
      roles: ['student'],
    },
    superadmin.userId,
  );

  return {
    superadmin,
    moderator,
    teacher,
    teacher2,
    applicant,
    rejected,
    student,
    student2,
    unverified,
  };
}

/**
 * Four extra plain students so `leaderboard_entries` (materialised from `point_events` —
 * `docs/04-DATA-MODEL.md` § 8) has more than the named accounts to rank once the hourly
 * `scoring.materialise` job runs. Insert-only into `auth_user`, the same pattern
 * `seed-search-corpus.ts`/`seed-assessment.ts` already use for a seed identity that never
 * needs to log in — no `auth_account` row, no password, matching the brief's "generic
 * users, generic names" and "no login required" scope.
 */
const LEADERBOARD_FILLERS: ReadonlyArray<{ id: string; name: string; email: string }> = [
  {
    id: 'a0000000-0000-4000-8000-0000000000e1',
    name: 'Bekzod Qodirov',
    email: 'seed-demo-leaderboard-1@knowhub.local',
  },
  {
    id: 'a0000000-0000-4000-8000-0000000000e2',
    name: 'Zarina Yusupova',
    email: 'seed-demo-leaderboard-2@knowhub.local',
  },
  {
    id: 'a0000000-0000-4000-8000-0000000000e3',
    name: 'Jasur Nematov',
    email: 'seed-demo-leaderboard-3@knowhub.local',
  },
  {
    id: 'a0000000-0000-4000-8000-0000000000e4',
    name: 'Gulnora Saidova',
    email: 'seed-demo-leaderboard-4@knowhub.local',
  },
];

export async function seedDemoLeaderboardFillers(client: DbClient): Promise<string[]> {
  const ids: string[] = [];
  for (const filler of LEADERBOARD_FILLERS) {
    await client.db
      .insert(auth_user)
      .values({ id: filler.id, name: filler.name, email: filler.email, emailVerified: true })
      .onConflictDoNothing();
    const [first, ...rest] = filler.name.split(' ');
    await client.db
      .insert(user_profiles)
      .values({
        userId: filler.id,
        firstName: first ?? filler.name,
        lastName: rest.join(' ') || filler.name,
        locale: 'uz',
      })
      .onConflictDoNothing();
    await client.db
      .insert(user_roles)
      .values({ userId: filler.id, role: 'student', grantedBy: filler.id })
      .onConflictDoNothing();
    ids.push(filler.id);
  }
  return ids;
}

/** Marks `teacher`/`teacher2` as verified `teacher_profiles` rows — separate from the
 * `teacher_applications` history (`seed-demo-teacher-applications.ts`), same split
 * `seed-assessment.ts#ensureVerifiedTeacher` already draws. */
export async function ensureDemoTeacherProfiles(
  client: DbClient,
  accounts: DemoAccounts,
): Promise<void> {
  for (const account of [accounts.teacher, accounts.teacher2]) {
    await client.db
      .insert(teacher_profiles)
      .values({
        userId: account.userId,
        status: 'verified',
        verifiedAt: new Date(),
        verifiedBy: accounts.superadmin.userId,
      })
      .onConflictDoUpdate({
        target: teacher_profiles.userId,
        set: { status: 'verified' },
      });
  }
}
