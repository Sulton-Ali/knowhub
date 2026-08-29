import {
  boolean,
  customType,
  integer,
  jsonb,
  numeric,
  pgTable,
  text,
  timestamp,
  unique,
  uuid,
} from 'drizzle-orm/pg-core';

import { auth_user } from './auth.schema';
import { test_attempts } from './attempts.schema';
import { tests } from './assessment.schema';
import { media_assets } from './media.schema';

/**
 * `citext` (case-insensitive text) — the `citext` extension is enabled by
 * `infra/postgres/init.sql`, ahead of any Drizzle migration (see docs/04-DATA-MODEL.md §
 * Required extensions). Drizzle's pg-core has no built-in `citext` column, so this wraps
 * it with `customType` the way the Drizzle docs recommend for a Postgres type they don't
 * ship. Used only by `certificates.code`.
 */
const citext = customType<{ data: string }>({
  dataType() {
    return 'citext';
  },
});

/** See docs/04-DATA-MODEL.md § 8 — certificate_templates. */
export const certificate_templates = pgTable('certificate_templates', {
  id: uuid('id').primaryKey().defaultRandom(),
  ownerId: text('owner_id').references(() => auth_user.id, { onDelete: 'set null' }),
  name: text('name').notNull(),
  backgroundMediaId: uuid('background_media_id').references(() => media_assets.id),
  layout: jsonb('layout').notNull(),
  isSystem: boolean('is_system').notNull().default(false),
  createdAt: timestamp('created_at', { withTimezone: true }).defaultNow().notNull(),
});

/**
 * The `*_snapshot` columns (`holderName`, `titleSnapshot`, `issuerName`) are intentional
 * denormalisation, not sloppiness: a certificate must render exactly what it said on the
 * day it was issued, even if the holder is later renamed or the teacher deletes their
 * account. Do not normalise them into joins.
 */
export const certificates = pgTable(
  'certificates',
  {
    id: uuid('id').primaryKey().defaultRandom(),
    code: citext('code').notNull().unique(), // 12-char Crockford base-32
    userId: text('user_id')
      .notNull()
      .references(() => auth_user.id, { onDelete: 'restrict' }),
    testId: uuid('test_id').references(() => tests.id, { onDelete: 'set null' }),
    attemptId: uuid('attempt_id').references(() => test_attempts.id, { onDelete: 'set null' }),
    issuedBy: text('issued_by')
      .notNull()
      .references(() => auth_user.id, { onDelete: 'restrict' }),
    templateId: uuid('template_id')
      .notNull()
      .references(() => certificate_templates.id, { onDelete: 'restrict' }),

    holderName: text('holder_name').notNull(), // snapshot: a later rename must not alter the PDF
    titleSnapshot: text('title_snapshot').notNull(),
    issuerName: text('issuer_name').notNull(),
    scorePercent: numeric('score_percent', { precision: 5, scale: 2 }),

    pdfMediaId: uuid('pdf_media_id').references(() => media_assets.id, { onDelete: 'set null' }),
    issuedAt: timestamp('issued_at', { withTimezone: true }).defaultNow().notNull(),
    expiresAt: timestamp('expires_at', { withTimezone: true }),
    revokedAt: timestamp('revoked_at', { withTimezone: true }),
    revocationReason: text('revocation_reason'),
    verificationCount: integer('verification_count').notNull().default(0),

    // Poison-row tracking for the `certificate.render` catch-up sweep (T8 fix-pass MAJOR
    // 2, `docs/04-DATA-MODEL.md` § 8): incremented once per FINAL job failure (BullMQ's
    // own `attempts: 5` exhausted, or one failed direct sweep attempt), never per retry —
    // see `certificate-render.processor.ts`/`certificate-render-sweep.service.ts`. Once
    // `render_failure_count` reaches `CERTIFICATE_RENDER_MAX_FAILURES`, the sweep excludes
    // the row from its candidates forever rather than re-selecting (and re-starving the
    // batch for) a certificate that can never render.
    renderFailureCount: integer('render_failure_count').notNull().default(0),
    lastRenderError: text('last_render_error'),
  },
  (table) => [unique().on(table.userId, table.testId, table.attemptId)],
);

/**
 * Durable poison-attempt tracking for the RECONCILIATION half of the catch-up sweep (T8
 * third fix-pass MAJOR B) — the same problem `certificates.render_failure_count` solves
 * for the render half, but reconciliation has no `certificates` row yet to hang a counter
 * off: it exists to FIND the attempt that still needs one, so a durable counter for it
 * needs a table of its own. Purely operational and rebuildable, never a source of truth:
 * a row disappears once its certificate is finally issued (deleted on success by
 * `CertificateRenderSweepService`) or the attempt itself is gone (`ON DELETE CASCADE`).
 * See `docs/04-DATA-MODEL.md` § 8's sweep paragraph.
 */
export const certificate_issuance_failures = pgTable('certificate_issuance_failures', {
  attemptId: uuid('attempt_id')
    .primaryKey()
    .references(() => test_attempts.id, { onDelete: 'cascade' }),
  failureCount: integer('failure_count').notNull().default(0),
  lastError: text('last_error'),
  updatedAt: timestamp('updated_at', { withTimezone: true }).defaultNow().notNull(),
});
