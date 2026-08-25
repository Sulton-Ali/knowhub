import { RenderMode } from '@angular/ssr';
import { describe, expect, it } from 'vitest';

import { routes } from '../../app.routes';
import { serverRoutes } from '../../app.routes.server';

describe('attempt routes', () => {
  it('registers the start and take routes lazily', () => {
    const paths = routes.map((route) => route.path);
    expect(paths).toContain('tests/:testId/attempt');
    expect(paths).toContain('attempts/:attemptId');
  });

  it('never prerenders or server-renders an attempt page', () => {
    // A prerendered or SSR shell of a live, authenticated exam is the failure this pins.
    const byPath = new Map(serverRoutes.map((route) => [route.path, route.renderMode]));
    expect(byPath.get('tests/:testId/attempt')).toBe(RenderMode.Client);
    expect(byPath.get('attempts/**')).toBe(RenderMode.Client);

    // ...and they must be declared before the `**` catch-all, which prerenders.
    const catchAll = serverRoutes.findIndex((route) => route.path === '**');
    const attempts = serverRoutes.findIndex((route) => route.path === 'attempts/**');
    const start = serverRoutes.findIndex((route) => route.path === 'tests/:testId/attempt');
    expect(attempts).toBeGreaterThanOrEqual(0);
    expect(attempts).toBeLessThan(catchAll);
    expect(start).toBeLessThan(catchAll);
  });
});
