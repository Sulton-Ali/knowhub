import { describe, expect, it } from 'vitest';

import {
  buildPublicCoverMap,
  buildPublicVariantUrl,
  indexReadyCoverBundles,
  joinPublicObjectUrl,
  mapReadyCoverToPublic,
} from './content-public-cover';

const MEDIA_ID = '01927e1a-0000-7000-8000-000000000099';
const BASE = 'http://localhost:9000/knowhub-media';

describe('content-public-cover', () => {
  it('joinPublicObjectUrl normalizes slashes', () => {
    expect(joinPublicObjectUrl(`${BASE}/`, 'objects/variants/x/sm.jpeg')).toBe(
      `${BASE}/objects/variants/x/sm.jpeg`,
    );
  });

  it('buildPublicVariantUrl uses the variant key layout', () => {
    expect(buildPublicVariantUrl(BASE, MEDIA_ID, 'md', 'webp')).toBe(
      `${BASE}/objects/variants/${MEDIA_ID}/md.webp`,
    );
  });

  it('mapReadyCoverToPublic builds urls for each stored variant', () => {
    const cover = mapReadyCoverToPublic(
      MEDIA_ID,
      'LKO2?U%2Tw=w]~RBVZRi};RPxuwH',
      [
        { label: 'sm', format: 'avif' },
        { label: 'sm', format: 'jpeg' },
      ],
      BASE,
    );
    expect(cover).toEqual({
      blurhash: 'LKO2?U%2Tw=w]~RBVZRi};RPxuwH',
      variants: [
        {
          label: 'sm',
          format: 'avif',
          url: `${BASE}/objects/variants/${MEDIA_ID}/sm.avif`,
        },
        {
          label: 'sm',
          format: 'jpeg',
          url: `${BASE}/objects/variants/${MEDIA_ID}/sm.jpeg`,
        },
      ],
    });
  });

  it('returns undefined when a ready asset has no variants', () => {
    expect(mapReadyCoverToPublic(MEDIA_ID, null, [], BASE)).toBeUndefined();
  });

  it('skips thumb labels and invalid label/format rows', () => {
    const cover = mapReadyCoverToPublic(
      MEDIA_ID,
      null,
      [
        { label: 'thumb', format: 'jpeg' },
        { label: 'sm', format: 'jpeg' },
        { label: 'sm', format: 'gif' },
        { label: 'not-a-label', format: 'jpeg' },
      ],
      BASE,
    );
    expect(cover?.variants).toEqual([
      {
        label: 'sm',
        format: 'jpeg',
        url: `${BASE}/objects/variants/${MEDIA_ID}/sm.jpeg`,
      },
    ]);
  });

  it('indexReadyCoverBundles groups variant rows by media id', () => {
    const bundles = indexReadyCoverBundles([
      {
        mediaId: MEDIA_ID,
        blurhash: 'hash',
        label: 'md',
        format: 'webp',
      },
      {
        mediaId: MEDIA_ID,
        blurhash: 'hash',
        label: 'md',
        format: 'jpeg',
      },
    ]);
    expect(bundles.get(MEDIA_ID)?.variants).toHaveLength(2);
  });

  it('buildPublicCoverMap omits bundles with no variants', () => {
    const map = buildPublicCoverMap(
      [{ mediaId: MEDIA_ID, blurhash: null, variants: [] }],
      BASE,
    );
    expect(map.size).toBe(0);
  });
});
