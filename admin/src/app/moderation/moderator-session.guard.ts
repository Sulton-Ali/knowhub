import { inject } from '@angular/core';
import { CanActivateFn, Router } from '@angular/router';

import { AuthSessionService } from '../auth/auth-session.service';
import { RETURN_URL_QUERY_PARAM } from '../auth/return-url';

/**
 * Requires a hydrated session — same shape as `web`'s `teacherSessionGuard` /
 * `profileSessionGuard`. `admin` is an SPA (no SSR), so there is no `isPlatformBrowser`
 * check to mirror. `moderator`+ itself is enforced by the API (`@Auth('moderator')` on
 * every `/moderation/*` route) — this guard only keeps a signed-out visitor off the
 * screen; a signed-in non-moderator still reaches it and gets a translated
 * `403 ACCESS_DENIED` from the first API call, the same posture every role gate in this
 * repo uses (the client never tries to know the caller's roles itself).
 */
export const moderatorSessionGuard: CanActivateFn = (_route, state) => {
  const auth = inject(AuthSessionService);
  const router = inject(Router);

  if (auth.session()) {
    return true;
  }

  return router.createUrlTree(['/auth/sign-in'], {
    queryParams: { [RETURN_URL_QUERY_PARAM]: state.url },
  });
};
