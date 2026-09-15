/**
 * `PostBodyWebView`'s auto-height script (`body-html-shell.ts`) posts
 * `document.documentElement.scrollHeight` as a string. Parsed and clamped to a sane
 * range so a `NaN`/negative parse (malformed message) or an implausibly huge one
 * (a runaway layout) never breaks the outer screen's layout (phase-8/m4 review, MINOR 13).
 */
export const MIN_WEBVIEW_HEIGHT = 80;
export const MAX_WEBVIEW_HEIGHT = 20000;

export function clampWebViewHeight(raw: string): number {
  const parsed = Number.parseInt(raw, 10);
  const safe = Number.isFinite(parsed) ? parsed : MIN_WEBVIEW_HEIGHT;
  return Math.min(Math.max(safe, MIN_WEBVIEW_HEIGHT), MAX_WEBVIEW_HEIGHT);
}
