import { z } from 'zod';

export const searchDrainJobPayloadSchema = z.object({}).strict();

export type SearchDrainJobPayload = z.infer<typeof searchDrainJobPayloadSchema>;
