import { describe, expect, it } from 'vitest';

import { resolveContentTranslation } from './content-locale';
import type { ContentTranslationRow } from './content.repository';

function tr(locale: 'uz' | 'ru' | 'en', title: string): ContentTranslationRow {
  return {
    id: '00000000-0000-4000-8000-000000000001',
    contentId: '00000000-0000-4000-8000-000000000002',
    locale,
    title,
    slug: title.toLowerCase(),
    summary: null,
    bodyJson: {},
    bodyHtml: '<p>x</p>',
    bodyText: 'x',
    titleNorm: title.toLowerCase(),
    createdAt: new Date(),
    updatedAt: new Date(),
  };
}

describe('resolveContentTranslation', () => {
  it('returns requested locale without fallback', () => {
    const result = resolveContentTranslation([tr('uz', 'U'), tr('en', 'E')], 'uz', 'en');
    expect(result?.locale).toBe('uz');
    expect(result?.translationFallback).toBe(false);
  });

  it('falls back to original locale', () => {
    const result = resolveContentTranslation([tr('en', 'E')], 'uz', 'en');
    expect(result?.locale).toBe('en');
    expect(result?.translationFallback).toBe(true);
  });

  it('falls back to any available locale', () => {
    const result = resolveContentTranslation([tr('ru', 'R')], 'uz', 'en');
    expect(result?.locale).toBe('ru');
    expect(result?.translationFallback).toBe(true);
  });
});
