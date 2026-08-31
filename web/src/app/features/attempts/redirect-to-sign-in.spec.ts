import type { Router } from '@angular/router';
import { describe, expect, it, vi } from 'vitest';

import { redirectToSignIn } from './redirect-to-sign-in';

describe('redirectToSignIn', () => {
  it('navigates to sign-in with the current URL as returnUrl', () => {
    const navigate = vi.fn(async () => true);
    const router = { navigate, url: '/attempts/abc-123' } as unknown as Router;

    redirectToSignIn(router);

    expect(navigate).toHaveBeenCalledWith(['/auth/sign-in'], {
      queryParams: { returnUrl: '/attempts/abc-123' },
    });
  });
});
