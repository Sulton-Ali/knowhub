import { describe, expect, it } from 'vitest';

import { resolveEmailLocale } from './email-send.job';

describe('resolveEmailLocale', () => {
  it('returns requested locale when present in available list', () => {
    expect(resolveEmailLocale('uz', ['en', 'uz'])).toBe('uz');
  });

  it('falls back to en when locale is not available', () => {
    expect(resolveEmailLocale('uz', ['en', 'ru'])).toBe('en');
  });
});
