import type { z } from 'zod';

export type ValidationField = { path: string; code: string };

/** Same shape every module's validation helper uses (`badges-validation.ts`,
 * `notifications-validation.ts`) — one Zod error, every offending field at once. */
export function zodErrorToValidationFields(error: z.ZodError): ValidationField[] {
  return error.issues.map((issue) => ({
    path: issue.path.length > 0 ? issue.path.map(String).join('.') : 'body',
    code: issue.code.toUpperCase(),
  }));
}
