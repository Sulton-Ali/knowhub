import { isPlatformBrowser } from '@angular/common';
import {
  inject,
  PLATFORM_ID,
  provideAppInitializer,
  type EnvironmentProviders,
} from '@angular/core';

import { AuthSessionService } from './auth-session.service';
import { KNOWHUB_API_BASE_URL } from './knowhub-api-url';

export function provideKnowhubAuth(apiBaseUrl = 'http://localhost:3000'): (
  | { provide: typeof KNOWHUB_API_BASE_URL; useValue: string }
  | EnvironmentProviders
)[] {
  return [
    { provide: KNOWHUB_API_BASE_URL, useValue: apiBaseUrl },
    provideAppInitializer(() => {
      const platformId = inject(PLATFORM_ID);
      if (!isPlatformBrowser(platformId)) {
        return;
      }
      return inject(AuthSessionService).hydrateSession();
    }),
  ];
}
