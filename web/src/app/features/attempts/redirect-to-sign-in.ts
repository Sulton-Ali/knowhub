import type { Router } from '@angular/router';

/**
 * `/tests/:testId/attempt`, `/attempts/:attemptId` and `/attempts/:attemptId/review` carry
 * no client guard by design — the API's `@Auth()` is the gate (`docs/03-ARCHITECTURE.md`).
 * When the API answers `401 UNAUTHENTICATED` on load, this sends the visitor to the same
 * `/auth/sign-in` target every guarded route already uses (`profileSessionGuard`,
 * `teacherSessionGuard`, `notificationsSessionGuard`, `teacherApplicationSessionGuard`),
 * instead of dead-ending on a translated error box. None of those guards attach a
 * return-to param, so this does not invent one either.
 */
export function redirectToSignIn(router: Router): void {
  void router.navigate(['/auth/sign-in']);
}
