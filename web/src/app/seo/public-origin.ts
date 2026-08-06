import { isPlatformBrowser } from '@angular/common';
import { inject, InjectionToken, PLATFORM_ID } from '@angular/core';

/** Site origin for absolute Open Graph / hreflang URLs (no trailing slash). */
export const KNOWHUB_PUBLIC_ORIGIN = new InjectionToken<string>('KNOWHUB_PUBLIC_ORIGIN', {
  providedIn: 'root',
  factory: () => {
    const platformId = inject(PLATFORM_ID);
    if (isPlatformBrowser(platformId)) {
      return globalThis.location.origin;
    }
    return 'http://localhost:4200';
  },
});
