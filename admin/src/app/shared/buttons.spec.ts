import { describe, expect, it } from 'vitest';

import {
  BTN_DANGER,
  BTN_DANGER_STROKED,
  BTN_GHOST,
  BTN_ICON,
  BTN_PRIMARY,
  BTN_SECONDARY,
} from './buttons';

/** The frozen shared box every full-size variant MUST carry, as a SET (order-independent).
 * `checkVariant` below asserts each variant's classes split into exactly this set plus a
 * colour-only remainder — so an appended override (e.g. a stray `h-8`/`px-3` that Tailwind
 * might or might not let win, depending on generation order) fails the test instead of
 * silently doing nothing or silently winning. */
const BASE_TOKENS = [
  'flex',
  'items-center',
  'justify-center',
  'gap-2',
  'h-[var(--kh-control-height)]',
  'rounded-[var(--kh-radius-control)]',
  'px-4',
  'text-[var(--kh-text-base)]',
  'font-medium',
  'whitespace-nowrap',
  'cursor-pointer',
  'transition-colors',
  'focus-visible:outline-2',
  'focus-visible:outline-offset-2',
  'focus-visible:outline-[var(--kh-color-accent)]',
  'disabled:cursor-not-allowed',
  'disabled:opacity-60',
];

/** A remainder token is allowed to be a colour/hover-colour class only — anything that
 * looks like a box/spacing/typography override (the exact mistake this guard exists to
 * catch) is rejected. */
const ALLOWED_REMAINDER_PATTERN =
  /^(border$|border-\[var\(--kh-|bg-\[var\(--kh-|text-white$|text-\[var\(--kh-(color|status)|hover:bg-\[var\(--kh-|hover:text-\[var\(--kh-)/;

function checkVariant(name: string, classes: string): void {
  const tokens = classes.split(' ');
  const baseTokenSet = new Set(BASE_TOKENS);
  const present = tokens.filter((token) => baseTokenSet.has(token));
  const remainder = tokens.filter((token) => !baseTokenSet.has(token));

  // Every base token is present exactly once, and nothing else claims to be one (set
  // equality against the frozen list, not just "contains").
  expect(new Set(present), `${name}: shared base tokens`).toEqual(baseTokenSet);
  expect(present.length, `${name}: no duplicate base tokens`).toBe(BASE_TOKENS.length);

  // Anything left over is colour, not a box/spacing/typography override.
  for (const token of remainder) {
    expect(token, `${name}: "${token}" is not a colour-only class`).toMatch(
      ALLOWED_REMAINDER_PATTERN,
    );
  }
}

describe('shared button styles', () => {
  it('BTN_PRIMARY carries exactly the shared base plus colour-only classes', () => {
    checkVariant('BTN_PRIMARY', BTN_PRIMARY);
  });

  it('BTN_SECONDARY carries exactly the shared base plus colour-only classes', () => {
    checkVariant('BTN_SECONDARY', BTN_SECONDARY);
  });

  it('BTN_DANGER carries exactly the shared base plus colour-only classes', () => {
    checkVariant('BTN_DANGER', BTN_DANGER);
  });

  it('BTN_DANGER_STROKED carries exactly the shared base plus colour-only classes', () => {
    checkVariant('BTN_DANGER_STROKED', BTN_DANGER_STROKED);
  });

  it('BTN_GHOST carries exactly the shared base plus colour-only classes', () => {
    checkVariant('BTN_GHOST', BTN_GHOST);
  });

  it('BTN_ICON shares height, radius, cursor, focus-visible and disabled state, but is square', () => {
    expect(BTN_ICON).toContain('h-[var(--kh-control-height)]');
    expect(BTN_ICON).toContain('w-[var(--kh-control-height)]');
    expect(BTN_ICON).toContain('rounded-[var(--kh-radius-control)]');
    expect(BTN_ICON).toContain('cursor-pointer');
    expect(BTN_ICON).toContain('focus-visible:outline-2');
    expect(BTN_ICON).toContain('disabled:cursor-not-allowed');
    expect(BTN_ICON).toContain('disabled:opacity-60');
  });
});
