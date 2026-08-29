import { eq } from 'drizzle-orm';

import type { DbClient } from './client';
import { certificate_templates } from './schema/certificates.schema';
import {
  DEFAULT_SYSTEM_CERTIFICATE_LAYOUT,
  certificateLayoutSchema,
} from '../certificates/render/certificate-layout.schema';

/**
 * The system default `certificate_templates` row's REAL layout (Phase 6 T8 —
 * `docs/06-ROADMAP.md`, `docs/04-DATA-MODEL.md` § 8). `is_system = true`, `owner_id =
 * NULL`, layout = `DEFAULT_SYSTEM_CERTIFICATE_LAYOUT` (a clean, programmatically-drawn
 * design — no `background_media_id`, this task's own design note).
 *
 * **Not a fresh insert on a clean checkout — an UPGRADE of the Phase 4 stub.**
 * `seed-assessment.ts#ensureSystemCertificateTemplate` already seeds ONE `is_system` row
 * (fixed id `SEED_SYSTEM_CERTIFICATE_TEMPLATE_ID`) with a placeholder `layout` —
 * `{ version: 1, fields: [] }` — that predates this schema entirely and cannot be parsed
 * by `certificateLayoutSchema` (`fields` must be an object of six named fields, not an
 * array). That row is exactly the "beyond the Phase 4 stub" gap
 * `docs/06-ROADMAP.md`'s "`certificate_templates` — PDF layout and admin" line names, and
 * `CertificateRenderService` would throw on it (an unrenderable system default is worse
 * than a missing one). So this function does NOT "insert if none exists" — `seed-
 * assessment.ts` already guarantees one exists. It SELECTS the existing `is_system` row
 * and, only when its stored `layout` FAILS `certificateLayoutSchema` validation, UPDATEs
 * that SAME row's `layout` in place — same `id`, same `name`, same `is_system`. A layout
 * that already validates (this function's own default, or a real admin customisation once
 * the later admin UI ships) is left completely untouched, the same "do not silently
 * revert a deliberate edit on re-seed" reasoning `seedBadges` documents for itself.
 *
 * If no `is_system` row exists at all (a database that skipped `seed-assessment.ts` for
 * some reason, or a future world where that stub is removed), this function falls back to
 * inserting one — `certificate_templates` carries no `UNIQUE` on `is_system`, so this
 * fallback path only ever runs the ONE time no such row exists yet; every later run finds
 * the row this call just created and takes the "already valid, leave it" branch instead.
 * `CertificatesRepository.findSystemDefaultTemplateId`'s own `ORDER BY created_at, id`
 * tie-break exists for exactly the "more than one such row" case this function's own
 * SELECT-first design is built to avoid — running `db:seed` any number of times leaves
 * exactly one `is_system` row, never a second one.
 */
export async function seedCertificateTemplate(client: DbClient): Promise<void> {
  const [existing] = await client.db
    .select({ id: certificate_templates.id, layout: certificate_templates.layout })
    .from(certificate_templates)
    .where(eq(certificate_templates.isSystem, true))
    .limit(1);

  if (existing === undefined) {
    await client.db.insert(certificate_templates).values({
      name: 'KnowHub Default Certificate',
      ownerId: null,
      backgroundMediaId: null,
      layout: DEFAULT_SYSTEM_CERTIFICATE_LAYOUT,
      isSystem: true,
    });
    return;
  }

  const parsed = certificateLayoutSchema.safeParse(existing.layout);
  if (parsed.success) {
    return;
  }

  await client.db
    .update(certificate_templates)
    .set({ layout: DEFAULT_SYSTEM_CERTIFICATE_LAYOUT })
    .where(eq(certificate_templates.id, existing.id));
}
