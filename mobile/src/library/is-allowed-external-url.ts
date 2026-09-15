/**
 * Allow-list gate for `Linking.openURL` targets on the library detail screen's "Open
 * link" button. `library_items.url` is `z.url()` on the wire (docs/05-API.md § Library),
 * which accepts any URL grammar — `javascript:`, `file:`, `intent:`, `data:` included —
 * not just `http(s)`. Mirrors `decidePostBodyNavigation`'s own allow-list
 * (`src/content/post-body-navigation-policy.ts`) rather than trusting the stored URL
 * outright (phase-8/m7 review, MAJOR 3).
 */
export function isAllowedExternalUrl(url: string): boolean {
  return url.startsWith('http://') || url.startsWith('https://') || url.startsWith('mailto:');
}
