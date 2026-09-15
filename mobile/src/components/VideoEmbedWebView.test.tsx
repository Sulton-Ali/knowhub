import { render, screen } from '@testing-library/react-native';

// `react-native-webview`'s real `WebView` needs the `RNCWebViewModule` native module,
// unavailable under Jest (no native binary running) — mocked to a plain `View` so this
// test can inspect the props the component passes down without rendering the real thing.
jest.mock('react-native-webview', () => {
  const { View } = jest.requireActual('react-native');
  return { WebView: View };
});

import { VideoEmbedWebView, VIDEO_EMBED_ORIGIN_WHITELIST } from './VideoEmbedWebView';

describe('VideoEmbedWebView', () => {
  it('restricts navigation to exactly the two privacy-embed origins, bare (no /* suffix)', () => {
    // `/*`-suffixed entries never match a path-less origin string in this library — see
    // this file's own comment. Locking the exact array here catches a regression back to
    // that broken form.
    expect(VIDEO_EMBED_ORIGIN_WHITELIST).toEqual([
      'https://www.youtube-nocookie.com',
      'https://player.vimeo.com',
    ]);
  });

  it('passes the whitelist and setSupportMultipleWindows={false} to the WebView', async () => {
    await render(<VideoEmbedWebView embedUrl="https://www.youtube-nocookie.com/embed/abc123" />);

    const webview = screen.getByTestId('video-embed-webview');
    expect(webview.props.originWhitelist).toEqual(VIDEO_EMBED_ORIGIN_WHITELIST);
    expect(webview.props.setSupportMultipleWindows).toBe(false);
    expect(webview.props.source).toEqual({ uri: 'https://www.youtube-nocookie.com/embed/abc123' });
  });
});
