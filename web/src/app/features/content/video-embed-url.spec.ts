import { describe, expect, it } from 'vitest';

import { buildPrivacyVideoEmbedUrl } from './video-embed-url';

describe('buildPrivacyVideoEmbedUrl', () => {
  it('uses youtube-nocookie for YouTube', () => {
    expect(buildPrivacyVideoEmbedUrl('youtube', 'abc123')).toBe(
      'https://www.youtube-nocookie.com/embed/abc123',
    );
  });

  it('uses Vimeo player with dnt for Vimeo', () => {
    expect(buildPrivacyVideoEmbedUrl('vimeo', '98765')).toBe(
      'https://player.vimeo.com/video/98765?dnt=1',
    );
  });

  it('returns null for self_hosted', () => {
    expect(buildPrivacyVideoEmbedUrl('self_hosted', 'file.mp4')).toBeNull();
  });

  it('returns null when provider or id is missing', () => {
    expect(buildPrivacyVideoEmbedUrl(null, 'x')).toBeNull();
    expect(buildPrivacyVideoEmbedUrl('youtube', null)).toBeNull();
  });
});
