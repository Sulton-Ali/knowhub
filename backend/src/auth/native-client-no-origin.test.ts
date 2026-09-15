import { betterAuth } from 'better-auth';
import { memoryAdapter } from 'better-auth/adapters/memory';
import { bearer } from 'better-auth/plugins/bearer';
import { describe, expect, it } from 'vitest';

/**
 * Hermetic proof (in-memory adapter, no Testcontainers, no Postgres) that the mobile
 * bearer flow works with `bearer()` only — no server-side `@better-auth/expo` plugin
 * (owner ruling 2026-09-15: dropped for now; its `expo-authorization-proxy` endpoint is
 * a public open redirect that also plants OAuth state, and email+password doesn't need
 * it) — and with NO `Origin` header at all, which is what React Native's `fetch` sends
 * (it has no browser Origin concept).
 *
 * Quoting better-auth's own origin-check middleware verbatim
 * (`better-auth/dist/api/middlewares/origin-check.mjs`, `validateFormCsrf`):
 *
 *   async function validateFormCsrf(ctx) {
 *     const req = ctx.request;
 *     if (!req) return;
 *     if (ctx.context.skipCSRFCheck) return;
 *     if (shouldSkipCSRFForBackwardCompat(ctx)) return;
 *     const headers = req.headers;
 *     if (headers.has("cookie")) return await validateOrigin(ctx);
 *     const site = headers.get("Sec-Fetch-Site");
 *     const mode = headers.get("Sec-Fetch-Mode");
 *     const dest = headers.get("Sec-Fetch-Dest");
 *     if (Boolean(site && site.trim() || mode && mode.trim() || dest && dest.trim())) {
 *       ...
 *       return await validateOrigin(ctx, true);
 *     }
 *     if (headers.get("origin") || headers.get("referer")) return await validateOrigin(ctx, true);
 *   }
 *
 * — the origin check runs only when a `cookie`, `Sec-Fetch-*`, `Origin` or `Referer`
 * header is present. A bearer sign-in with none of those never reaches `validateOrigin`
 * at all, so `trustedOrigins` doesn't need `knowhub://` for this path today —
 * `create-better-auth.ts` keeps it anyway for the day OAuth needs the `expo()` server
 * plugin (and therefore the `expo-origin` → `origin` rewrite) back.
 */
describe('mobile bearer flow with no server-side expo() plugin and no Origin header', () => {
  const baseURL = 'http://localhost:3000';

  function buildAuth() {
    return betterAuth({
      baseURL,
      basePath: '/auth',
      secret: 'test-secret-at-least-thirty-two-chars',
      // The memory adapter needs each model's table pre-seeded as an empty array — an
      // empty `{}` throws "Model user not found in the DB" on the first query.
      database: memoryAdapter({ user: [], session: [], account: [], verification: [] }),
      emailAndPassword: { enabled: true, requireEmailVerification: false },
      // Deliberately empty — proves this path never consults trustedOrigins at all.
      trustedOrigins: [],
      plugins: [bearer()],
      advanced: {
        // better-auth's own `create-context.mjs` defaults `skipOriginCheck` to `true`
        // whenever `nodeENV === 'test'` (`@better-auth/core/env`'s `isTest()` —
        // Vitest sets `NODE_ENV=test`), UNLESS `disableOriginCheck` is set explicitly.
        // Left at that default, the origin check silently never runs under this test
        // file at all — every request would pass regardless of headers, including the
        // negative case below, defeating the point of testing it. `false` here
        // restores real (production) origin-check behaviour for both tests.
        disableOriginCheck: false,
      },
    });
  }

  it('signs in with no Origin header and reads the session over Bearer', async () => {
    const auth = buildAuth();

    const signUpResponse = await auth.handler(
      new Request(`${baseURL}/auth/sign-up/email`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          email: 'native-client@knowhub.local',
          password: 'Knowhub-Test-2026!',
          name: 'Native Client',
        }),
      }),
    );
    expect(signUpResponse.status).toBe(200);

    const signInResponse = await auth.handler(
      new Request(`${baseURL}/auth/sign-in/email`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          email: 'native-client@knowhub.local',
          password: 'Knowhub-Test-2026!',
        }),
      }),
    );
    expect(signInResponse.status).toBe(200);
    const token = signInResponse.headers.get('set-auth-token');
    expect(token).toBeTruthy();

    const sessionResponse = await auth.handler(
      new Request(`${baseURL}/auth/get-session`, {
        method: 'GET',
        headers: { authorization: `Bearer ${token}` },
      }),
    );
    expect(sessionResponse.status).toBe(200);
    const body = (await sessionResponse.json()) as { user?: { email?: string } } | null;
    expect(body?.user?.email).toBe('native-client@knowhub.local');
  });

  /**
   * The negative case that pins the invariant `mobile/src/auth/client.ts`'s
   * `credentials: 'omit'` relies on: per the quoted `validateFormCsrf` above,
   * `headers.has("cookie")` alone is enough to force `validateOrigin`, which then
   * requires a non-null `Origin`/`Referer`. A request that carries a cookie but no
   * Origin — exactly what RN's `fetch`/XHR would send if it defaulted to
   * `withCredentials` and something had planted a `better-auth.session_token` cookie —
   * is rejected outright, never silently accepted.
   */
  it('rejects a request that carries a Cookie header but no Origin (MISSING_OR_NULL_ORIGIN)', async () => {
    const auth = buildAuth();

    // A real, existing user — isolates the origin check from an unrelated
    // "credentials don't exist" 401, so a regression that skips the origin check
    // can't hide behind a coincidental auth failure.
    await auth.handler(
      new Request(`${baseURL}/auth/sign-up/email`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          email: 'cookie-no-origin@knowhub.local',
          password: 'Knowhub-Test-2026!',
          name: 'Cookie No Origin',
        }),
      }),
    );

    const response = await auth.handler(
      new Request(`${baseURL}/auth/sign-in/email`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          cookie: 'better-auth.session_token=some-leftover-value',
        },
        body: JSON.stringify({
          email: 'cookie-no-origin@knowhub.local',
          password: 'Knowhub-Test-2026!',
        }),
      }),
    );

    expect(response.status).toBe(403);
    const body = (await response.json()) as { code?: string } | null;
    expect(body?.code).toBe('MISSING_OR_NULL_ORIGIN');
  });
});
