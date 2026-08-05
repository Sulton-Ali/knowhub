import { HttpException, HttpStatus } from '@nestjs/common';
import { ErrorCode } from '@knowhub/contracts';
import { describe, expect, it } from 'vitest';

import { parseVideoUrl } from './video-url';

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
    expect(() => parseVideoUrl('https://example.com/video.mp4')).toThrow(HttpException);
    try {
      parseVideoUrl('https://example.com/video.mp4');
      expect.unreachable('expected parseVideoUrl to throw');
    } catch (error) {
      expect(error).toBeInstanceOf(HttpException);
      const httpError = error as HttpException;
      expect(httpError.getStatus()).toBe(HttpStatus.BAD_REQUEST);
      expect(httpError.getResponse()).toMatchObject({ code: ErrorCode.INVALID_VIDEO_URL });
    }
  });

  it('rejects a javascript: URL', () => {
    expect(() => parseVideoUrl('javascript:alert(1)')).toThrow(HttpException);
    try {
      parseVideoUrl('javascript:alert(document.cookie)');
      expect.unreachable('expected parseVideoUrl to throw');
    } catch (error) {
      expect(error).toBeInstanceOf(HttpException);
      const httpError = error as HttpException;
      expect(httpError.getStatus()).toBe(HttpStatus.BAD_REQUEST);
      expect(httpError.getResponse()).toMatchObject({ code: ErrorCode.INVALID_VIDEO_URL });
    }
  });

  it('rejects garbage that is not a URL at all', () => {
    expect(() => parseVideoUrl('not a url')).toThrow(HttpException);
  });

  it('rejects a YouTube-looking host with a malformed ID', () => {
    expect(() => parseVideoUrl('https://www.youtube.com/watch?v=short')).toThrow(HttpException);
    expect(() => parseVideoUrl('https://youtu.be/')).toThrow(HttpException);
  });
});
