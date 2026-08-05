import type { VideoProvider } from '@knowhub/contracts';

/**
 * Privacy-oriented embed URLs (YouTube nocookie, Vimeo dnt). No third-party SDK —
 * plain iframe src only.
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
