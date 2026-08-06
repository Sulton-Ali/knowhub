import type { ZodError } from 'zod';

export function zodErrorToValidationFields(error: ZodError): { path: string; code: string }[] {
  return error.issues.map((issue) => ({
    path: issue.path.length > 0 ? issue.path.join('.') : 'query',
    code: issue.code === 'too_small' ? 'TOO_SMALL' : 'INVALID_VALUE',
  }));
}
