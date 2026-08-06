import { describe, expect, it } from 'vitest';

import { buildContentCoverPictureModel } from './build-content-cover-picture-model';

describe('buildContentCoverPictureModel', () => {
  const variants = [
    {
      label: 'lg' as const,
      format: 'avif' as const,
      url: 'https://cdn/lg.avif',
    },
    {
      label: 'lg' as const,
      format: 'webp' as const,
      url: 'https://cdn/lg.webp',
    },
    {
      label: 'lg' as const,
      format: 'jpeg' as const,
      url: 'https://cdn/lg.jpeg',
    },
    {
      label: 'sm' as const,
      format: 'jpeg' as const,
      url: 'https://cdn/sm.jpeg',
    },
  ];

  it('orders sources lg breakpoint before sm, avif before webp before jpeg', () => {
    const model = buildContentCoverPictureModel(variants);
    expect(model).toBeDefined();
    expect(model!.sources.map((s) => [s.media, s.type])).toEqual([
      ['(min-width: 960px)', 'image/avif'],
      ['(min-width: 960px)', 'image/webp'],
      ['(min-width: 960px)', 'image/jpeg'],
      [null, 'image/jpeg'],
    ]);
    expect(model!.imgSrc).toBe('https://cdn/sm.jpeg');
  });

  it('returns undefined for an empty variant list', () => {
    expect(buildContentCoverPictureModel([])).toBeUndefined();
  });
});
