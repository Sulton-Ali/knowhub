import type { VideoProvider } from '@knowhub/contracts';

/**
 * Privacy-oriented embed URLs — mirrors `web/src/app/features/content/video-embed-url.ts`.
 * `provider`/`videoId` come from `ContentDetailResponse`, already parsed server-side from
 * the source URL (ADR-004) — never a raw client-supplied URL. Plain string, no iframe/SDK:
 * the WebView `source.uri` reads this directly. `youtube-nocookie.com` and
 * `player.vimeo.com` only — never `youtube.com` or `vimeo.com` (owner ruling, 2026-09-15).
 */
export function buildPrivacyVideoEmbedUrl(
  provider: VideoProvider | null | undefined,
  videoId: string | null | undefined,
): string | null {
  if (!provider || !videoId) {
    return null;
  }
  switch (provider) {
    case 'youtube':
      return `https://www.youtube-nocookie.com/embed/${encodeURIComponent(videoId)}`;
    case 'vimeo':
      return `https://player.vimeo.com/video/${encodeURIComponent(videoId)}?dnt=1`;
    case 'self_hosted':
      return null;
    default: {
      const _exhaustive: never = provider;
      return _exhaustive;
    }
  }
}
