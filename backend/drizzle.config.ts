import { defineConfig } from 'drizzle-kit';

import { loadInfraEnvFiles } from './src/config/infra-env';

loadInfraEnvFiles();

export default defineConfig({
  dialect: 'postgresql',
  schema: './src/db/schema/index.ts',
  out: './drizzle',
  dbCredentials: {
    url: process.env['DATABASE_URL'] ?? 'postgresql://knowhub:knowhub@localhost:5432/knowhub',
  },
});
