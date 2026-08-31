import { isPlatformBrowser } from '@angular/common';
import { inject, PLATFORM_ID } from '@angular/core';
import { CanActivateFn, Router } from '@angular/router';

import { AuthSessionService } from '../../auth/auth-session.service';
import { RETURN_URL_QUERY_PARAM } from '../../auth/return-url';

/**
 * Requires a hydrated browser session — same shape as `profileSessionGuard`
 * (`profile/profile-session.guard.ts`) and `notificationsSessionGuard`
 * (`notifications/notifications-session.guard.ts`). `/apply-to-teach` reads and writes
 * `/me/teacher-application`, which is not role-gated (any signed-in user, student or
 * already-verified teacher, may apply or check their own status) — a dedicated copy
 * rather than importing `teacherSessionGuard`, same reasoning those two give for their
 * own copies.
 */
export const teacherApplicationSessionGuard: CanActivateFn = (_route, state) => {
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
