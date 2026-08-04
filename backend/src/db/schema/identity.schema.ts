import { sql } from 'drizzle-orm';
import {
  bigserial,
  check,
  date,
  index,
  integer,
  jsonb,
  pgTable,
  primaryKey,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from 'drizzle-orm/pg-core';

import { auth_user } from './auth.schema';
import { accountStatusEnum, localeCodeEnum, userRoleEnum, verificationStatusEnum } from './enums';
import { media_assets } from './media.schema';

export const user_profiles = pgTable(
  'user_profiles',
  {
    userId: text('user_id')
      .primaryKey()
      .references(() => auth_user.id, { onDelete: 'cascade' }),
    firstName: text('first_name').notNull(),
    lastName: text('last_name').notNull(),
    dateOfBirth: date('date_of_birth'),
    avatarMediaId: uuid('avatar_media_id').references(() => media_assets.id, {
      onDelete: 'set null',
    }),
    bio: text('bio'),
    locale: localeCodeEnum('locale').notNull().default('uz'),
    timezone: text('timezone').notNull().default('Asia/Tashkent'),
    status: accountStatusEnum('status').notNull().default('active'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
    updatedAt: timestamp('updated_at', { withTimezone: true })
      .defaultNow()
      .$onUpdate(() => new Date())
      .notNull(),
  },
  (table) => [
    check('dob_is_past', sql`${table.dateOfBirth} IS NULL OR ${table.dateOfBirth} < CURRENT_DATE`),
  ],
);

export const user_roles = pgTable(
  'user_roles',
  {
    userId: text('user_id')
      .notNull()
      .references(() => auth_user.id, { onDelete: 'cascade' }),
    role: userRoleEnum('role').notNull(),
    grantedBy: text('granted_by').references(() => auth_user.id),
    grantedAt: timestamp('granted_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [primaryKey({ columns: [table.userId, table.role] })],
);

export const teacher_profiles = pgTable('teacher_profiles', {
  userId: text('user_id')
    .primaryKey()
    .references(() => auth_user.id, { onDelete: 'cascade' }),
  headline: text('headline'),
  credentials: text('credentials'),
  organisation: text('organisation'),
  websiteUrl: text('website_url'),
  socials: jsonb('socials')
    .notNull()
    .default(sql`'{}'::jsonb`),
  status: verificationStatusEnum('status').notNull().default('none'),
  verifiedAt: timestamp('verified_at', { withTimezone: true }),
  verifiedBy: text('verified_by').references(() => auth_user.id),
  followerCount: integer('follower_count').notNull().default(0),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  updatedAt: timestamp('updated_at', { withTimezone: true })
    .defaultNow()
    .$onUpdate(() => new Date())
    .notNull(),
});

export const teacher_applications = pgTable(
  'teacher_applications',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    userId: text('user_id')
      .notNull()
      .references(() => auth_user.id, { onDelete: 'cascade' }),
    motivation: text('motivation').notNull(),
    credentials: text('credentials').notNull(),
    subjectIds: uuid('subject_ids')
      .array()
      .notNull()
      .default(sql`'{}'::uuid[]`),
    status: verificationStatusEnum('status').notNull().default('pending'),
    reviewedBy: text('reviewed_by').references(() => auth_user.id),
    reviewedAt: timestamp('reviewed_at', { withTimezone: true }),
    reason: text('reason'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    uniqueIndex('one_pending_application')
      .on(table.userId)
      .where(sql`${table.status} = 'pending'`),
  ],
);

export const audit_log = pgTable(
  'audit_log',
  {
    id: bigserial('id', { mode: 'number' }).primaryKey(),
    actorId: text('actor_id').references(() => auth_user.id, { onDelete: 'set null' }),
    action: text('action').notNull(),
    targetType: text('target_type').notNull(),
    targetId: uuid('target_id'),
    before: jsonb('before'),
    after: jsonb('after'),
    ipHash: text('ip_hash'),
    createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
  },
  (table) => [
    index('audit_log_target').on(table.targetType, table.targetId, table.createdAt.desc()),
    index('audit_log_actor').on(table.actorId, table.createdAt.desc()),
  ],
);
