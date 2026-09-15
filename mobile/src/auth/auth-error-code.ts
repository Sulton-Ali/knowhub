const AUTH_ERROR_CODES = new Set([
  'INVALID_EMAIL_OR_PASSWORD',
  'USER_ALREADY_EXISTS',
  'EMAIL_NOT_VERIFIED',
  'INVALID_TOKEN',
  'VALIDATION_FAILED',
  'RATE_LIMITED',
  'INTERNAL_ERROR',
]);

function readString(value: unknown): string | undefined {
  return typeof value === 'string' && value.length > 0 ? value : undefined;
}

function extractCodeFromBody(body: unknown): string | undefined {
  if (!body || typeof body !== 'object') {
    return undefined;
  }
  const record = body as Record<string, unknown>;
  const nested = record['error'];
  if (nested && typeof nested === 'object') {
    const fromNested = readString((nested as Record<string, unknown>)['code']);
    if (fromNested) {
      return fromNested;
    }
  }
  return readString(record['code']);
}

/**
 * Maps auth failures to an i18next key under `authErrors.*` — never display a raw
 * `message` to the user. Mirrors `web/src/app/auth/auth-error-code.ts` exactly, one
 * key namespace shared by both clients via `packages/i18n`.
 */
export function resolveAuthErrorKey(error: unknown): string {
  if (error && typeof error === 'object') {
    const direct = readString((error as Record<string, unknown>)['code']);
    if (direct === 'TOKEN_EXPIRED') {
      return 'authErrors.INVALID_TOKEN';
    }
    if (direct && AUTH_ERROR_CODES.has(direct)) {
      return `authErrors.${direct}`;
    }

    const body = (error as Record<string, unknown>)['body'];
    const fromBody = extractCodeFromBody(body);
    if (fromBody && AUTH_ERROR_CODES.has(fromBody)) {
      return `authErrors.${fromBody}`;
    }

    const status = (error as Record<string, unknown>)['status'];
    if (status === 429) {
      return 'authErrors.RATE_LIMITED';
    }
  }

  return 'authErrors.INTERNAL_ERROR';
}
