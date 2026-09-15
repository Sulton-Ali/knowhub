import { useCallback, useState } from 'react';
import { Linking } from 'react-native';
import { WebView, type WebViewMessageEvent, type WebViewNavigation } from 'react-native-webview';

import { clampWebViewHeight, MIN_WEBVIEW_HEIGHT } from '../content/clamp-webview-height';
import { decidePostBodyNavigation } from '../content/post-body-navigation-policy';
import { buildBodyHtmlShell } from '../content/body-html-shell';
import { WEB_URL } from '../config';

// `ShouldStartLoadRequest` (`WebViewNavigation & { isTopFrame: boolean }`) isn't
// re-exported from the package's top-level `index.d.ts` (only `FileDownload`/
// `WebViewMessageEvent`/`WebViewNavigation` are) — declared locally from the root-exported
// `WebViewNavigation` instead of reaching into the package's `lib/` implementation path
// (phase-8/m4 review, MINOR 14).
type ShouldStartLoadRequest = WebViewNavigation & { isTopFrame: boolean };

/**
 * Renders `ContentDetailResponse.bodyHtml` (server-rendered, ADR-005) in a WebView, sized
 * to its content so the outer screen scrolls as one unit — `scrollEnabled={false}` here,
 * height driven by the `postHeight` script `buildBodyHtmlShell` injects, clamped to a
 * sane range by `clampWebViewHeight`.
 *
 * **Link handling** (phase-8/m4 review, MAJOR 1+2):
 * - `source.baseUrl` is `web/`'s public base URL (`WEB_URL`), so a site-relative
 *   `href="/foo"` (ADR-005 allows one) resolves the same way it would on `web/`.
 * - `originWhitelist` is the library's own default (`['http://*', 'https://*']`, plus an
 *   always-implicit `about:blank`) — anything outside it (e.g. a stray `tel:`/`intent:`
 *   scheme) is handed to `Linking` by the library itself before `onShouldStartLoadWithRequest`
 *   ever runs, per `WebViewShared.tsx`'s `createOnShouldStartLoadWithRequest`.
 * - For everything that DOES pass the whitelist (http/https — the vast majority of body
 *   links, plus our own initial `baseUrl` load), `decidePostBodyNavigation` (pure,
 *   separately tested) tells us whether to allow the WebView's own initial load through or
 *   open the URL in the system browser instead.
 * - `setSupportMultipleWindows={false}`: `render-html.ts` puts `target="_blank"` on every
 *   link (ADR-005's renderer). Android's default `WebChromeClient.onCreateWindow` (which
 *   handles `target="_blank"`) spins up a detached, invisible `WebView` and does nothing
 *   else unless an `onOpenWindow` handler is wired up (confirmed by reading
 *   `RNCWebChromeClient.java`) — every link tap is a silent no-op without this prop.
 */
export function PostBodyWebView({ bodyHtml }: { bodyHtml: string }) {
  const [height, setHeight] = useState<number>(MIN_WEBVIEW_HEIGHT);

  const onMessage = useCallback((event: WebViewMessageEvent) => {
    setHeight(clampWebViewHeight(event.nativeEvent.data));
  }, []);

  const onShouldStartLoadWithRequest = useCallback((request: ShouldStartLoadRequest) => {
    const decision = decidePostBodyNavigation(request.url, WEB_URL);
    if (decision.type === 'open-external') {
      void Linking.openURL(decision.url);
    }
    return decision.type === 'allow';
  }, []);

  return (
    <WebView
      testID="post-body-webview"
      originWhitelist={['http://*', 'https://*']}
      source={{ html: buildBodyHtmlShell(bodyHtml), baseUrl: WEB_URL }}
      onMessage={onMessage}
      onShouldStartLoadWithRequest={onShouldStartLoadWithRequest}
      setSupportMultipleWindows={false}
      scrollEnabled={false}
      style={{ height, width: '100%', backgroundColor: 'transparent' }}
    />
  );
}
