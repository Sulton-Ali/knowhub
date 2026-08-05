import { describe, expect, it } from 'vitest';

const pinnedPackages = [
  'bullmq',
  'ioredis',
  '@nestjs/bullmq',
  '@nestjs/throttler',
  'minio',
  'nodemailer',
  'react',
  'react-dom',
  '@react-email/components',
  '@react-email/render',
  'react-email',
  'resend',
  'testcontainers',
  'sharp',
  'blurhash',
] as const;

describe('pinned backend dependencies resolve', () => {
  for (const name of pinnedPackages) {
    it(`resolves ${name}`, async () => {
      const mod = await import(name);
      expect(mod).toBeDefined();
    });
  }
});
