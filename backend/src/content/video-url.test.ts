import { ErrorCode } from '@knowhub/contracts';
import { describe, expect, it } from 'vitest';

import { InvalidVideoUrlError, parseVideoUrl } from './video-url';

function expectInvalid(rawUrl: string): void {
  expect(() => parseVideoUrl(rawUrl)).toThrow(InvalidVideoUrlError);
  try {
    parseVideoUrl(rawUrl);
    expect.unreachable('expected parseVideoUrl to throw');
  } catch (error) {
    expect(error).toBeInstanceOf(InvalidVideoUrlError);
    expect((error as InvalidVideoUrlError).code).toBe(ErrorCode.INVALID_VIDEO_URL);
  }
}

describe('parseVideoUrl', () => {
  it('parses a youtu.be short link', () => {
    expect(parseVideoUrl('https://youtu.be/dQw4w9WgXcQ')).toEqual({
      provider: 'youtube',
      videoId: 'dQw4w9WgXcQ',
    });
  });

  it('parses a youtube.com/watch?v= link', () => {
    expect(parseVideoUrl('https://www.youtube.com/watch?v=dQw4w9WgXcQ')).toEqual({
      provider: 'youtube',
      videoId: 'dQw4w9WgXcQ',
    });
  });

  it('parses a youtube.com/embed/ link', () => {
    expect(parseVideoUrl('https://www.youtube.com/embed/dQw4w9WgXcQ')).toEqual({
      provider: 'youtube',
      videoId: 'dQw4w9WgXcQ',
    });
  });

  it('parses an m.youtube.com/watch?v= link', () => {
    expect(parseVideoUrl('https://m.youtube.com/watch?v=dQw4w9WgXcQ')).toEqual({
      provider: 'youtube',
      videoId: 'dQw4w9WgXcQ',
    });
  });

  it('parses a vimeo.com link', () => {
    expect(parseVideoUrl('https://vimeo.com/76979871')).toEqual({
      provider: 'vimeo',
      videoId: '76979871',
    });
  });

  it('parses a player.vimeo.com/video/ link', () => {
    expect(parseVideoUrl('https://player.vimeo.com/video/76979871')).toEqual({
      provider: 'vimeo',
      videoId: '76979871',
    });
  });

  it('ignores extra query params', () => {
    expect(parseVideoUrl('https://www.youtube.com/watch?v=dQw4w9WgXcQ&list=PLabc&t=42s')).toEqual({
      provider: 'youtube',
      videoId: 'dQw4w9WgXcQ',
    });
    expect(parseVideoUrl('https://youtu.be/dQw4w9WgXcQ?t=42')).toEqual({
      provider: 'youtube',
      videoId: 'dQw4w9WgXcQ',
    });
  });

  it('rejects a non-video URL', () => {
    expectInvalid('https://example.com/video.mp4');
  });

  it('rejects a javascript: URL', () => {
    expectInvalid('javascript:alert(document.cookie)');
  });

  it('rejects garbage that is not a URL at all', () => {
    expectInvalid('not a url');
  });

  it('rejects a YouTube-looking host with a malformed ID', () => {
    expectInvalid('https://www.youtube.com/watch?v=short');
    expectInvalid('https://youtu.be/');
  });

  it('rejects host-spoofing attempts (exact-match, not substring or suffix)', () => {
    // Sibling-domain suffix confusion — "youtube.com" is a suffix of the host,
    // but the host itself is not "youtube.com".
    expectInvalid('https://youtube.com.evil.com/watch?v=dQw4w9WgXcQ');
    // "youtube.com" appears in the path, not the host.
    expectInvalid('https://evil.com/youtube.com/watch?v=dQw4w9WgXcQ');
    // Similar-looking but different host.
    expectInvalid('https://notyoutube.com/watch?v=dQw4w9WgXcQ');
  });
});
