import type { Router } from '@angular/router';

import { RETURN_URL_QUERY_PARAM } from '../../auth/return-url';

/**
 * `/tests/:testId/attempt`, `/attempts/:attemptId` and `/attempts/:attemptId/review` carry
 * no client guard by design — the API's `@Auth()` is the gate (`docs/03-ARCHITECTURE.md`).
 * When the API answers `401 UNAUTHENTICATED` on load, this sends the visitor to the same
 * `/auth/sign-in` target every guarded route already uses (`profileSessionGuard`,
 * `teacherSessionGuard`, `notificationsSessionGuard`, `teacherApplicationSessionGuard`),
 * carrying the current URL as `returnUrl` the same way those guards do, instead of
 * dead-ending on a translated error box.
 */
export function redirectToSignIn(router: Router): void {
  void router.navigate(['/auth/sign-in'], {
    queryParams: { [RETURN_URL_QUERY_PARAM]: router.url },
  });
}
