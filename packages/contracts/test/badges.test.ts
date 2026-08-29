import { describe, expect, it } from 'vitest';

import { awardBadgeRequestSchema, awardBadgeResponseSchema } from '../src/index.js';

const userId = 'usr_01927e1a0000700080000000001a';
const teacherId = 'usr_01927e1a0000700080000000001b';
const badgeId = '01927e1a-0000-7000-8000-000000000022';

describe('awardBadgeRequestSchema', () => {
  it('parses a body with just userId', () => {
    const parsed = awardBadgeRequestSchema.safeParse({ userId });
    expect(parsed.success).toBe(true);
  });

  it('parses a body with an optional reason', () => {
    const parsed = awardBadgeRequestSchema.safeParse({
      userId,
      reason: 'Outstanding contribution to the study group',
    });
    expect(parsed.success).toBe(true);
  });

  it('rejects an unknown field — strict, not a client-supplied badge id or awardedBy', () => {
    const parsed = awardBadgeRequestSchema.safeParse({ userId, awardedBy: teacherId });
    expect(parsed.success).toBe(false);
  });
});

describe('awardBadgeResponseSchema', () => {
  const validResponse = {
    id: badgeId,
    userId,
    slug: 'teachers-choice',
    kind: 'manual' as const,
    iconMediaId: null,
    pointsReward: 25,
    locale: 'en' as const,
    translationFallback: false,
    name: "Teacher's Choice",
    description: 'Awarded by hand for an outstanding contribution.',
    awardedAt: '2026-08-29T10:00:00Z',
    reason: 'well done',
    awardedBy: teacherId,
  };

  it('parses a manual-award response carrying both the recipient and the awarding teacher', () => {
    const parsed = awardBadgeResponseSchema.safeParse(validResponse);
    expect(parsed.success).toBe(true);
  });

  // The `@Audited` interceptor writes this whole response into `audit_log.after`
  // (docs/05-API.md § Scoring and gamification). Without `userId` on the response, the
  // audit row cannot name the recipient without a join back to `user_badges` — this pins
  // that the field survives parsing, since that is what makes the recipient recoverable
  // from the `audit_log` row alone.
  it('rejects a response missing userId — the recipient must be recoverable from the response alone', () => {
    const withoutUserId: Record<string, unknown> = { ...validResponse };
    delete withoutUserId['userId'];
    const parsed = awardBadgeResponseSchema.safeParse(withoutUserId);
    expect(parsed.success).toBe(false);
  });
});
