import { describe, expect, it } from 'vitest';

import { routes } from './app.routes';

describe('app routes', () => {
  it('includes public content, teacher and author paths', () => {
    const paths = routes.map((r) => r.path);
    expect(paths).toContain('content');
    expect(paths).toContain('content/:slug');
    expect(paths).toContain('search');
    expect(paths).toContain('library');
    expect(paths).toContain('library/:id');
    expect(paths).toContain('teachers/:id');
    expect(paths).toContain('leaderboard');
    expect(paths).toContain('profile');
    expect(paths).toContain('author/content');
    expect(paths).toContain('author/content/:id/edit');
    expect(paths).toContain('author/assessment/banks');
    expect(paths).toContain('author/assessment/tests/:id/edit');
    expect(paths).toContain('author/library');
    expect(paths).toContain('author/paths');
    expect(paths).toContain('author/paths/new');
    expect(paths).toContain('author/paths/:id/edit');
  });

  it('redirects the retired categories browse page to the library instead of a dead route', () => {
    const categoriesRoute = routes.find((r) => r.path === 'categories');
    expect(categoriesRoute?.redirectTo).toBe('library');
  });
});
