import { z } from 'zod';

export const mediaProcessJobPayloadSchema = z.object({
  mediaId: z.uuid(),
});

export type MediaProcessJobPayload = z.infer<typeof mediaProcessJobPayloadSchema>;
