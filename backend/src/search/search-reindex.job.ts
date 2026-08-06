import { z } from 'zod';

export const searchReindexJobPayloadSchema = z.object({}).strict();

export type SearchReindexJobPayload = z.infer<typeof searchReindexJobPayloadSchema>;
