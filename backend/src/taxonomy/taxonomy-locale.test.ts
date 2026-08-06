import { describe, expect, it } from 'vitest';

import { resolveCategoryTranslation } from './taxonomy-locale';
import type { CategoryTranslationRow } from './taxonomy.repository';

function tr(locale: 'uz' | 'ru' | 'en', name: string): CategoryTranslationRow {
  return {
    categoryId: '00000000-0000-4000-8000-000000000001',
    locale,
    name,
    description: null,
  };
}

describe('resolveCategoryTranslation', () => {
  it('falls back to uz before en when ru is missing', () => {
    const result = resolveCategoryTranslation([tr('uz', 'U'), tr('en', 'E')], 'ru');
    expect(result?.locale).toBe('uz');
    expect(result?.translationFallback).toBe(true);
  });

  it('returns ru when requested', () => {
    const result = resolveCategoryTranslation([tr('uz', 'U'), tr('ru', 'R'), tr('en', 'E')], 'ru');
    expect(result?.locale).toBe('ru');
    expect(result?.translation.name).toBe('R');
    expect(result?.translationFallback).toBe(false);
  });

  it('falls back in uz → ru → en order', () => {
    const result = resolveCategoryTranslation([tr('en', 'E')], 'uz');
    expect(result?.locale).toBe('en');
    expect(result?.translationFallback).toBe(true);
  });
});
