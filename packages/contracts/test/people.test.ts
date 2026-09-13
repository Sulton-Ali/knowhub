import { describe, expect, it } from 'vitest';

import { personSummarySchema } from '../src/people.js';

describe('personSummarySchema', () => {
  it('parses an id/displayName pair', () => {
    const parsed = personSummarySchema.safeParse({
      id: 'usr_01927e1a0000700080000000001a',
      displayName: 'Aziza Karimova',
    });
    expect(parsed.success).toBe(true);
  });

  it('rejects a missing displayName', () => {
    const parsed = personSummarySchema.safeParse({ id: 'usr_01927e1a0000700080000000001a' });
    expect(parsed.success).toBe(false);
  });

  it('rejects a missing id', () => {
    const parsed = personSummarySchema.safeParse({ displayName: 'Aziza Karimova' });
    expect(parsed.success).toBe(false);
  });

  it('rejects an empty displayName — guaranteed non-empty is a contract-level invariant, not just a server-side convention', () => {
    const parsed = personSummarySchema.safeParse({
      id: 'usr_01927e1a0000700080000000001a',
      displayName: '',
    });
    expect(parsed.success).toBe(false);
  });

  it('carries no email field — moderator-scoped surfaces do not get auth_user.email exposure', () => {
    const parsed = personSummarySchema.safeParse({
      id: 'usr_01927e1a0000700080000000001a',
      displayName: 'Aziza Karimova',
      email: 'aziza@example.com',
    });
    expect(parsed.success).toBe(true);
    expect(parsed.data).not.toHaveProperty('email');
  });
});
