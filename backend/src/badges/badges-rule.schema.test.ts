import { describe, expect, it } from 'vitest';

import { badgeRuleSchema } from './badges-rule.schema';

describe('badgeRuleSchema', () => {
  it.each([
    { type: 'tests_passed', count: 5 },
    { type: 'total_points', points: 1000 },
    { type: 'perfect_score' },
    {
      type: 'tests_passed_in_category',
      categoryId: '019299b0-0000-7000-8000-000000000001',
      count: 5,
    },
  ])('accepts the documented shape %#', (rule) => {
    expect(badgeRuleSchema.safeParse(rule).success).toBe(true);
  });

  it('rejects an unknown rule type', () => {
    expect(badgeRuleSchema.safeParse({ type: 'something_else', count: 1 }).success).toBe(false);
  });

  it('rejects null', () => {
    expect(badgeRuleSchema.safeParse(null).success).toBe(false);
  });

  it('rejects tests_passed with a non-positive count', () => {
    expect(badgeRuleSchema.safeParse({ type: 'tests_passed', count: 0 }).success).toBe(false);
  });

  it('rejects tests_passed_in_category with a non-uuid categoryId', () => {
    expect(
      badgeRuleSchema.safeParse({
        type: 'tests_passed_in_category',
        categoryId: 'not-a-uuid',
        count: 5,
      }).success,
    ).toBe(false);
  });
});
