import { isPlatformBrowser } from '@angular/common';
import { inject, PLATFORM_ID } from '@angular/core';
import { CanActivateFn, Router } from '@angular/router';

import { AuthSessionService } from '../../auth/auth-session.service';
import { RETURN_URL_QUERY_PARAM } from '../../auth/return-url';

/**
 * Requires a hydrated browser session — same shape as `teacherSessionGuard` and
 * `profileSessionGuard`. `/me/notifications` is not role-gated (any signed-in user has a
 * notifications inbox), so this is its own copy rather than importing the teacher guard,
 * same reasoning `profile-session.guard.ts` gives for its own copy.
 */
export const notificationsSessionGuard: CanActivateFn = (_route, state) => {
  const platformId = inject(PLATFORM_ID);
  const auth = inject(AuthSessionService);
  const router = inject(Router);

  if (!isPlatformBrowser(platformId)) {
    return true;
  }

  if (auth.session()) {
    return true;
  }

  return router.createUrlTree(['/auth/sign-in'], {
    queryParams: { [RETURN_URL_QUERY_PARAM]: state.url },
  });
};
