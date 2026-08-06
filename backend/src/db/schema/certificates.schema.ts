import { boolean, jsonb, pgTable, text, timestamp, uuid } from 'drizzle-orm/pg-core';

import { auth_user } from './auth.schema';
import { media_assets } from './media.schema';

/** See docs/04-DATA-MODEL.md § 8 — certificate_templates (certificates table is a later phase). */
export const certificate_templates = pgTable('certificate_templates', {
  id: uuid('id').primaryKey().defaultRandom(),
  ownerId: text('owner_id').references(() => auth_user.id, { onDelete: 'set null' }),
  name: text('name').notNull(),
  backgroundMediaId: uuid('background_media_id').references(() => media_assets.id),
  layout: jsonb('layout').notNull(),
  isSystem: boolean('is_system').notNull().default(false),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
});
