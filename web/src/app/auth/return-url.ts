/**
 * Query param name carrying the pre-sign-in destination. Every session guard
 * (`profileSessionGuard`, `teacherSessionGuard`, `notificationsSessionGuard`,
 * `teacherApplicationSessionGuard`), `redirectToSignIn` (`features/attempts`) and
 * `SignInComponent` share this one name so attaching and reading it stay in sync.
 */
export const RETURN_URL_QUERY_PARAM = 'returnUrl';

/**
 * Guards the post-sign-in navigation against an open redirect. A `returnUrl` query
 * param is attacker-controllable (it rides in a link the visitor did not write), so only
 * an app-internal path is a safe destination: it must start with a single `/` and not
 * with `//` or `/\` — both are browser-interpreted as protocol-relative, i.e. a jump to
 * another origin. Anything that fails this (including an absolute URL with a scheme,
 * `https://…` or `javascript:…`, which never starts with `/`) falls back to the app
 * home, `/`.
 */
export function sanitizeReturnUrl(candidate: string | null | undefined): string {
  const FALLBACK = '/';

  if (!candidate) {
    return FALLBACK;
  }
  if (!candidate.startsWith('/')) {
    return FALLBACK;
  }
  if (candidate.startsWith('//') || candidate.startsWith('/\\')) {
    return FALLBACK;
  }

  return candidate;
}
