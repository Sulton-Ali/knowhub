/**
 * Decides what `PostBodyWebView`'s `onShouldStartLoadWithRequest` does with a
 * navigation request, as a pure function so it's testable without rendering a
 * WebView (phase-8/m4 review, MAJOR 1+2).
 *
 * Gated on the URL, not `navigationType`: Android's native `RNCWebViewClient
 * .createWebViewEvent` never sets `navigationType` at all (confirmed by reading
 * `node_modules/react-native-webview/android/.../RNCWebViewClient.java` — the event map
 * it builds has no `navigationType` key), so a `request.navigationType === 'click'` gate
 * never fires on Android and every link tap would fall through to `allow` there.
 *
 * The initial local-content load (`source={{ html, baseUrl }}`) is the only request
 * that should stay inside the WebView — it reports as `about:blank` on some platforms,
 * or the configured `baseUrl` itself on others. Everything else that reaches this
 * function is a real navigation triggered by the page (the library's own
 * `originWhitelist` — see `PostBodyWebView.tsx` — already hands anything outside
 * `http(s)`/`about:blank` to the system before this function is ever called, so in
 * practice this only ever sees `http(s)` requests; `mailto:` is handled here too for
 * defense-in-depth and because the library's origin-whitelist regex has edge cases
 * around addresses containing `/`).
 */
export type PostBodyNavigationDecision =
  { type: 'allow' } | { type: 'open-external'; url: string } | { type: 'block' };

export function decidePostBodyNavigation(url: string, baseUrl: string): PostBodyNavigationDecision {
  if (isInitialLoadUrl(url, baseUrl)) {
    return { type: 'allow' };
  }
  if (url.startsWith('http://') || url.startsWith('https://') || url.startsWith('mailto:')) {
    return { type: 'open-external', url };
  }
  return { type: 'block' };
}

function isInitialLoadUrl(url: string, baseUrl: string): boolean {
  return url === 'about:blank' || stripTrailingSlash(url) === stripTrailingSlash(baseUrl);
}

function stripTrailingSlash(url: string): string {
  return url.endsWith('/') ? url.slice(0, -1) : url;
}
