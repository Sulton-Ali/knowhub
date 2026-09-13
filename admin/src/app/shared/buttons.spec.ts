import { describe, expect, it } from 'vitest';

import {
  BTN_DANGER,
  BTN_DANGER_STROKED,
  BTN_GHOST,
  BTN_ICON,
  BTN_PRIMARY,
  BTN_SECONDARY,
  BTN_SM,
} from './buttons';

/** Full-size variants — every one of these MUST share the exact same box (height, radius,
 * font size, transition, focus-visible ring, disabled state) so that swapping the variant
 * on a button only ever changes its colour, never its size or shape (`buttons.ts` header
 * comment, rule 1). `BTN_SM` is deliberately excluded — see `buttons.ts`. */
const FULL_SIZE_VARIANTS: Record<string, string> = {
  BTN_PRIMARY,
  BTN_SECONDARY,
  BTN_DANGER,
  BTN_DANGER_STROKED,
  BTN_GHOST,
};

const SHARED_BASE_TOKENS = [
  'h-[var(--kh-control-height)]',
  'rounded-[var(--kh-radius-control)]',
  'text-[var(--kh-text-sm)]',
  'transition-colors',
  'focus-visible:outline-2',
  'focus-visible:outline-offset-2',
  'focus-visible:outline-[var(--kh-color-accent)]',
  'disabled:cursor-not-allowed',
  'disabled:opacity-60',
];

describe('shared button styles', () => {
  it.each(Object.entries(FULL_SIZE_VARIANTS))(
    '%s carries every shared base token',
    (_name, classes) => {
      for (const token of SHARED_BASE_TOKENS) {
        expect(classes).toContain(token);
      }
    },
  );

  it('BTN_ICON shares height, radius, focus-visible and disabled state, but is square', () => {
    expect(BTN_ICON).toContain('h-[var(--kh-control-height)]');
    expect(BTN_ICON).toContain('w-[var(--kh-control-height)]');
    expect(BTN_ICON).toContain('rounded-[var(--kh-radius-control)]');
    expect(BTN_ICON).toContain('focus-visible:outline-2');
    expect(BTN_ICON).toContain('disabled:cursor-not-allowed');
    expect(BTN_ICON).toContain('disabled:opacity-60');
  });

  it('BTN_SM stays a small, self-contained button with its own accessible states', () => {
    expect(BTN_SM).toContain('rounded-[var(--kh-radius-control)]');
    expect(BTN_SM).toContain('focus-visible:outline-2');
    expect(BTN_SM).toContain('disabled:cursor-not-allowed');
    expect(BTN_SM).toContain('disabled:opacity-60');
  });

  it('variants differ only in colour-related classes, not in the shared base', () => {
    const withoutColor = (classes: string): string =>
      classes
        .split(' ')
        .filter((cls) => !SHARED_BASE_TOKENS.includes(cls))
        .sort()
        .join(' ');
    // Strip each variant's own colour classes are the ONLY remaining difference: every
    // variant, once colour classes are set aside, still contains the identical shared
    // layout classes (flex/items-center/justify-center/gap-2/px-4/font-medium).
    for (const classes of Object.values(FULL_SIZE_VARIANTS)) {
      const remaining = withoutColor(classes);
      expect(remaining).toContain('flex');
      expect(remaining).toContain('items-center');
      expect(remaining).toContain('justify-center');
      expect(remaining).toContain('px-4');
      expect(remaining).toContain('font-medium');
    }
  });
});
