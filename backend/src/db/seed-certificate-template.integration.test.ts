import path from 'node:path';

import { eq } from 'drizzle-orm';
import { migrate } from 'drizzle-orm/node-postgres/migrator';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';

import { closeDbClient, createDbClient, type DbClient } from './client';
import { certificate_templates } from './schema/certificates.schema';
import { seedCertificateTemplate } from './seed-certificate-template';
import {
  isContainerRuntimeAvailable,
  startInfraTestContainers,
  type StartedInfraTestContainers,
} from '../testing/infra-containers';

const MIGRATIONS_FOLDER = path.join(__dirname, '../../drizzle');

/** The Phase 4 stub shape `seed-assessment.ts#MINIMAL_CERT_LAYOUT` seeds — predates
 * `certificateLayoutSchema` and fails it (`fields` must be an object, not an array). */
const PHASE_4_STUB_LAYOUT = { version: 1, fields: [] };

describe('seedCertificateTemplate (Testcontainers)', () => {
  let infra: StartedInfraTestContainers | undefined;
  let dockerAvailable = false;
  let client: DbClient | undefined;

  beforeAll(async () => {
    dockerAvailable = await isContainerRuntimeAvailable();
    if (!dockerAvailable) {
      return;
    }
    infra = await startInfraTestContainers();
    client = createDbClient(infra.env.DATABASE_URL);
    await migrate(client.db, { migrationsFolder: MIGRATIONS_FOLDER });
  }, 180_000);

  afterAll(async () => {
    if (client) {
      await closeDbClient(client);
    }
    await infra?.stop();
  });

  /** `certificate_templates` carries no `UNIQUE` on `is_system` (the whole reason this
   * seed function's own SELECT-first design exists) — each test below needs a clean
   * slate, or an earlier test's row would make a later test's "which row did the SELECT
   * pick" assertion flaky. No FK points at these test rows (no `certificates` rows exist
   * in this file at all), so a plain `DELETE` is safe. */
  beforeEach(async () => {
    if (!dockerAvailable || !client) {
      return;
    }
    await client.db.delete(certificate_templates);
  });

  it('inserts a fresh is_system row with the real layout when none exists yet', async (context) => {
    if (!dockerAvailable || !client) {
      context.skip();
      return;
    }

    await seedCertificateTemplate(client);
    await seedCertificateTemplate(client); // idempotent re-run

    const rows = await client.db
      .select()
      .from(certificate_templates)
      .where(eq(certificate_templates.isSystem, true));
    expect(rows).toHaveLength(1);
    expect(rows[0]?.ownerId).toBeNull();
    expect(rows[0]?.name).toBe('KnowHub Default Certificate');
    expect((rows[0]?.layout as Record<string, unknown>)?.['pageSize']).toBe('a4-landscape');
  });

  it('upgrades an existing Phase 4 stub layout in place — same row id, never a second row', async (context) => {
    if (!dockerAvailable || !client) {
      context.skip();
      return;
    }

    // Simulates `seed-assessment.ts#ensureSystemCertificateTemplate` having already run,
    // the realistic order (`seedAssessment` runs before `seedCertificateTemplate` in
    // `seed.ts#seedDatabase`) — a fresh DB always hits THIS path in practice, not the
    // "no row at all" path above.
    const [stub] = await client.db
      .insert(certificate_templates)
      .values({
        name: 'System default',
        ownerId: null,
        layout: PHASE_4_STUB_LAYOUT,
        isSystem: true,
      })
      .returning({ id: certificate_templates.id });

    await seedCertificateTemplate(client);

    const rows = await client.db
      .select()
      .from(certificate_templates)
      .where(eq(certificate_templates.isSystem, true));
    expect(
      rows,
      'still exactly one is_system row — the stub was UPDATED, not duplicated',
    ).toHaveLength(1);
    expect(rows[0]?.id).toBe(stub!.id);
    expect((rows[0]?.layout as Record<string, unknown>)?.['pageSize']).toBe('a4-landscape');
    expect((rows[0]?.layout as Record<string, unknown>)?.['fields']).not.toBeInstanceOf(Array);
  });

  it('re-seeding after the upgrade does not touch the now-valid layout again', async (context) => {
    if (!dockerAvailable || !client) {
      context.skip();
      return;
    }

    await seedCertificateTemplate(client);
    const [before] = await client.db
      .select()
      .from(certificate_templates)
      .where(eq(certificate_templates.isSystem, true));

    // An admin edits the layout directly, outside the seed script (simulating a future
    // admin UI customisation, once one ships) — must survive a re-seed.
    await client.db
      .update(certificate_templates)
      .set({
        layout: {
          ...(before!.layout as Record<string, unknown>),
          customised: true,
        },
      })
      .where(eq(certificate_templates.id, before!.id));

    await seedCertificateTemplate(client); // re-seed — must not revert the edit

    const [after] = await client.db
      .select()
      .from(certificate_templates)
      .where(eq(certificate_templates.isSystem, true));
    expect(after?.id).toBe(before?.id);
    expect((after?.layout as Record<string, unknown>)?.['customised']).toBe(true);
  });
});
