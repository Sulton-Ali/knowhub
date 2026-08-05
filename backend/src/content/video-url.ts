import { ErrorCode } from '@knowhub/contracts';

import { API_ERROR_MESSAGES } from '../http/api-error-messages';

/**
 * Providers this module can parse a URL for. `self_hosted` is a valid
 * `video_provider` enum value (docs/04-DATA-MODEL.md § 4, ADR-004) but has a
 * nullable `video_url` — there is nothing to parse, so it is out of scope here.
 * The content service picks that path without calling `parseVideoUrl`.
 */
export type ParsedVideoProvider = 'youtube' | 'vimeo';

export type ParsedVideoUrl = {
  provider: ParsedVideoProvider;
  videoId: string;
};

/**
 * Transport-agnostic domain error: `parseVideoUrl` must be callable from a
 * BullMQ worker or a CLI, not just from an HTTP request handler, so it
 * cannot throw a Nest `HttpException`. `ApiExceptionFilter` maps any
 * documented `ErrorCode` (docs/05-API.md § Error code catalogue) carried by
 * a thrown error to the right HTTP status; this is that shape.
 */
export class InvalidVideoUrlError extends Error {
  override readonly name = 'InvalidVideoUrlError';
  readonly code = ErrorCode.INVALID_VIDEO_URL;

  constructor() {
    super(API_ERROR_MESSAGES[ErrorCode.INVALID_VIDEO_URL]);
  }
}

// YouTube video IDs are 11 characters of [A-Za-z0-9_-].
const YOUTUBE_ID_PATTERN = /^[A-Za-z0-9_-]{11}$/;
// Vimeo video IDs are numeric.
const VIMEO_ID_PATTERN = /^\d+$/;

function invalidVideoUrl(): never {
  throw new InvalidVideoUrlError();
}

function stripWww(hostname: string): string {
  return hostname.startsWith('www.') ? hostname.slice(4) : hostname;
}

function firstPathSegment(pathname: string): string {
  return pathname.split('/').filter((segment) => segment.length > 0)[0] ?? '';
}

function finishYoutube(videoId: string): ParsedVideoUrl {
  if (!YOUTUBE_ID_PATTERN.test(videoId)) {
    invalidVideoUrl();
  }
  return { provider: 'youtube', videoId };
}

function finishVimeo(videoId: string): ParsedVideoUrl {
  if (!VIMEO_ID_PATTERN.test(videoId)) {
    invalidVideoUrl();
  }
  return { provider: 'vimeo', videoId };
}

/**
 * Parses a YouTube or Vimeo URL into its provider and video ID, entirely
 * offline (ADR-004 — video is an external embed; parsing never fetches the
 * URL). Anything that is not a recognised YouTube/Vimeo URL — including a
 * non-http(s) scheme such as `javascript:` — is rejected with the
 * `INVALID_VIDEO_URL` catalogue error (docs/05-API.md § Error code catalogue).
 */
export function parseVideoUrl(rawUrl: string): ParsedVideoUrl {
  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    invalidVideoUrl();
  }

  if (url.protocol !== 'http:' && url.protocol !== 'https:') {
    invalidVideoUrl();
  }

  const hostname = stripWww(url.hostname.toLowerCase());

  if (hostname === 'youtu.be') {
    return finishYoutube(firstPathSegment(url.pathname));
  }

  if (hostname === 'youtube.com' || hostname === 'm.youtube.com') {
    if (url.pathname === '/watch') {
      return finishYoutube(url.searchParams.get('v') ?? '');
    }
    if (url.pathname.startsWith('/embed/')) {
      return finishYoutube(firstPathSegment(url.pathname.slice('/embed'.length)));
    }
    invalidVideoUrl();
  }

  if (hostname === 'vimeo.com') {
    return finishVimeo(firstPathSegment(url.pathname));
  }

  if (hostname === 'player.vimeo.com') {
    if (url.pathname.startsWith('/video/')) {
      return finishVimeo(firstPathSegment(url.pathname.slice('/video'.length)));
    }
    invalidVideoUrl();
  }

  invalidVideoUrl();
}
