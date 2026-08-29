import type { LocaleCode } from '@knowhub/contracts';

declare global {
  namespace Express {
    interface Request {
      /** Resolved from `Accept-Language`; defaults to `uz`. */
      locale: LocaleCode;
      /** From `X-Request-Id` or generated per request. */
      requestId: string;
      /** Authenticated user id from `KnowHubAuthGuard` (better-auth session). */
      knowHubUserId?: string;
      /** Set by an `@Audited` handler before it mutates, when the change is not fully
       * described by the response body alone (e.g. a role SET before a grant/revoke).
       * `AuditInterceptor` reads it as the audit row's `before`, `null` if unset — every
       * other `@Audited` handler is unaffected. */
      auditBefore?: Record<string, unknown> | null;
      /** Set by a service the handler calls into (e.g. `UsersRolesService.revokeRole`,
       * when revoking `teacher` also un-verifies the teacher profile — owner ruling,
       * 2026-08-29), when a side effect the response body does not describe should still
       * appear in the `@Audited` row. `AuditInterceptor` merges it into the audit row's
       * `after`, alongside the response body — `undefined`/unset changes nothing for
       * every other `@Audited` handler. */
      auditAfterExtra?: Record<string, unknown> | null;
    }
  }
}

export {};
