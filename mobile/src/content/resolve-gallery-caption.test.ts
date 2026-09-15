import { resolveGalleryCaption } from './resolve-gallery-caption';

describe('resolveGalleryCaption', () => {
  it('uses the requested locale when it is set', () => {
    expect(resolveGalleryCaption({ uz: 'Uz', ru: 'Ru', en: 'En' }, 'ru')).toBe('Ru');
  });

  it('falls back to uz when the requested locale is missing', () => {
    expect(resolveGalleryCaption({ uz: 'Uz', en: 'En' }, 'ru')).toBe('Uz');
  });

  it('falls back to ru when uz and the requested locale are both missing', () => {
    expect(resolveGalleryCaption({ ru: 'Ru', en: 'En' }, 'uz')).toBe('Ru');
  });

  it('falls back to en when uz and ru are both missing', () => {
    expect(resolveGalleryCaption({ en: 'En' }, 'uz')).toBe('En');
  });

  it('returns undefined when no locale has a caption', () => {
    expect(resolveGalleryCaption({}, 'uz')).toBeUndefined();
  });

  it('treats an empty-string caption as absent', () => {
    expect(resolveGalleryCaption({ uz: '', en: 'En' }, 'uz')).toBe('En');
  });
});
