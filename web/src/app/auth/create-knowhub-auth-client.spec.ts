import { describe, expect, it, vi } from 'vitest';

vi.mock('better-auth/client', () => ({
  createAuthClient: vi.fn(() => ({})),
}));

describe('createKnowhubAuthClient', () => {
  it('targets KnowHub /auth routes instead of the default /api/auth prefix', async () => {
    // The Angular unit-test runner executes spec files without module isolation
    // (`isolate: false`), so all spec files share one Vitest module registry.
    // `auth-session.service.spec.ts` builds a real `AuthSessionService`, which
    // imports `better-auth/client` for real. Depending on which spec file's
    // import resolves the shared cache entry first, the `createAuthClient`
    // binding this file gets from a static top-level import can end up pointing
    // at a different module instance than the one `create-knowhub-auth-client.ts`
    // actually calls at runtime, so the assertion below sees zero calls.
    //
    // `vi.resetModules()` clears that shared cache, and importing dynamically
    // (rather than via a top-level import, which `resetModules` cannot
    // re-evaluate) forces both modules to be freshly re-instantiated against
    // the mock registered above, independent of any other spec file's state.
    vi.resetModules();
    const { createAuthClient } = await import('better-auth/client');
    const { createKnowhubAuthClient } = await import('./create-knowhub-auth-client');

    createKnowhubAuthClient('http://localhost:3000', () => 'en');

    expect(createAuthClient).toHaveBeenCalledWith(
      expect.objectContaining({
        baseURL: 'http://localhost:3000',
        basePath: '/auth',
      }),
    );
  });
});
