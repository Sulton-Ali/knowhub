import { describe, expect, it } from 'vitest';

import { targetTypeChipClass } from './target-type-chip.util';

describe('targetTypeChipClass', () => {
  it('pins each target type to its own tint — not just "some" tint', () => {
    // Exact substring checks per type, not just "renders a chip" — this is what catches
    // two types' tints being swapped with each other (e.g. `test` <-> `library_item`),
    // which a looser assertion (or none at all) lets through silently.
    expect(targetTypeChipClass('content')).toContain('bg-[var(--kh-color-accent-subtle)]');
    expect(targetTypeChipClass('content')).toContain('text-[var(--kh-color-accent-hover)]');
    expect(targetTypeChipClass('test')).toContain('bg-[#f0f9ff]');
    expect(targetTypeChipClass('test')).toContain('text-[#026aa2]');
    expect(targetTypeChipClass('library_item')).toContain('bg-[#f4f3ff]');
    expect(targetTypeChipClass('library_item')).toContain('text-[#5925dc]');
    expect(targetTypeChipClass('path')).toContain('bg-[#fdf2fa]');
    expect(targetTypeChipClass('path')).toContain('text-[#c11574]');
  });

  it('gives all four target types pairwise-distinct classes', () => {
    const classes = [
      targetTypeChipClass('content'),
      targetTypeChipClass('test'),
      targetTypeChipClass('library_item'),
      targetTypeChipClass('path'),
    ];

    expect(new Set(classes).size).toBe(classes.length);
  });

  it('always includes the shared chip base classes', () => {
    const cls = targetTypeChipClass('content');

    expect(cls).toContain('inline-flex');
    expect(cls).toContain('rounded-[var(--kh-radius-chip)]');
    expect(cls).toContain('text-[12px]');
  });
});
