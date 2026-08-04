import { z } from 'zod';

import { DOCUMENTED_ERROR_CODES } from './error-code.js';

export const errorCodeSchema = z.enum(DOCUMENTED_ERROR_CODES);

export const validationFieldErrorSchema = z.object({
  path: z.string(),
  code: z.string(),
});

export const validationFailedDetailsSchema = z.object({
  fields: z.array(validationFieldErrorSchema),
});

export const apiErrorSchema = z.object({
  code: errorCodeSchema,
  message: z.string(),
  details: z.record(z.string(), z.unknown()).optional(),
  requestId: z.string().optional(),
});

export const apiErrorEnvelopeSchema = z.object({
  error: apiErrorSchema,
});

export type ApiError = z.infer<typeof apiErrorSchema>;
export type ApiErrorEnvelope = z.infer<typeof apiErrorEnvelopeSchema>;
export type ValidationFieldError = z.infer<typeof validationFieldErrorSchema>;
export type ValidationFailedDetails = z.infer<typeof validationFailedDetailsSchema>;
