import { InjectionToken } from '@angular/core';

/** API origin (no path). Auth lives at `{origin}/auth/*` per ADR-003 / docs/05-API.md. */
export const KNOWHUB_API_BASE_URL = new InjectionToken<string>('KNOWHUB_API_BASE_URL', {
  factory: () => 'http://localhost:3000',
});
