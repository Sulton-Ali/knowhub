import { View } from 'react-native';
import { WebView } from 'react-native-webview';

/**
 * The only two origins a video embed may ever navigate to — bare origin strings, no
 * `/*` suffix. `react-native-webview`'s `originWhitelist` matcher extracts just the
 * origin (scheme + host, no path) from a navigation URL and tests it against these
 * entries as a regex; a `/*`-suffixed entry requires a literal trailing `/` the
 * path-less origin string never has, so it can never match (confirmed empirically
 * against `WebViewShared.tsx`'s `extractOrigin`/`originWhitelistToRegex`) — the bare
 * form is the one that actually restricts navigation to these two hosts.
 */
export const VIDEO_EMBED_ORIGIN_WHITELIST = [
  'https://www.youtube-nocookie.com',
  'https://player.vimeo.com',
];

/**
 * 16:9 privacy-mode video embed (`youtube-nocookie.com` / `player.vimeo.com` only —
 * built by `buildPrivacyVideoEmbedUrl`, never `youtube.com`/`vimeo.com`).
 *
 * `originWhitelist` blocks the embed from navigating itself (or being redirected) to any
 * other top-level origin — anything outside it is handed to the system browser by the
 * library instead (`WebViewShared.tsx`), never loaded in-WebView. `setSupportMultipleWindows
 * ={false}`: same reasoning as `PostBodyWebView`'s — a `target="_blank"` link inside the
 * embed (both providers' UI chrome can have one, e.g. a "Watch on YouTube" link) is a
 * silent no-op on Android without it.
 */
export function VideoEmbedWebView({ embedUrl }: { embedUrl: string }) {
  return (
    <View
      style={{
        width: '100%',
        aspectRatio: 16 / 9,
        backgroundColor: '#000',
        borderRadius: 12,
        overflow: 'hidden',
      }}
    >
      <WebView
        testID="video-embed-webview"
        source={{ uri: embedUrl }}
        originWhitelist={VIDEO_EMBED_ORIGIN_WHITELIST}
        setSupportMultipleWindows={false}
        style={{ flex: 1, backgroundColor: '#000' }}
        allowsInlineMediaPlayback
        allowsFullscreenVideo
        mediaPlaybackRequiresUserAction={false}
      />
    </View>
  );
}
