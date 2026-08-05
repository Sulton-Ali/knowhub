/// <reference types="node" />
import { createRequire } from 'node:module';

import { describe, expect, it } from 'vitest';

const require = createRequire(import.meta.url);
const { bypassAuthUiProxy } = require('../../dev-proxy/bypass-auth-ui-proxy.cjs') as {
  bypassAuthUiProxy: (req: { method?: string; url?: string }) => string | undefined;
};

describe('bypassAuthUiProxy', () => {
  it('bypasses GET and HEAD for Angular auth UI paths only', () => {
    for (const path of [
      '/auth/sign-in',
      '/auth/sign-up',
      '/auth/verify-email',
      '/auth/forgot-password',
      '/auth/reset-password',
    ]) {
      expect(bypassAuthUiProxy({ method: 'GET', url: path })).toBe(path);
      expect(bypassAuthUiProxy({ method: 'HEAD', url: path })).toBe(path);
      expect(bypassAuthUiProxy({ method: 'GET', url: `${path}?token=abc` })).toBe(path);
      expect(bypassAuthUiProxy({ method: 'GET', url: `${path}/` })).toBe(path);
    }
  });

  it('proxies non-UI methods and API-shaped auth paths', () => {
    expect(bypassAuthUiProxy({ method: 'POST', url: '/auth/sign-up/email' })).toBeUndefined();
    expect(bypassAuthUiProxy({ method: 'POST', url: '/auth/verify-email' })).toBeUndefined();
    expect(bypassAuthUiProxy({ method: 'GET', url: '/auth/get-session' })).toBeUndefined();
    expect(bypassAuthUiProxy({ method: 'GET', url: '/auth/sign-up/email' })).toBeUndefined();
  });
});
