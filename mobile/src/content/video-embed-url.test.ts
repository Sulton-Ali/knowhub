import { buildPrivacyVideoEmbedUrl } from './video-embed-url';

describe('buildPrivacyVideoEmbedUrl', () => {
  it('uses youtube-nocookie.com for YouTube, never youtube.com', () => {
    const url = buildPrivacyVideoEmbedUrl('youtube', 'abc123');
    expect(url).toBe('https://www.youtube-nocookie.com/embed/abc123');
    expect(url).not.toContain('//www.youtube.com');
  });

  it('uses player.vimeo.com with dnt=1 for Vimeo', () => {
    expect(buildPrivacyVideoEmbedUrl('vimeo', '98765')).toBe(
      'https://player.vimeo.com/video/98765?dnt=1',
    );
  });

  it('rejects self_hosted — no embed URL', () => {
    expect(buildPrivacyVideoEmbedUrl('self_hosted', 'file.mp4')).toBeNull();
  });

  it('rejects a missing provider or id', () => {
    expect(buildPrivacyVideoEmbedUrl(null, 'x')).toBeNull();
    expect(buildPrivacyVideoEmbedUrl('youtube', null)).toBeNull();
  });
});
