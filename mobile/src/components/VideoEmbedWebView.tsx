import { View } from 'react-native';
import { WebView } from 'react-native-webview';

/** 16:9 privacy-mode video embed (`youtube-nocookie.com` / `player.vimeo.com` only —
 * built by `buildPrivacyVideoEmbedUrl`, never `youtube.com`/`vimeo.com`). */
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
        source={{ uri: embedUrl }}
        style={{ flex: 1, backgroundColor: '#000' }}
        allowsInlineMediaPlayback
        allowsFullscreenVideo
        mediaPlaybackRequiresUserAction={false}
      />
    </View>
  );
}
