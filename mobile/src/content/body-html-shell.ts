/**
 * Wraps `ContentDetailResponse.bodyHtml` (server-rendered from validated ProseMirror,
 * ADR-005 — trusted, never sanitised client-side) in a minimal standalone HTML document
 * for the reading WebView. Inline CSS mirrors the token values `web/`'s content reader
 * uses (`web/src/app/features/content/content-reader.component.ts`'s body class and
 * `tailwind.config.js`'s colour tokens) so the two clients read the same.
 *
 * `KNOWHUB_HEIGHT_SCRIPT_MARKER` — the injected script posts `document.documentElement
 * .scrollHeight` through `window.ReactNativeWebView.postMessage` on load, resize and a
 * short delay (late image/font layout), so the host component can size the WebView to its
 * content and let the outer screen scroll as one (`scrollEnabled={false}` on the WebView
 * itself, set by the caller — this shell only emits the height, it does not disable
 * scrolling, since that is a native WebView prop, not a CSS concern).
 */
export function buildBodyHtmlShell(bodyHtml: string): string {
  return `<!DOCTYPE html>
<html lang="">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1, maximum-scale=1, user-scalable=no" />
    <style>
      :root { color-scheme: light; }
      * { box-sizing: border-box; -webkit-tap-highlight-color: transparent; }
      html, body { margin: 0; padding: 0; background: transparent; overflow-x: hidden; }
      body {
        font-family: -apple-system, Roboto, sans-serif;
        font-size: 16px;
        line-height: 1.75;
        color: #344054;
        padding: 2px 0 8px;
      }
      a { color: #4f46e5; text-decoration: underline; }
      h2 { margin: 24px 0 8px; font-size: 22px; font-weight: 600; letter-spacing: -0.01em; color: #101828; }
      h3 { margin: 24px 0 8px; font-size: 18px; font-weight: 600; color: #101828; }
      p { margin: 0 0 16px; }
      ul, ol { margin: 0 0 16px; padding-left: 20px; }
      img { max-width: 100%; height: auto; border-radius: 8px; }
    </style>
  </head>
  <body>
    <div id="knowhub-body">${bodyHtml}</div>
    <script>
      function postHeight() {
        var height = document.documentElement.scrollHeight;
        if (window.ReactNativeWebView) {
          window.ReactNativeWebView.postMessage(String(height));
        }
      }
      window.addEventListener('load', postHeight);
      window.addEventListener('resize', postHeight);
      document.addEventListener('DOMContentLoaded', postHeight);
      setTimeout(postHeight, 50);
      setTimeout(postHeight, 400);
    </script>
  </body>
</html>`;
}
