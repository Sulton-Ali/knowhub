import { describe, expect, it } from 'vitest';

import {
  adminBadgesQuerySchema,
  adminBadgesResponseSchema,
  awardBadgeRequestSchema,
  awardBadgeResponseSchema,
  badgeDefinitionSchema,
  badgeRuleSchema,
  createBadgeRequestSchema,
  patchBadgeRequestSchema,
} from '../src/index.js';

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

describe('badgeRuleSchema', () => {
  it('parses all four MVP rule shapes', () => {
    const categoryId = '01927e1a-0000-7000-8000-000000000080';
    expect(badgeRuleSchema.safeParse({ type: 'tests_passed', count: 5 }).success).toBe(true);
    expect(badgeRuleSchema.safeParse({ type: 'total_points', points: 1000 }).success).toBe(true);
    expect(badgeRuleSchema.safeParse({ type: 'perfect_score' }).success).toBe(true);
    expect(
      badgeRuleSchema.safeParse({ type: 'tests_passed_in_category', categoryId, count: 5 }).success,
    ).toBe(true);
  });

  it('rejects an unrecognised rule type', () => {
    const parsed = badgeRuleSchema.safeParse({ type: 'streak_days', count: 7 });
    expect(parsed.success).toBe(false);
  });

  it('rejects tests_passed with a non-positive count', () => {
    const parsed = badgeRuleSchema.safeParse({ type: 'tests_passed', count: 0 });
    expect(parsed.success).toBe(false);
  });
});

describe('createBadgeRequestSchema', () => {
  const validCreate = {
    slug: 'perfectionist',
    kind: 'automatic' as const,
    translations: {
      en: { name: 'Perfectionist', description: 'Scored 100% on a test.' },
    },
  };

  it('parses a well-formed automatic badge with a rule', () => {
    const parsed = createBadgeRequestSchema.safeParse({
      ...validCreate,
      rule: { type: 'perfect_score' },
    });
    expect(parsed.success).toBe(true);
  });

  it('defaults pointsReward to 0 when omitted', () => {
    const parsed = createBadgeRequestSchema.parse(validCreate);
    expect(parsed.pointsReward).toBe(0);
  });

  // Phase 7 prerequisite recorded against this task: pointsReward nonneg validation
  // lives at the contract layer, not merely as a DB default.
  it('rejects a negative pointsReward', () => {
    const parsed = createBadgeRequestSchema.safeParse({ ...validCreate, pointsReward: -1 });
    expect(parsed.success).toBe(false);
  });

  it('rejects a non-integer pointsReward', () => {
    const parsed = createBadgeRequestSchema.safeParse({ ...validCreate, pointsReward: 2.5 });
    expect(parsed.success).toBe(false);
  });

  it('accepts rule: null — an automatic badge with no rule yet is insertable per the schema', () => {
    const parsed = createBadgeRequestSchema.safeParse({ ...validCreate, rule: null });
    expect(parsed.success).toBe(true);
  });

  it('rejects an empty slug', () => {
    const parsed = createBadgeRequestSchema.safeParse({ ...validCreate, slug: '' });
    expect(parsed.success).toBe(false);
  });
});

describe('patchBadgeRequestSchema', () => {
  it('parses an isActive-only deactivation patch', () => {
    const parsed = patchBadgeRequestSchema.safeParse({ isActive: false });
    expect(parsed.success).toBe(true);
  });

  it('rejects a negative pointsReward on patch too', () => {
    const parsed = patchBadgeRequestSchema.safeParse({ pointsReward: -5 });
    expect(parsed.success).toBe(false);
  });

  it('parses a partial single-locale translation update', () => {
    const parsed = patchBadgeRequestSchema.safeParse({
      translations: { ru: { name: 'Перфекционист', description: 'Набрал 100% на тесте.' } },
    });
    expect(parsed.success).toBe(true);
  });
});

describe('badgeDefinitionSchema', () => {
  it('parses a resolved-locale catalogue row', () => {
    const parsed = badgeDefinitionSchema.safeParse({
      id: '01927e1a-0000-7000-8000-000000000022',
      slug: 'perfectionist',
      kind: 'automatic',
      iconMediaId: null,
      rule: { type: 'perfect_score' },
      pointsReward: 25,
      isActive: true,
      locale: 'en',
      translationFallback: false,
      name: 'Perfectionist',
      description: 'Scored 100% on a test.',
    });
    expect(parsed.success).toBe(true);
  });
});

describe('adminBadgesQuerySchema', () => {
  it('accepts an empty query', () => {
    expect(adminBadgesQuerySchema.safeParse({}).success).toBe(true);
  });

  it('accepts a cursor + limit combination', () => {
    const parsed = adminBadgesQuerySchema.safeParse({ cursor: 'abc123', limit: 10 });
    expect(parsed.success).toBe(true);
  });
});

describe('adminBadgesResponseSchema', () => {
  const row = {
    id: '01927e1a-0000-7000-8000-000000000022',
    slug: 'perfectionist',
    kind: 'automatic' as const,
    iconMediaId: null,
    rule: { type: 'perfect_score' as const },
    pointsReward: 25,
    isActive: false,
    locale: 'en' as const,
    translationFallback: false,
    name: 'Perfectionist',
    description: 'Scored 100% on a test.',
  };

  // The whole point of this listing (owner ruling, 2026-08-30): a moderator managing the
  // catalogue must see an archived badge, not just active ones.
  it('parses a page that includes an inactive (isActive: false) badge', () => {
    const parsed = adminBadgesResponseSchema.safeParse({
      data: [row],
      meta: { hasMore: false },
    });
    expect(parsed.success).toBe(true);
  });

  it('parses an empty page with hasMore: false', () => {
    const parsed = adminBadgesResponseSchema.safeParse({ data: [], meta: { hasMore: false } });
    expect(parsed.success).toBe(true);
  });
});
