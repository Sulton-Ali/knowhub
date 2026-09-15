import { blurhashPlaceholder } from './blurhash-placeholder';

describe('blurhashPlaceholder', () => {
  it('wraps a hash in the object form expo-image actually recognises', () => {
    expect(blurhashPlaceholder('LEHV6nWB2yk8pyo0adR*.7kCMdnj')).toEqual({
      blurhash: 'LEHV6nWB2yk8pyo0adR*.7kCMdnj',
      width: 16,
      height: 16,
    });
  });

  it('returns undefined for null/undefined (no placeholder to show)', () => {
    expect(blurhashPlaceholder(null)).toBeUndefined();
    expect(blurhashPlaceholder(undefined)).toBeUndefined();
  });
});
