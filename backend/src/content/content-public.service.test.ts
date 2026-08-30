import { ConfigService } from '@nestjs/config';
import { describe, expect, it, vi } from 'vitest';

import type { Env } from '../config/env.schema';
import type { ContentMediaService } from './content-media.service';
import { ContentPublicService } from './content-public.service';
import type { ContentRepository } from './content.repository';

describe('ContentPublicService cover hydration', () => {
  const baseUrl = 'http://cdn.example/knowhub-media';
  const mediaId = '01927e1a-0000-7000-8000-000000000099';

  function createService(
    listReadyCoverVariantsForMediaIds: ContentRepository['listReadyCoverVariantsForMediaIds'],
  ): ContentPublicService {
    const repository = {
      listReadyCoverVariantsForMediaIds,
    } as unknown as ContentRepository;
    const config = {
      get: vi.fn((key: keyof Env) => (key === 'S3_PUBLIC_BASE_URL' ? baseUrl : undefined)),
    } as unknown as ConfigService<Env, true>;
    const contentMedia = {} as unknown as ContentMediaService;
    return new ContentPublicService(repository, config, contentMedia);
  }

  it('hydrates public variant urls for a ready cover', async () => {
    const service = createService(
      vi.fn().mockResolvedValue([
        {
          mediaId,
          blurhash: 'hash',
          label: 'md',
          format: 'avif',
        },
      ]),
    );

    const cover = await service['loadCoverByMediaId'](mediaId);
    expect(cover).toEqual({
      blurhash: 'hash',
      variants: [
        {
          label: 'md',
          format: 'avif',
          url: `${baseUrl}/objects/variants/${mediaId}/md.avif`,
        },
      ],
    });
  });

  it('omits cover when the asset is pending (no rows from repo)', async () => {
    const service = createService(vi.fn().mockResolvedValue([]));

    const cover = await service['loadCoverByMediaId'](mediaId);
    expect(cover).toBeUndefined();
  });
});
