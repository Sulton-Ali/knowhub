import { describe, expect, it } from 'vitest';

import { resolveGalleryCaption } from './resolve-gallery-caption';

describe('resolveGalleryCaption', () => {
  it('prefers the requested locale when present', () => {
    expect(resolveGalleryCaption({ uz: 'Uz', ru: 'Ru', en: 'En' }, 'ru')).toBe('Ru');
  });

  it('falls back to uz, then ru, then en when the requested locale is missing', () => {
    expect(resolveGalleryCaption({ ru: 'Ru' }, 'en')).toBe('Ru');
    expect(resolveGalleryCaption({ en: 'En' }, 'ru')).toBe('En');
  });

  it('returns undefined when no locale has a caption', () => {
    expect(resolveGalleryCaption({}, 'uz')).toBeUndefined();
  });
});
