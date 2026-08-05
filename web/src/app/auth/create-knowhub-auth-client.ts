import { createAuthClient } from 'better-auth/client';

export function createKnowhubAuthClient(
  baseURL: string,
  resolveAcceptLanguage: () => string,
) {
  return createAuthClient({
    baseURL,
    basePath: '/auth',
    fetchOptions: {
      credentials: 'include',
      onRequest: (context) => {
        const headers = context.headers;
        if (headers instanceof Headers) {
          headers.set('Accept-Language', resolveAcceptLanguage());
        }
      },
    },
  });
}

export type KnowhubAuthClient = ReturnType<typeof createKnowhubAuthClient>;
