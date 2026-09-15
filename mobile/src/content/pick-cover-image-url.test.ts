import type { ContentPublicCoverVariant } from '@knowhub/contracts';

import { pickCoverImageUrl } from './pick-cover-image-url';

function variant(
  label: ContentPublicCoverVariant['label'],
  format: ContentPublicCoverVariant['format'],
  url: string,
): ContentPublicCoverVariant {
  return { label, format, url };
}

describe('pickCoverImageUrl', () => {
  it('prefers md over lg and sm when all three labels are present', () => {
    const variants = [
      variant('sm', 'jpeg', 'sm.jpeg'),
      variant('lg', 'jpeg', 'lg.jpeg'),
      variant('md', 'jpeg', 'md.jpeg'),
    ];
    expect(pickCoverImageUrl(variants)).toBe('md.jpeg');
  });

  it('falls back to lg when md is missing', () => {
    const variants = [variant('sm', 'jpeg', 'sm.jpeg'), variant('lg', 'jpeg', 'lg.jpeg')];
    expect(pickCoverImageUrl(variants)).toBe('lg.jpeg');
  });

  it('falls back to sm when neither md nor lg is present', () => {
    const variants = [variant('sm', 'jpeg', 'sm.jpeg')];
    expect(pickCoverImageUrl(variants)).toBe('sm.jpeg');
  });

  it('prefers avif over webp over jpeg within the chosen label', () => {
    const variants = [
      variant('md', 'jpeg', 'md.jpeg'),
      variant('md', 'webp', 'md.webp'),
      variant('md', 'avif', 'md.avif'),
    ];
    expect(pickCoverImageUrl(variants)).toBe('md.avif');
  });

  it('picks webp over jpeg when avif is unavailable', () => {
    const variants = [variant('md', 'jpeg', 'md.jpeg'), variant('md', 'webp', 'md.webp')];
    expect(pickCoverImageUrl(variants)).toBe('md.webp');
  });

  it('falls back to the first variant present when no preferred label matches at all', () => {
    const variants = [variant('thumb', 'jpeg', 'thumb.jpeg')];
    expect(pickCoverImageUrl(variants)).toBe('thumb.jpeg');
  });

  it('returns undefined for an empty variant list', () => {
    expect(pickCoverImageUrl([])).toBeUndefined();
  });
});
