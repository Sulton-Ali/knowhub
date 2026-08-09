import type { z } from 'zod';

/** Same shape/convention as every other module's `zodErrorToValidationFields`
 * (`assessment-validation.ts`, `content-validation.ts`, …) — kept per-module rather than
 * shared, matching the house pattern. */
export type ValidationField = { path: string; code: string };

export function zodErrorToValidationFields(error: z.ZodError): ValidationField[] {
  return error.issues.map((issue) => ({
    path: issue.path.length > 0 ? issue.path.map(String).join('.') : 'body',
    code: issue.code.toUpperCase(),
  }));
}
