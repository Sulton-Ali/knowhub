import { defineConfig } from 'vitest/config';

export default defineConfig({
  test: {
    environment: 'node',
    include: ['src/**/*.test.ts', 'test/**/*.test.ts'],
    // Integration suites mutate shared `process.env` (Testcontainers URLs).
    fileParallelism: false,
  },
});
