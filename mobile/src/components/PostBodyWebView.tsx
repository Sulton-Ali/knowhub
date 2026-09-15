import { useCallback, useState } from 'react';
import { Linking } from 'react-native';
import { WebView, type WebViewMessageEvent } from 'react-native-webview';
// `ShouldStartLoadRequest` isn't re-exported from the package's top-level `index.d.ts`
// (only `FileDownload`/`WebViewMessageEvent`/`WebViewNavigation` are) — imported from its
// actual declaration file instead; the package has no `exports` map restricting subpaths.
import type { ShouldStartLoadRequest } from 'react-native-webview/lib/WebViewTypes';

import { buildBodyHtmlShell } from '../content/body-html-shell';

const MIN_HEIGHT = 80;

/**
 * Renders `ContentDetailResponse.bodyHtml` (server-rendered, ADR-005) in a WebView, sized
 * to its content so the outer screen scrolls as one unit — `scrollEnabled={false}` here,
 * height driven by the `postHeight` script `buildBodyHtmlShell` injects.
 *
 * Links open in the system browser rather than navigating the WebView:
 * `onShouldStartLoadWithRequest` intercepts only `http(s)` requests whose
 * `navigationType` is `'click'` (a real tap on an `<a>`, per `react-native-webview`'s
 * `ShouldStartLoadRequest` shape) — the initial `source={{ html }}` load itself reports
 * `'other'`, so it is never intercepted.
 */
export function PostBodyWebView({ bodyHtml }: { bodyHtml: string }) {
  const [height, setHeight] = useState(MIN_HEIGHT);

  const onMessage = useCallback((event: WebViewMessageEvent) => {
    const parsed = Number.parseInt(event.nativeEvent.data, 10);
    if (Number.isFinite(parsed) && parsed > 0) {
      setHeight(parsed);
    }
  }, []);

  const onShouldStartLoadWithRequest = useCallback((request: ShouldStartLoadRequest) => {
    const isHttp = request.url.startsWith('http://') || request.url.startsWith('https://');
    if (isHttp && request.navigationType === 'click') {
      void Linking.openURL(request.url);
      return false;
    }
    return true;
  }, []);

  return (
    <WebView
      originWhitelist={['*']}
      source={{ html: buildBodyHtmlShell(bodyHtml) }}
      onMessage={onMessage}
      onShouldStartLoadWithRequest={onShouldStartLoadWithRequest}
      scrollEnabled={false}
      style={{ height, width: '100%', backgroundColor: 'transparent' }}
    />
  );
}
