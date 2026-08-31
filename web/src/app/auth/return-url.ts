import { DefaultUrlSerializer } from '@angular/router';

/**
 * Query param name carrying the pre-sign-in destination. Every session guard
 * (`profileSessionGuard`, `teacherSessionGuard`, `notificationsSessionGuard`,
 * `teacherApplicationSessionGuard`), `redirectToSignIn` (`features/attempts`) and
 * `SignInComponent` share this one name so attaching and reading it stay in sync.
 */
export const RETURN_URL_QUERY_PARAM = 'returnUrl';

// The URL Standard strips every ASCII tab (\t), LF (\n) and CR (\r) from a URL string
// *before* parsing it, wherever they occur — not just at the start. So a browser
// resolving `/\t/evil.com` against our origin sees `//evil.com`, a protocol-relative
// jump to another origin, even though the raw string starts with a single `/` and would
// pass a prefix check run on the raw bytes. This strip is load-bearing: it is not
// cosmetic, it makes the checks below run on the exact string the browser will parse,
// instead of a string the browser never sees.
const ASCII_TAB_OR_NEWLINE = /[\t\n\r]/g;

// `SignInComponent` hands the sanitized result to `Router.navigateByUrl`, which does not
// navigate to the string it is given — it navigates to
// `UrlSerializer.serialize(UrlSerializer.parse(x))`. `DefaultUrlSerializer` treats `(` as
// an auxiliary-outlet group opener and hoists the group's contents to the tree root, so
// `/(//evil.com` starts with a single `/` and passes a prefix check run on the raw
// string, but round-trips to `//evil.com` — protocol-relative, cross-origin. Validating
// the raw string is therefore not enough; this checks the same normalized form the
// router itself will actually consume. A single module-level instance is fine:
// `DefaultUrlSerializer` carries no state of its own between calls.
const routerUrlSerializer = new DefaultUrlSerializer();

/**
 * Guards the post-sign-in navigation against an open redirect. A `returnUrl` query
 * param is attacker-controllable (it rides in a link the visitor did not write), so only
 * an app-internal path is a safe destination: it must start with a single `/` and not
 * with `//` or `/\` — both are browser-interpreted as protocol-relative, i.e. a jump to
 * another origin. Anything that fails this (including an absolute URL with a scheme,
 * `https://…` or `javascript:…`, which never starts with `/`) falls back to the app
 * home, `/`. The same rule is then re-applied to the router-normalized form (see
 * `routerUrlSerializer` above), because that — not the raw string — is what
 * `navigateByUrl` actually resolves.
 */
export function sanitizeReturnUrl(candidate: string | null | undefined): string {
  const FALLBACK = '/';

  if (!candidate) {
    return FALLBACK;
  }

  const stripped = candidate.replace(ASCII_TAB_OR_NEWLINE, '');

  if (!stripped.startsWith('/')) {
    return FALLBACK;
  }
  if (stripped.startsWith('//') || stripped.startsWith('/\\')) {
    return FALLBACK;
  }

  // `navigateByUrl` will parse+serialize this return value AGAIN on top of the
  // parse+serialize done here — the router doesn't know or care this string already
  // passed through it once. That second pass is safe only because
  // `serialize(parse(x))` is monotonically danger-REDUCING: it can collapse a leading
  // `//` toward a single `/`, never the other way, so validating after one
  // normalization pass already dominates every later pass. If that ever stops being
  // true — a serializer change that can widen `/` back into `//` — this invariant
  // breaks silently; the mutation-killing specs in return-url.spec.ts are what would
  // catch it.
  let normalized: string;
  try {
    normalized = routerUrlSerializer.serialize(routerUrlSerializer.parse(stripped));
  } catch {
    // Malformed as far as the router is concerned (e.g. `/%/evil.com`) — never a value
    // we can safely hand to `navigateByUrl`.
    return FALLBACK;
  }

  if (!normalized.startsWith('/') || normalized.startsWith('//') || normalized.startsWith('/\\')) {
    return FALLBACK;
  }

  return normalized;
}
