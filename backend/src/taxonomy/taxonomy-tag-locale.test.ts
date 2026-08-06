import { describe, expect, it } from 'vitest';

import { resolveTagTranslation } from './taxonomy-locale';
import type { TagTranslationRow } from './taxonomy.repository';

describe('resolveTagTranslation', () => {
  const rows: TagTranslationRow[] = [
    { tagId: 't1', locale: 'uz', name: 'Uz' },
    { tagId: 't1', locale: 'ru', name: 'Ru' },
    { tagId: 't1', locale: 'en', name: 'En' },
  ];

  it('returns the requested locale when present', () => {
    const resolved = resolveTagTranslation(rows, 'ru');
    expect(resolved?.translation.name).toBe('Ru');
    expect(resolved?.translationFallback).toBe(false);
  });

  it('falls back uz → ru → en when the locale is missing', () => {
    const resolved = resolveTagTranslation([rows[0]!], 'en');
    expect(resolved?.translation.name).toBe('Uz');
    expect(resolved?.translationFallback).toBe(true);
  });
});
