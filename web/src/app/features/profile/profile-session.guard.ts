import { isPlatformBrowser } from '@angular/common';
import { inject, PLATFORM_ID } from '@angular/core';
import { CanActivateFn, Router } from '@angular/router';

import { AuthSessionService } from '../../auth/auth-session.service';
import { RETURN_URL_QUERY_PARAM } from '../../auth/return-url';

/**
 * Requires a hydrated browser session — same shape as `teacherSessionGuard`
 * (`content-editor/teacher-session.guard.ts`). `/profile` reads the caller's own `/me/*`
 * data and is not role-gated (any signed-in user, student or teacher, has one); a
 * dedicated copy rather than importing the teacher guard so this route's authorization
 * story does not read as "requires a teacher".
 */
export const profileSessionGuard: CanActivateFn = (_route, state) => {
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
