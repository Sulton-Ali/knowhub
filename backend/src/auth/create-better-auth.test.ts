import { describe, expect, it } from 'vitest';

import type { Db } from '../db/client';
import { createBetterAuthOptions } from './create-better-auth';

describe('createBetterAuthOptions', () => {
  it('configures uuid database id generation', () => {
    const options = createBetterAuthOptions({} as Db, {
      betterAuthSecret: 'test-secret-at-least-thirty-two-chars',
      betterAuthUrl: 'http://localhost:3000',
    });

    expect(options.advanced?.database?.generateId).toBe('uuid');
  });
});
