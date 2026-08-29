import { describe, expect, it } from 'vitest';

import type { BadgeTranslationRow } from './badges.repository';
import { resolveBadgeTranslation } from './badges-locale';

function translation(locale: 'uz' | 'ru' | 'en', name: string): BadgeTranslationRow {
  return { badgeId: 'b-1', locale, name, description: `${name} description` };
}

describe('resolveBadgeTranslation', () => {
  it('returns the requested locale with translationFallback: false when present', () => {
    const rows = [translation('uz', 'Uz'), translation('ru', 'Ru'), translation('en', 'En')];
    const resolved = resolveBadgeTranslation(rows, 'ru');
    expect(resolved).toEqual({
      translation: rows[1],
      locale: 'ru',
      translationFallback: false,
    });
  });

  it('falls back uz -> ru -> en when the requested locale is missing', () => {
    const rows = [translation('en', 'En')];
    const resolved = resolveBadgeTranslation(rows, 'ru');
    expect(resolved).toEqual({ translation: rows[0], locale: 'en', translationFallback: true });
  });

  it('prefers uz over en when both exist and the requested locale does not', () => {
    const rows = [translation('en', 'En'), translation('uz', 'Uz')];
    const resolved = resolveBadgeTranslation(rows, 'ru');
    expect(resolved).toEqual({ translation: rows[1], locale: 'uz', translationFallback: true });
  });

  it('returns undefined for an empty translation list', () => {
    expect(resolveBadgeTranslation([], 'en')).toBeUndefined();
  });
});
