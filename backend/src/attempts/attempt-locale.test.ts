import { describe, expect, it } from 'vitest';

import type { LocaleCode } from '@knowhub/contracts';

import { resolveAssessmentTranslation, type LocaleTagged } from './attempt-locale';

function tr(locale: LocaleCode, text: string): LocaleTagged & { text: string } {
  return { locale, text };
}

describe('resolveAssessmentTranslation', () => {
  it('returns the attempt locale without fallback', () => {
    const result = resolveAssessmentTranslation([tr('uz', 'U'), tr('en', 'E')], 'uz', 'en');
    expect(result?.locale).toBe('uz');
    expect(result?.translationFallback).toBe(false);
    expect(result?.translation.text).toBe('U');
  });

  it('falls back to the test original locale when the attempt locale is missing', () => {
    const result = resolveAssessmentTranslation([tr('en', 'E')], 'uz', 'en');
    expect(result?.locale).toBe('en');
    expect(result?.translationFallback).toBe(true);
  });

  it('falls back to any available locale — uz-only content, ru attempt', () => {
    // The case named in docs/04-DATA-MODEL.md § 7: uz-only content is deliberately
    // seeded, and a ru attempt on a uz-only test must not 500 for a missing option.
    const result = resolveAssessmentTranslation([tr('uz', 'U')], 'ru', 'ru');
    expect(result?.locale).toBe('uz');
    expect(result?.translationFallback).toBe(true);
  });

  it('returns undefined when there is no translation at all', () => {
    const result = resolveAssessmentTranslation([], 'uz', 'en');
    expect(result).toBeUndefined();
  });
});
