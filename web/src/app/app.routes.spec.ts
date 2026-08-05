import { describe, expect, it } from 'vitest';

import { routes } from './app.routes';

describe('app routes', () => {
  it('includes public content and teacher paths', () => {
    const paths = routes.map((r) => r.path);
    expect(paths).toContain('content');
    expect(paths).toContain('content/:slug');
    expect(paths).toContain('teachers/:id');
  });
});
