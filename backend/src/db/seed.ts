import { sql } from 'drizzle-orm';

import { loadInfraEnvFiles } from '../config/infra-env';
import { closeDbClient, createDbClient } from './client';

async function main(): Promise<void> {
  loadInfraEnvFiles();

  const url = process.env['DATABASE_URL'];
  if (!url) {
    throw new Error('DATABASE_URL is required to run seeds');
  }

  const client = createDbClient(url);

  try {
    await client.db.execute(sql`SELECT 1`);
    // Domain tables and demo data ship in later roadmap tasks.
  } finally {
    await closeDbClient(client);
  }
}

main().catch((error: unknown) => {
  console.error(error);
  process.exit(1);
});
